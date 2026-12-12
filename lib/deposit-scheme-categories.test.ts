import { describe, expect, it } from "vitest"
import {
  DEPOSIT_SCHEME_CATEGORIES,
  categoryChangeError,
  countByCategory,
  filterSchemes,
  findCategory,
  INTEREST_POLICY_CATEGORIES,
  isInterestPolicyScheme,
  parseNewDepositScheme,
} from "./deposit-scheme-categories"

// The live branch schemes as mapped by scripts/100_deposit_scheme_categories.sql
const schemes = [
  { scheme_id: 20008, scheme_name: "LOCKER DEPOSITS", scheme_status: "ACTIVE", category_id: 1 },
  { scheme_id: 24001, scheme_name: "Locker Deposit", scheme_status: "ACTIVE", category_id: 1 },
  { scheme_id: 20001, scheme_name: "FD ANJANEYA GEN MONTHLY", scheme_status: "ACTIVE", category_id: 2 },
  { scheme_id: 20007, scheme_name: "FD LRF PCARDB", scheme_status: "ACTIVE", category_id: 2 },
  { scheme_id: 20009, scheme_name: "FD ANJANEYA STAFF ANNUAL", scheme_status: "INACTIVE", category_id: 2 },
  { scheme_id: 22002, scheme_name: "Term Deposit Cumulative", scheme_description: "Compounded quarterly", scheme_status: "ACTIVE", category_id: 3 },
  { scheme_id: 23001, scheme_name: "Recurring Deposit Non Cumulative", scheme_status: "ACTIVE", category_id: "4" },
]

describe("categories", () => {
  it("are the fixed four, in display order", () => {
    expect(DEPOSIT_SCHEME_CATEGORIES.map((c) => c.name)).toEqual([
      "Locker Deposit",
      "Term Deposit – Non-Cumulative",
      "Term Deposit – Cumulative",
      "Recurring Deposit",
    ])
    expect(DEPOSIT_SCHEME_CATEGORIES.map((c) => c.accountDepositType)).toEqual(["TERM", "TERM", "TERM", "RECURRING"])
  })

  it("are found by id or code, and nothing else", () => {
    expect(findCategory(1)?.code).toBe("LOCKER")
    expect(findCategory("3")?.code).toBe("TD_CUMULATIVE")
    expect(findCategory("td_non_cumulative")?.id).toBe(2)
    expect(findCategory("Savings")).toBeNull()
    expect(findCategory(5)).toBeNull()
    expect(findCategory("")).toBeNull()
    expect(findCategory(null)).toBeNull()
  })
})

describe("interest policy categories", () => {
  it("are the term-type categories only", () => {
    expect(INTEREST_POLICY_CATEGORIES.map((c) => c.code)).toEqual(["LOCKER", "TD_NON_CUMULATIVE", "TD_CUMULATIVE"])
  })

  it("accept TERM schemes of those categories, and nothing else", () => {
    expect(isInterestPolicyScheme({ category_id: 1, deposit_type: "TERM" })).toBe(true)
    expect(isInterestPolicyScheme({ category_id: "2", deposit_type: "T" })).toBe(true)
    expect(isInterestPolicyScheme({ category_id: 3, deposit_type: "TERM" })).toBe(true)
    // Recurring Deposit accounts are never priced by an interest policy
    expect(isInterestPolicyScheme({ category_id: 4, deposit_type: "RECURRING" })).toBe(false)
    // A locker scheme whose accounts are not opened as TERM (e.g. 24001, type LOCKER)
    expect(isInterestPolicyScheme({ category_id: 1, deposit_type: "LOCKER" })).toBe(false)
    expect(isInterestPolicyScheme({ category_id: null, deposit_type: "TERM" })).toBe(false)
  })
})

