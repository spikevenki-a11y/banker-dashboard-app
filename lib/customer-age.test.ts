// Customer date of birth and age limits: the shared rules (lib/customer-age.ts), the form
// rules built on them, and the APIs (create customer, edit member, the admin setting) run
// against a fake database, so a request that skips the page is checked the same way.
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  businessDay,
  customerAge,
  dobError,
  isIsoDate,
  limitsFromSettings,
  validateAgeLimits,
  DEFAULT_CUSTOMER_AGE_LIMITS,
} from "./customer-age"
import { createCustomerStepErrors, personalFieldErrors } from "./customer-required-fields"
import { validateMemberSection } from "./member-profile-validation"
import { validateAadhaar } from "./member-profile-validation"

vi.mock("server-only", () => ({}))

const BD = "2026-12-18" // business date
const LIMITS = { min: 18, max: 120 }
const check = (dob: string, limits = LIMITS, asOf = BD) => dobError(dob, { asOf, limits })

describe("age on the business date", () => {
  it("7. a valid adult date of birth gives the right age", () => {
    expect(customerAge("2000-12-18", BD)).toBe(26)
  })

  it("8. the birthday not yet reached this year does not count", () => {
    expect(customerAge("2000-12-19", BD)).toBe(25)
    expect(customerAge("2000-12-17", BD)).toBe(26)
    expect(customerAge("2000-02-29", "2026-02-28")).toBe(25) // leap-day birthday
    expect(customerAge("2000-02-29", "2026-03-01")).toBe(26)
  })

  it("never negative: a future date has no age", () => {
    expect(customerAge("2050-12-18", BD)).toBeNull()
    expect(customerAge("2026-12-19", BD)).toBeNull()
    expect(customerAge(BD, BD)).toBe(0)
  })

  it("no age without a usable date or business date", () => {
    expect(customerAge("", BD)).toBeNull()
    expect(customerAge("2000-02-30", BD)).toBeNull()
    expect(customerAge("2000-01-01", "")).toBeNull()
  })

  it("dates are read as calendar dates, never shifted by a time zone", () => {
    const tz = process.env.TZ
    try {
      for (const zone of ["Asia/Kolkata", "America/Los_Angeles", "Pacific/Kiritimati", "UTC"]) {
        process.env.TZ = zone
        expect(customerAge("2008-12-18", BD)).toBe(18)
        expect(customerAge("2008-12-19", BD)).toBe(17)
        expect(check("2008-12-18")).toBeNull()
      }
    } finally {
      process.env.TZ = tz
    }
    expect(businessDay("2026-12-18T00:00:00.000Z")).toBe(BD) // the date part as given
  })

  it("validates calendar dates strictly", () => {
    expect(isIsoDate("2024-02-29")).toBe(true)
    expect(isIsoDate("2026-02-29")).toBe(false)
    expect(isIsoDate("2026-13-01")).toBe(false)
    expect(isIsoDate("18-12-2000")).toBe(false)
  })
})

