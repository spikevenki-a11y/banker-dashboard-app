// Membership > Enroll Member nominee rules: the screen's checks (member-nominee-rules.ts)
// and the server's (saveSavingsNominees with enrollRules), against a fake database client.
import { describe, expect, it } from "vitest"
import type { PoolClient } from "pg"
import {
  basicNomineeDraftErrors,
  enrollNomineeBlocker,
  nomineeDraftErrors,
  draftNeedsGuardian,
  type BasicNomineeDraft,
  type NomineeDraft,
} from "./member-nominee-rules"
import { cleanNominees, saveSavingsNominees, type SavingsNomineeInput } from "./savings-nominees"

const AS_OF = "2026-12-18"

const manual = (over: Partial<NomineeDraft> = {}): NomineeDraft => ({
  isMember: false,
  membershipId: "",
  memberLoaded: false,
  name: "Lakshmi",
  relation: "Spouse",
  dob: "1980-05-01",
  gender: "Female",
  phone: "9876543210",
  address: "12, Main Street, Gobi",
  percentage: "100",
  guardianName: "",
  ...over,
})

const member = (over: Partial<NomineeDraft> = {}): NomineeDraft =>
  manual({ isMember: true, membershipId: "1024", memberLoaded: true, ...over })

describe("Nominee provided?", () => {
  it("must be answered before Create Member", () => {
    expect(enrollNomineeBlocker("", [])).toMatchObject({ field: "provided" })
  })

  it("No: the member is created without nominee data", () => {
    expect(enrollNomineeBlocker("NO", [])).toBeNull()
    expect(enrollNomineeBlocker("NO", [{ percentage: 40 }])).toBeNull() // a list left behind is not sent
  })

  it("Yes: at least one nominee", () => {
    expect(enrollNomineeBlocker("YES", [])?.message).toMatch(/at least one nominee/)
  })
})

describe("non-member nominee: every field is required", () => {
  it("a complete entry has no errors", () => {
    expect(nomineeDraftErrors(manual(), { asOf: AS_OF })).toEqual({})
  })

  it("flags each missing field", () => {
    const e = nomineeDraftErrors(manual({ name: " ", relation: "", dob: "", gender: "", phone: "", address: "", percentage: "" }), { asOf: AS_OF })
    expect(Object.keys(e).sort()).toEqual(["address", "dob", "gender", "name", "percentage", "phone", "relation"])
  })

  it("date of birth cannot be in the future", () => {
    expect(nomineeDraftErrors(manual({ dob: "2026-12-19" }), { asOf: AS_OF }).dob).toMatch(/future/)
    expect(nomineeDraftErrors(manual({ dob: AS_OF, guardianName: "Ravi" }), { asOf: AS_OF }).dob).toBeUndefined()
  })

  it("phone must be exactly 10 digits", () => {
    expect(nomineeDraftErrors(manual({ phone: "98765" }), { asOf: AS_OF }).phone).toMatch(/exactly 10 digits/)
    expect(nomineeDraftErrors(manual({ phone: "98765432101" }), { asOf: AS_OF }).phone).toMatch(/exactly 10 digits/)
    expect(nomineeDraftErrors(manual({ phone: "+91 98765-43210" }), { asOf: AS_OF }).phone).toBeUndefined()
  })
})

describe("member nominee", () => {
  it("needs a Membership ID, loaded with Search Member", () => {
    expect(nomineeDraftErrors(member({ membershipId: "", memberLoaded: false }), { asOf: AS_OF }).membershipId).toMatch(/required/)
    expect(nomineeDraftErrors(member({ memberLoaded: false }), { asOf: AS_OF }).membershipId).toMatch(/Search Member/)
  })

  it("only Relationship and Percentage are entered by the user", () => {
    const e = nomineeDraftErrors(member({ relation: "", percentage: "", name: "", dob: "", gender: "", phone: "", address: "" }), { asOf: AS_OF })
    expect(Object.keys(e).sort()).toEqual(["percentage", "relation"])
  })
})