describe("listing by category", () => {
  it("counts every category, including empty ones", () => {
    expect(countByCategory(schemes)).toEqual({ 1: 2, 2: 3, 3: 1, 4: 1 })
    expect(countByCategory([])).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0 })
  })

  it("shows only the selected category's schemes", () => {
    expect(filterSchemes(schemes, { categoryId: "1" }).map((s) => s.scheme_id)).toEqual([20008, 24001])
    expect(filterSchemes(schemes, { categoryId: 3 }).map((s) => s.scheme_id)).toEqual([22002])
    expect(filterSchemes(schemes, { categoryId: "RECURRING" }).map((s) => s.scheme_id)).toEqual([23001])
  })

  it("searches by ID, name or description within the category", () => {
    expect(filterSchemes(schemes, { categoryId: 2, search: "anjaneya" }).map((s) => s.scheme_id)).toEqual([20001, 20009])
    expect(filterSchemes(schemes, { categoryId: 2, search: "20007" }).map((s) => s.scheme_id)).toEqual([20007])
    expect(filterSchemes(schemes, { categoryId: 3, search: "quarterly" }).map((s) => s.scheme_id)).toEqual([22002])
    // A Locker scheme never shows up in a Non-Cumulative search
    expect(filterSchemes(schemes, { categoryId: 2, search: "locker" })).toEqual([])
  })

  it("filters by status within the category", () => {
    expect(filterSchemes(schemes, { categoryId: 2, status: "INACTIVE" }).map((s) => s.scheme_id)).toEqual([20009])
    expect(filterSchemes(schemes, { categoryId: 2, status: "all" })).toHaveLength(3)
  })
})

describe("changing a scheme's category", () => {
  it("allows moves between term deposit categories, with or without accounts", () => {
    expect(categoryChangeError(2, 3, 382)).toBeNull()
    expect(categoryChangeError(1, 2, 32)).toBeNull()
  })

  it("refuses TERM ↔ RECURRING once accounts exist", () => {
    expect(categoryChangeError(4, 2, 5)).toMatch(/5 account\(s\).*Recurring Deposit.*Term Deposit – Non-Cumulative/)
    expect(categoryChangeError(2, 4, 1)).not.toBeNull()
    expect(categoryChangeError(2, 4, 0)).toBeNull()
  })

  it("needs a valid category", () => {
    expect(categoryChangeError(2, 9, 0)).toBe("Please select a valid deposit scheme category.")
    expect(categoryChangeError(2, 2, 10)).toBeNull()
  })
})

describe("adding a scheme", () => {
  const form = {
    category_id: 3,
    scheme_name: "  TD Cumulative 2027 ",
    interest_rate: "7.25",
    minimum_deposit: "1000",
    maximum_deposit: "1000000",
    deposit_gl_account: "12202000",
    interest_payable_gl_account: "22202000",
    interest_expense_gl_account: "41202000",
  }

  it("requires a category", () => {
    for (const category_id of [undefined, "", "OTHER", 7]) {
      const r = parseNewDepositScheme({ ...form, category_id })
      expect("error" in r && r.error).toMatch(/^Category is required/)
    }
  })

  it("takes the account type from the category", () => {
    const term = parseNewDepositScheme(form)
    expect("scheme" in term && term.scheme.deposit_type).toBe("TERM")
    expect("scheme" in term && term.scheme.category_id).toBe(3)
    const rd = parseNewDepositScheme({ ...form, category_id: "RECURRING", deposit_type: "TERM" })
    expect("scheme" in rd && rd.scheme.deposit_type).toBe("RECURRING")
  })

  it("cleans values and fills defaults", () => {
    const r = parseNewDepositScheme(form)
    if (!("scheme" in r)) throw new Error(r.error)
    expect(r.scheme.scheme_name).toBe("TD Cumulative 2027")
    expect(r.scheme.interest_rate).toBe(7.25)
    expect(r.scheme.scheme_status).toBe("ACTIVE")
    expect(r.scheme.interest_frequency).toBe("ON_MATURITY")
    expect(r.scheme.interest_calculation_method).toBe("SIMPLE")
    expect(r.scheme.interest_code).toBe("0")
    expect(r.scheme.premature_closure_allowed).toBe(true)
    expect(r.scheme.minimum_period_days).toBe(0)
  })

  it("validates the scheme details", () => {
    const err = (patch: object) => {
      const r = parseNewDepositScheme({ ...form, ...patch })
      return "error" in r ? r.error : null
    }
    expect(err({ scheme_name: " " })).toBe("Scheme name is required.")
    expect(err({ interest_rate: "60" })).toBe("Interest rate cannot be more than 50.")
    expect(err({ interest_rate: "-1" })).toBe("Interest rate must be a number, 0 or more.")
    expect(err({ minimum_deposit: "5000", maximum_deposit: "1000" })).toBe("Min deposit cannot be more than max deposit.")
    expect(err({ deposit_gl_account: "" })).toBe("Deposit GL account is required.")
    expect(err({ interest_frequency: "DAILY" })).toBe("Please select an interest frequency.")
    expect(err({ scheme_status: "ARCHIVED" })).toBe("Status must be ACTIVE, INACTIVE or CLOSED.")
    expect(err({})).toBeNull()
  })
})