describe("date of birth rules", () => {
  it("1. a future date of birth is rejected", () => {
    expect(check("2050-12-18")).toBe("Date of Birth cannot be in the future.")
    expect(check("2026-12-19")).toBe("Date of Birth cannot be in the future.")
  })

  it("2. a date of birth equal to the business date is not future, and is checked against the minimum age", () => {
    expect(check(BD)).toBe("Customer must be at least 18 years old.")
    expect(check(BD, { min: 1, max: 120 })).toBe("Customer must be at least 1 years old.")
  })

  it("3–6. the configured limits are inclusive", () => {
    expect(check("2008-12-19")).toBe("Customer must be at least 18 years old.") // 17
    expect(check("2008-12-18")).toBeNull() // exactly 18
    expect(check("1990-06-15")).toBeNull()
    expect(check("1905-12-19")).toBeNull() // 120 (121 tomorrow)
    expect(check("1906-12-18")).toBeNull() // 120 today
    expect(check("1905-12-18")).toBe("Customer age cannot exceed 120 years.") // 121 today
  })

  it("9–10. the messages and limits follow the configuration", () => {
    expect(check("2006-01-01", { min: 21, max: 60 })).toBe("Customer must be at least 21 years old.")
    expect(check("1960-01-01", { min: 21, max: 60 })).toBe("Customer age cannot exceed 60 years.")
    expect(check("1960-01-01", { min: 21, max: 70 })).toBeNull()
  })

  it("an invalid date is rejected; an empty one is left to the required rule", () => {
    expect(check("2000-02-30")).toBe("Enter a valid Date of Birth.")
    expect(check("")).toBeNull()
  })

  it("without the business date nothing is judged (the page waits; the server always has it)", () => {
    expect(dobError("2050-01-01", { asOf: "", limits: LIMITS })).toBeNull()
  })

  it("14. an existing customer's unchanged date is accepted as stored", () => {
    expect(dobError("1900-01-01", { asOf: BD, limits: LIMITS, unchangedFrom: "1900-01-01" })).toBeNull()
    expect(dobError("1900-01-02", { asOf: BD, limits: LIMITS, unchangedFrom: "1900-01-01" })).toMatch(/cannot exceed 120/)
  })
})

describe("11. the age limit setting", () => {
  it("accepts positive whole numbers with min ≤ max", () => {
    expect(validateAgeLimits(18, 120)).toEqual({ ok: true, limits: { min: 18, max: 120 } })
    expect(validateAgeLimits("21", "21")).toEqual({ ok: true, limits: { min: 21, max: 21 } })
  })

  it.each([
    [0, 120, "min", /positive whole number/],
    [-1, 120, "min", /positive whole number/],
    [18.5, 120, "min", /positive whole number/],
    ["abc", 120, "min", /positive whole number/],
    ["", 120, "min", /positive whole number/],
    [18, 0, "max", /positive whole number/],
    [18, 151, "max", /cannot be more than 150/],
    [60, 50, "min", /cannot be more than Maximum/],
  ])("rejects min=%s max=%s", (min, max, field, msg) => {
    const r = validateAgeLimits(min, max)
    expect(r.ok).toBe(false)
    if (!r.ok) expect((r.errors as Record<string, string>)[field as string]).toMatch(msg)
  })

  it("stored values that are missing or invalid fall back to 18–120", () => {
    expect(limitsFromSettings({})).toEqual(DEFAULT_CUSTOMER_AGE_LIMITS)
    expect(limitsFromSettings({ customer_min_age: "70", customer_max_age: "60" })).toEqual(DEFAULT_CUSTOMER_AGE_LIMITS)
    expect(limitsFromSettings({ customer_min_age: "21", customer_max_age: "65" })).toEqual({ min: 21, max: 65 })
  })
})

describe("the form rules use it (Create Customer and Edit Member)", () => {
  const personal = { date_of_birth: "2050-01-01", gender: "male", marital_status: "single", occupation: "Farmer" }

  it("Create Customer: the personal step reports it on the date of birth field", () => {
    expect(createCustomerStepErrors("personal", personal, { ageLimits: LIMITS, asOf: BD })).toEqual({
      date_of_birth: "Date of Birth cannot be in the future.",
    })
    expect(personalFieldErrors({ ...personal, date_of_birth: "2010-01-01" }, { ageLimits: LIMITS, asOf: BD }).date_of_birth).toMatch(
      /at least 18/,
    )
  })

  it("13. Edit Member applies the same rules to a changed date", () => {
    const d = { ...personal, full_name: "Kumar", date_of_birth: "2015-01-01" }
    expect(validateMemberSection("personal", d, null, { ageLimits: LIMITS, asOf: BD, savedDob: "1980-01-01" })).toMatch(/at least 18/)
    expect(validateMemberSection("personal", d, null, { ageLimits: LIMITS, asOf: BD, savedDob: "2015-01-01" })).toBeNull()
  })
})