describe("guardian for a minor nominee", () => {
  it("is required under 18 and not at 18", () => {
    expect(draftNeedsGuardian({ dob: "2010-01-01" }, AS_OF)).toBe(true)
    expect(draftNeedsGuardian({ dob: "2008-12-18" }, AS_OF)).toBe(false) // 18 today
    expect(draftNeedsGuardian({ dob: "2008-12-19" }, AS_OF)).toBe(true) // 18 tomorrow
    expect(nomineeDraftErrors(manual({ dob: "2015-06-01" }), { asOf: AS_OF }).guardianName).toMatch(/under 18/)
    expect(nomineeDraftErrors(manual({ dob: "2015-06-01", guardianName: "Ravi" }), { asOf: AS_OF }).guardianName).toBeUndefined()
  })

  it("applies to a minor member nominee too (DOB from the member record)", () => {
    expect(nomineeDraftErrors(member({ dob: "2012-03-03" }), { asOf: AS_OF }).guardianName).toBeDefined()
  })
})

describe("nominee percentages", () => {
  it("each share must be greater than 0 and the entry cannot exceed what is left", () => {
    expect(nomineeDraftErrors(manual({ percentage: "0" }), { asOf: AS_OF }).percentage).toMatch(/greater than 0/)
    expect(nomineeDraftErrors(manual({ percentage: "-5" }), { asOf: AS_OF }).percentage).toMatch(/greater than 0/)
    expect(nomineeDraftErrors(manual({ percentage: "60" }), { asOf: AS_OF, existingTotal: 50 }).percentage).toMatch(/Only 50% is left/)
  })

  it("the total must be exactly 100%", () => {
    expect(enrollNomineeBlocker("YES", [{ percentage: 50 }, { percentage: 40 }])?.message).toMatch(/total 90%.*10% remaining/)
    expect(enrollNomineeBlocker("YES", [{ percentage: 33.33 }, { percentage: 33.33 }, { percentage: 33.34 }])).toBeNull()
  })

  it("up to 4 nominees", () => {
    expect(enrollNomineeBlocker("YES", Array(5).fill({ percentage: 20 }))?.message).toMatch(/At most 4/)
  })

  it("an entry typed but not added blocks Create Member", () => {
    expect(enrollNomineeBlocker("YES", [{ percentage: 100 }], { draftStarted: true })?.message).toMatch(/Add Nominee/)
  })
})

// ---- server: saveSavingsNominees with the enrollment rules
function fakeClient(members: Record<string, Record<string, unknown>> = {}) {
  const inserts: { sql: string; params: unknown[] }[] = []
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM memberships m")) {
        const m = members[String(params[0])]
        return { rows: m ? [m] : [] }
      }
      if (sql.includes("INSERT INTO nominee_details")) inserts.push({ sql, params })
      return { rows: [] }
    },
  } as unknown as PoolClient
  return { client, inserts }
}

const input = (over: Partial<SavingsNomineeInput> = {}): SavingsNomineeInput => ({
  name: "Lakshmi",
  relation: "Spouse",
  is_member: false,
  membership_id: null,
  dob: "1980-05-01",
  gender: "Female",
  age: null,
  address: "12, Main Street",
  phone: "9876543210",
  percentage: 100,
  guardian_name: null,
  ...over,
})

const save = (client: PoolClient, nominees: SavingsNomineeInput[], enrollRules = true) =>
  saveSavingsNominees(client, {
    branchId: 1,
    accountNumber: "500",
    holderMembershipNo: "500",
    businessDate: AS_OF,
    nominees,
    requirePercentage: true,
    requireTotal100: true,
    enrollRules,
  })

