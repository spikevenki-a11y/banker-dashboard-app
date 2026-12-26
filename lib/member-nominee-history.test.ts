import { describe, expect, it } from "vitest"
import {
  diffNominees,
  duplicateNomineeError,
  nomineeFieldName,
  nomineeSummary,
  savingsNomineeFieldPrefix,
  type NomineeRecord,
} from "./member-nominee-history"

// Synthetic nominees only
const nom = (over: Partial<NomineeRecord> = {}): NomineeRecord => ({
  id: "1",
  name: "Test Nominee A",
  relation: "Son",
  is_member: false,
  member_id: null,
  dob: "2000-04-01",
  gender: "Male",
  age: 26,
  address: "1 Test Street, Test Village",
  phone: "9000000001",
  percentage: 50,
  guardian_name: null,
  ...over,
})

const a = nom()
const b = nom({ id: "2", name: "Test Nominee B", relation: "Daughter", gender: "Female", phone: "9000000002" })
const c = nom({ id: "3", name: "Test Nominee C", relation: "Spouse", percentage: 25 })

describe("nomineeSummary", () => {
  it("lists every detail, dates as DD-MM-YYYY", () => {
    expect(nomineeSummary(a)).toBe(
      "Name: Test Nominee A; Relationship: Son; Non-member; DOB: 01-04-2000; Gender: Male; Phone: 9000000001; " +
        "Address: 1 Test Street, Test Village; Share: 50%"
    )
  })

  it("shows the member number and guardian when present", () => {
    const s = nomineeSummary(nom({ is_member: true, member_id: "1234", guardian_name: "Test Guardian" }))
    expect(s).toContain("Member No: 1234")
    expect(s).toContain("Guardian: Test Guardian")
  })

  it("treats 50 and \"50.00\" as the same share", () => {
    expect(nomineeSummary(nom({ percentage: "50.00" as unknown as number }))).toBe(nomineeSummary(a))
  })
})

describe("nomineeFieldName", () => {
  it("fits the 50-character column", () => {
    expect(nomineeFieldName(a)).toBe("Nominee - Test Nominee A")
    expect(nomineeFieldName({ name: "X".repeat(80) })).toHaveLength(50)
    expect(nomineeFieldName({ name: "" })).toBe("Nominee - (no name)")
  })
})

describe("diffNominees", () => {
  it("records nothing when nothing changed, even if reordered", () => {
    expect(diffNominees([a, b], [b, a])).toEqual([])
  })

  it("records an added nominee with empty previous value", () => {
    const added = nom({ id: null, name: "Test Nominee D" })
    expect(diffNominees([a], [a, added])).toEqual([
      { kind: "added", field_name: "Nominee - Test Nominee D", old_value: null, new_value: nomineeSummary(added) },
    ])
  })

  it("records a modified nominee with previous and updated details", () => {
    const edited = { ...b, relation: "Sister", percentage: 40 }
    expect(diffNominees([a, b], [a, edited])).toEqual([
      { kind: "modified", field_name: "Nominee - Test Nominee B", old_value: nomineeSummary(b), new_value: nomineeSummary(edited) },
    ])
  })

  it("records a removal as one change, not a shift of the later nominees", () => {
    expect(diffNominees([a, b, c], [a, c])).toEqual([
      { kind: "removed", field_name: "Nominee - Test Nominee B", old_value: nomineeSummary(b), new_value: null },
    ])
  })

  it("records adds, edits and removals of one save together", () => {
    const edited = { ...a, phone: "9000000009" }
    const added = nom({ id: null, name: "Test Nominee D" })
    expect(diffNominees([a, b], [edited, added]).map((x) => x.kind)).toEqual(["modified", "added", "removed"])
  })

  it("treats an unknown or repeated id as a new nominee", () => {
    expect(diffNominees([a], [nom({ id: "99" })]).map((x) => x.kind)).toEqual(["added", "removed"])
    expect(diffNominees([a], [a, { ...a }]).map((x) => x.kind)).toEqual(["added"])
  })

  it("records every removal when all nominees are removed", () => {
    expect(diffNominees([a, b], []).map((x) => [x.kind, x.field_name])).toEqual([
      ["removed", "Nominee - Test Nominee A"],
      ["removed", "Nominee - Test Nominee B"],
    ])
  })
})

describe("duplicateNomineeError", () => {
  it("allows different nominees", () => {
    expect(duplicateNomineeError([a, b, c])).toBeNull()
    expect(duplicateNomineeError([])).toBeNull()
  })

  it("rejects the same non-member twice (name case/spacing ignored, same DOB)", () => {
    expect(duplicateNomineeError([a, { ...b, name: "  test   NOMINEE a ", dob: a.dob }])).toBe(
      "Nominee 2 is the same person as nominee 1."
    )
  })

  it("allows the same name with a different date of birth", () => {
    expect(duplicateNomineeError([a, { ...a, dob: "1999-01-01" }])).toBeNull()
  })

  it("rejects the same member nominee twice", () => {
    const m = { is_member: true, membership_id: "1234", name: "X", dob: null }
    expect(duplicateNomineeError([m, a, { ...m, name: "Y" }])).toBe("Nominee 3 is the same person as nominee 1.")
  })
})

describe("savings account nominees (field prefix)", () => {
  const prefix = savingsNomineeFieldPrefix(" 2310800101000025 ")
  it("names the account in the field, within 50 characters", () => {
    expect(prefix).toBe("A/c 2310800101000025 ")
    expect(nomineeFieldName(a, prefix)).toBe("A/c 2310800101000025 Nominee - Test Nominee A")
    expect(nomineeFieldName({ name: "X".repeat(80) }, prefix)).toHaveLength(50)
  })
  it("adds, modifies and removes with the prefixed field name", () => {
    const added = nom({ id: null, name: "Test Nominee D" })
    const changedB = { ...b, percentage: 25 }
    expect(diffNominees([a, b], [changedB, added], { fieldPrefix: prefix })).toEqual([
      { kind: "modified", field_name: "A/c 2310800101000025 Nominee - Test Nominee B", old_value: nomineeSummary(b), new_value: nomineeSummary(changedB) },
      { kind: "added", field_name: "A/c 2310800101000025 Nominee - Test Nominee D", old_value: null, new_value: nomineeSummary(added) },
      { kind: "removed", field_name: "A/c 2310800101000025 Nominee - Test Nominee A", old_value: nomineeSummary(a), new_value: null },
    ])
  })
  it("without a prefix the membership format is unchanged", () => {
    expect(diffNominees([a], [])[0].field_name).toBe("Nominee - Test Nominee A")
  })
})