// ---- the APIs, against a fake database ----------------------------------------------------
const session = { userId: "u1", branch: "1", businessDate: BD, role: "admin" }
const state = {
  settings: { customer_min_age: "18", customer_max_age: "120" } as Record<string, string>,
  savedDob: "1980-01-01" as string | null,
  liveRole: "admin",
  queries: [] as string[],
  writes: [] as string[],
}

vi.mock("@/lib/auth/session", () => ({ getSession: async () => session }))
vi.mock("@/lib/auth/live-role", () => ({ getLiveUser: async () => ({ isActive: true, role: state.liveRole }) }))

function fakeQuery(sql: string, params: unknown[] = []) {
  const s = sql.replace(/\s+/g, " ").trim()
  state.queries.push(s)
  if (/^(BEGIN|COMMIT|ROLLBACK)/.test(s)) return { rows: [], rowCount: 0 }
  if (s.includes("FROM config_settings")) {
    return { rows: Object.entries(state.settings).map(([setting_id, value]) => ({ setting_id, value })), rowCount: 2 }
  }
  if (s.startsWith("INSERT INTO config_settings")) {
    state.settings[String(params[0])] = String(params[2])
    state.writes.push(s)
    return { rows: [], rowCount: 1 }
  }
  if (s.startsWith("INSERT INTO") || s.startsWith("UPDATE")) {
    state.writes.push(s)
    return { rows: [], rowCount: 1 }
  }
  if (s.includes("pan_mandatory_income_limit")) return { rows: [{ pan_mandatory_income_limit: null }], rowCount: 1 }
  if (s.includes("TO_CHAR(c.date_of_birth")) return { rows: [{ date_of_birth: state.savedDob }], rowCount: 1 }
  if (s.includes("role_permissions")) return { rows: [], rowCount: 0 } // no MEMBER_CREATE: stops right after validation
  if (s.includes("SELECT customer_code FROM memberships")) return { rows: [], rowCount: 0 } // member not found: stops before writing
  return { rows: [], rowCount: 0 }
}
vi.mock("@/lib/connection/db", () => {
  const query = async (sql: string, params?: unknown[]) => fakeQuery(sql, params)
  return { default: { query, connect: async () => ({ query, release() {} }) } }
})

const createRoute = await import("@/app/api/customers/create/route")
const profileRoute = await import("@/app/api/members/profile/route")
const configRoute = await import("@/app/api/configs/customer-age/route")

// A valid Aadhaar (Verhoeff checksum) so only the date of birth decides
const AADHAAR = Array.from({ length: 10 }, (_, d) => `23456789012${d}`).find((a) => validateAadhaar(a) === null)!
const address = { house_no: "1", street: "Main St", village: "Gobi", taluk: "Gobi", district: "Erode", state: "Tamil Nadu", pin_code: "638452", phone: "9876543210" }
const customer = (dob: string) => ({
  full_name: "Kumar", dob, gender: "male", marital_status: "single", occupation: "Farmer",
  ...address, same_as_current: true, aadhar_id: AADHAAR, anual_income: "100000",
})
const post = (body: unknown) => createRoute.POST(new Request("http://x/api/customers/create", { method: "POST", body: JSON.stringify(body) }))
const put = (data: Record<string, string>) =>
  profileRoute.PUT(
    new Request("http://x/api/members/profile", {
      method: "PUT",
      body: JSON.stringify({ membership_no: "500", section: "personal", data }),
    }) as any,
  )
const memberPersonal = (dob: string) => ({ full_name: "Kumar", date_of_birth: dob, gender: "male", marital_status: "single", occupation: "Farmer", mobile_no: "9876543210" })
const setLimits = (min: number | string, max: number | string) =>
  configRoute.PUT(new Request("http://x/api/configs/customer-age", { method: "PUT", body: JSON.stringify({ min_age: min, max_age: max }) }))