describe("server: enrollment rules", () => {
  it("a non-member nominee needs DOB, gender, phone and address", async () => {
    for (const [field, msg] of [
      ["dob", /date of birth is required/],
      ["gender", /gender is required/],
      ["phone", /phone number is required/],
      ["address", /address is required/],
    ] as const) {
      const { client, inserts } = fakeClient()
      expect(await save(client, [input({ [field]: null })])).toMatch(msg)
      expect(inserts).toHaveLength(0)
    }
  })

  it("other screens (no enrollment rules) keep the optional fields optional", async () => {
    const { client, inserts } = fakeClient()
    expect(await save(client, [input({ dob: null, gender: null, phone: null, address: null })], false)).toBeNull()
    expect(inserts).toHaveLength(1)
    expect(inserts[0].sql).not.toContain("guardian_name")
  })

  it("a minor needs a guardian, which is saved", async () => {
    const minor = input({ dob: "2015-06-01" })
    expect(await save(fakeClient().client, [minor])).toMatch(/guardian name is required/)
    const { client, inserts } = fakeClient()
    expect(await save(client, [{ ...minor, guardian_name: "Ravi" }])).toBeNull()
    expect(inserts[0].sql).toContain("guardian_name")
    expect(inserts[0].params.at(-1)).toBe("Ravi")
  })

  it("a guardian given for an adult is not stored", async () => {
    const { client, inserts } = fakeClient()
    expect(await save(client, [input({ guardian_name: "Ravi" })])).toBeNull()
    expect(inserts[0].sql).not.toContain("guardian_name")
  })

  it("a member nominee's details always come from the member record", async () => {
    const { client, inserts } = fakeClient({
      "1024": { full_name: "Murugan", gender: "Male", mobile_no: "9000000001", date_of_birth: "1975-01-01", village: "Gobi" },
    })
    const sent = input({ is_member: true, membership_id: "1024", name: "Edited", phone: "9111111111", address: "Edited", dob: "1990-01-01", percentage: 100 })
    expect(await save(client, [sent])).toBeNull()
    const p = inserts[0].params
    expect(p[4]).toBe("Murugan") // name
    expect(p[6]).toBe("1975-01-01") // dob
    expect(p[7]).toBe("Male")
    expect(p[9]).toBe("Gobi") // address
    expect(p[11]).toBe("9000000001") // phone
  })

  it("an unknown membership number is refused", async () => {
    expect(await save(fakeClient().client, [input({ is_member: true, membership_id: "999" })])).toMatch(/member 999 not found/)
  })

  it("a minor member nominee needs a guardian", async () => {
    const { client } = fakeClient({ "77": { full_name: "Kavin", date_of_birth: "2014-02-02" } })
    expect(await save(client, [input({ is_member: true, membership_id: "77" })])).toMatch(/guardian name is required/)
  })

  it("shares must total exactly 100%", async () => {
    const { client, inserts } = fakeClient()
    expect(await save(client, [input({ percentage: 60 }), input({ name: "B", percentage: 30 })])).toMatch(/total 90%/)
    expect(inserts).toHaveLength(0)
  })

  it("cleanNominees keeps the guardian name", () => {
    expect(cleanNominees([{ name: "A", relation: "Son", guardian_name: " Ravi " }])[0].guardian_name).toBe("Ravi")
  })
})

describe("nominee form outside Enroll Member (basic rules)", () => {
  const basic = (o: Partial<BasicNomineeDraft> = {}): BasicNomineeDraft => ({
    isMember: false,
    membershipId: "",
    memberLoaded: false,
    memberNotFound: false,
    name: "Lakshmi",
    relation: "Spouse",
    phone: "",
    percentage: "100",
    ...o,
  })

  it("accepts a complete non-member nominee; phone is optional", () => {
    expect(basicNomineeDraftErrors(basic())).toEqual({})
  })

  it("needs a name, relationship and percentage", () => {
    expect(Object.keys(basicNomineeDraftErrors(basic({ name: " ", relation: "", percentage: "" }))).sort()).toEqual([
      "name",
      "percentage",
      "relation",
    ])
  })

  it("a loaded member needs no typed name", () => {
    expect(basicNomineeDraftErrors(basic({ isMember: true, membershipId: "1001", memberLoaded: true, name: "" }))).toEqual({})
  })

  it("a typed Membership ID must be loaded, unless no member was found", () => {
    expect(basicNomineeDraftErrors(basic({ isMember: true, membershipId: "1001" })).membershipId).toBeTruthy()
    expect(basicNomineeDraftErrors(basic({ isMember: true, membershipId: "1001", memberNotFound: true }))).toEqual({})
    expect(basicNomineeDraftErrors(basic({ isMember: true, membershipId: "1001", memberNotFound: true, name: "" })).name).toBeTruthy()
  })

  it("checks the phone only when given", () => {
    expect(basicNomineeDraftErrors(basic({ phone: "98765" })).phone).toBe("Phone number must be 10 digits.")
    expect(basicNomineeDraftErrors(basic({ phone: "9876543210" })).phone).toBeUndefined()
  })

  it("percentage: > 0, at most 100, and within what is left", () => {
    expect(basicNomineeDraftErrors(basic({ percentage: "0" })).percentage).toMatch(/greater than 0/)
    expect(basicNomineeDraftErrors(basic({ percentage: "100.01" })).percentage).toMatch(/more than 100/)
    expect(basicNomineeDraftErrors(basic({ percentage: "40.01" }), { existingTotal: 60 }).percentage).toBe("Only 40% is left to allocate.")
    expect(basicNomineeDraftErrors(basic({ percentage: "40" }), { existingTotal: 60 })).toEqual({})
  })
})