beforeEach(() => {
  state.settings = { customer_min_age: "18", customer_max_age: "120" }
  state.savedDob = "1980-01-01"
  state.liveRole = "admin"
  state.queries = []
  state.writes = []
})

describe("12. POST /api/customers/create checks the date of birth itself", () => {
  it.each([
    ["2050-12-18", "Date of Birth cannot be in the future."],
    ["2026-12-19", "Date of Birth cannot be in the future."],
    ["2010-01-01", "Customer must be at least 18 years old."],
    ["1900-01-01", "Customer age cannot exceed 120 years."],
    ["2000-02-30", "Enter a valid Date of Birth."],
  ])("rejects %s before saving", async (dob, message) => {
    const res = await post(customer(dob))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body).toMatchObject({ error: message, step: "personal", field_errors: { date_of_birth: message } })
    expect(state.writes).toEqual([])
  })

  it("checks the date it stores, whichever key the request uses", async () => {
    const { dob, ...rest } = customer("2050-01-01")
    const res = await post({ ...rest, date_of_birth: dob })
    expect((await res.json()).error).toBe("Date of Birth cannot be in the future.")
  })

  it("a valid date of birth passes validation (the request then stops at the permission check)", async () => {
    const res = await post(customer("2008-12-18"))
    expect(res.status).toBe(403)
    expect(state.queries.some((q) => q.includes("role_permissions"))).toBe(true)
  })

  it("9–10. a changed setting applies to the next request", async () => {
    expect((await post(customer("2006-01-01"))).status).toBe(403) // 20: accepted
    expect((await setLimits(21, 60)).status).toBe(200)
    expect((await (await post(customer("2006-01-01"))).json()).error).toBe("Customer must be at least 21 years old.")
    expect((await (await post(customer("1960-01-01"))).json()).error).toBe("Customer age cannot exceed 60 years.")
  })
})

describe("13–14. PUT /api/members/profile (Edit Member)", () => {
  it("rejects a changed date of birth outside the rules", async () => {
    for (const [dob, msg] of [
      ["2050-01-01", "Date of Birth cannot be in the future."],
      ["2015-01-01", "Customer must be at least 18 years old."],
    ]) {
      const res = await put(memberPersonal(dob))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe(msg)
    }
    expect(state.writes).toEqual([])
  })

  it("accepts the stored date unchanged even when it is outside today's limits", async () => {
    state.savedDob = "1900-05-05" // 126 years: entered long ago
    const res = await put(memberPersonal("1900-05-05"))
    expect(res.status).toBe(404) // validation passed; the fake has no member row to update
  })

  it("accepts a valid new date", async () => {
    expect((await put(memberPersonal("1985-03-03"))).status).toBe(404)
  })
})

describe("11. PUT /api/configs/customer-age", () => {
  it("rejects invalid limits with field errors and saves nothing", async () => {
    const res = await setLimits(60, 50)
    expect(res.status).toBe(400)
    expect((await res.json()).field_errors.min_age).toMatch(/cannot be more than Maximum/)
    expect((await setLimits(0, 120)).status).toBe(400)
    expect((await setLimits("18.5", 120)).status).toBe(400)
    expect(state.settings).toEqual({ customer_min_age: "18", customer_max_age: "120" })
  })

  it("only an administrator can change them", async () => {
    state.liveRole = "banker"
    expect((await setLimits(21, 60)).status).toBe(403)
    expect(state.settings.customer_min_age).toBe("18")
  })

  it("saves and returns the new limits; GET returns them with the business date", async () => {
    const res = await setLimits(21, 65)
    expect(await res.json()).toMatchObject({ success: true, min_age: 21, max_age: 65 })
    expect(state.writes.some((q) => q.startsWith("INSERT INTO user_audit_logs"))).toBe(true)
    const got = await (await configRoute.GET()).json()
    expect(got).toMatchObject({ min_age: 21, max_age: 65, business_date: BD, can_edit: true })
  })
})
