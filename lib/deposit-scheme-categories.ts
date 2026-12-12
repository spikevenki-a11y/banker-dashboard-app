// Deposit scheme categories (Settings > Scheme Maintenance > Deposit Schemes).
//
// Every deposit scheme belongs to exactly one of four fixed categories, stored in
// deposit_scheme_categories and referenced by deposit_schemes.category_id
// (scripts/100_deposit_scheme_categories.sql). Users cannot add categories.
//
// A category decides which account workflow its schemes use when an account is opened
// (TERM or RECURRING). It does not change interest, maturity, closure or accounting.
//
// Pure helpers (filtering, counting, validation) are shared by browser and server;
// the database helpers take the query client as a parameter.

type Queryable = { query: (text: string, values?: any[]) => Promise<{ rows: any[] }> }

export const DEPOSIT_SCHEME_CATEGORIES = [
  { id: 1, code: "LOCKER", name: "Locker Deposit", accountDepositType: "TERM" },
  { id: 2, code: "TD_NON_CUMULATIVE", name: "Term Deposit – Non-Cumulative", accountDepositType: "TERM" },
  { id: 3, code: "TD_CUMULATIVE", name: "Term Deposit – Cumulative", accountDepositType: "TERM" },
  { id: 4, code: "RECURRING", name: "Recurring Deposit", accountDepositType: "RECURRING" },
] as const

export type DepositSchemeCategory = (typeof DEPOSIT_SCHEME_CATEGORIES)[number]
export type DepositSchemeCategoryCode = DepositSchemeCategory["code"]

/** The category for an id or code (as number, numeric string or code), or null. */
export function findCategory(v: unknown): DepositSchemeCategory | null {
  if (v === null || v === undefined || v === "") return null
  const s = String(v).trim()
  return (
    DEPOSIT_SCHEME_CATEGORIES.find((c) => String(c.id) === s) ??
    DEPOSIT_SCHEME_CATEGORIES.find((c) => c.code === s.toUpperCase()) ??
    null
  )
}

export const categoryName = (id: unknown) => findCategory(id)?.name ?? "—"

/**
 * Categories an FD interest policy can be set for (Settings > Interest Policy
 * Configuration): those whose accounts are opened as term deposits. Recurring Deposit
 * accounts are never priced by an interest policy, so that category is not offered.
 */
export const INTEREST_POLICY_CATEGORIES = DEPOSIT_SCHEME_CATEGORIES.filter((c) => c.accountDepositType === "TERM")

/** Whether a scheme can carry an interest policy: a term-type category and a TERM scheme. */
export const isInterestPolicyScheme = (s: { category_id?: unknown; deposit_type?: unknown }) =>
  INTEREST_POLICY_CATEGORIES.some((c) => c.id === Number(s.category_id)) &&
  ["TERM", "T"].includes(String(s.deposit_type ?? "").toUpperCase())

// ── Listing ──────────────────────────────────────────────────────────────────

type ListedScheme = {
  scheme_id: number | string
  scheme_name?: string | null
  scheme_description?: string | null
  scheme_status?: string | null
  category_id?: number | string | null
}

/** Schemes of one category matching a search (ID, name or description) and a status. */
export function filterSchemes<T extends ListedScheme>(
  schemes: T[],
  opts: { categoryId?: number | string | null; search?: string; status?: string }
): T[] {
  const cat = opts.categoryId == null || opts.categoryId === "" ? null : findCategory(opts.categoryId)
  const q = (opts.search || "").trim().toLowerCase()
  const status = opts.status && opts.status !== "all" ? opts.status.toUpperCase() : null
  return schemes.filter(
    (s) =>
      (!cat || Number(s.category_id) === cat.id) &&
      (!status || String(s.scheme_status || "").toUpperCase() === status) &&
      (!q ||
        String(s.scheme_id).includes(q) ||
        String(s.scheme_name || "").toLowerCase().includes(q) ||
        String(s.scheme_description || "").toLowerCase().includes(q))
  )
}

/** Number of schemes in each category, keyed by category id (every category present). */
export function countByCategory(schemes: { category_id?: number | string | null }[]): Record<number, number> {
  const counts: Record<number, number> = {}
  for (const c of DEPOSIT_SCHEME_CATEGORIES) counts[c.id] = 0
  for (const s of schemes) {
    const c = findCategory(s.category_id)
    if (c) counts[c.id]++
  }
  return counts
}

// ── Validation ───────────────────────────────────────────────────────────────

/**
 * Whether a scheme may move from one category to another. Moving between categories
 * that open the same kind of account (e.g. Non-Cumulative ↔ Cumulative) is allowed;
 * moving to a category with another account workflow (TERM ↔ RECURRING) is refused
 * once accounts have been opened under the scheme, since they were opened as the old kind.
 */
export function categoryChangeError(fromId: unknown, toId: unknown, accountsOpened: number): string | null {
  const to = findCategory(toId)
  if (!to) return "Please select a valid deposit scheme category."
  const from = findCategory(fromId)
  if (!from || from.id === to.id) return null
  if (from.accountDepositType !== to.accountDepositType && accountsOpened > 0) {
    return `${accountsOpened} account(s) were opened under this scheme as ${from.name}. It can't be moved to ${to.name}, which opens a different kind of account.`
  }
  return null
}

export const SCHEME_STATUSES = ["ACTIVE", "INACTIVE", "CLOSED"] as const
export const INTEREST_FREQUENCIES = ["ON_MATURITY", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"] as const
export const CALCULATION_METHODS = ["SIMPLE", "COMPOUND"] as const

/** Columns a new deposit scheme is inserted with (besides branch_id and scheme_id). */
export type NewDepositScheme = {
  category_id: number
  deposit_type: string
  scheme_name: string
  scheme_description: string | null
  scheme_status: string
  interest_code: string
  interest_rate: number
  interest_frequency: string
  interest_calculation_method: string
  compounding_frequency: string | null
  interest_rounding: string | null
  minimum_deposit: number
  maximum_deposit: number
  minimum_period_months: number
  maximum_period_months: number
  minimum_period_days: number
  maximum_period_days: number
  installment_frequency: string | null
  minimum_installment_amount: number
  maximum_installment_amount: number
  premature_closure_allowed: boolean
  premature_penal_rate: number
  auto_renewal_allowed: boolean
  tds_applicable: boolean
  penal_rate: number
  agent_commission_percent: number
  minimum_age: number
  maximum_age: number
  is_staff_only: boolean
  deposit_gl_account: string
  interest_payable_gl_account: string
  interest_expense_gl_account: string
  penal_interest_gl_account: string | null
}

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim())
const optText = (v: unknown) => text(v) || null

/** Checks an Add Scheme form and returns the columns to insert, or the first problem. */
export function parseNewDepositScheme(body: any): { scheme: NewDepositScheme } | { error: string } {
  const category = findCategory(body?.category_id)
  if (!category) return { error: "Category is required: select Locker Deposit, Term Deposit – Non-Cumulative, Term Deposit – Cumulative or Recurring Deposit." }

  const name = text(body?.scheme_name)
  if (!name) return { error: "Scheme name is required." }
  if (name.length > 100) return { error: "Scheme name can be at most 100 characters." }

  const num = (key: string, label: string, { max }: { max?: number } = {}): number | string => {
    const raw = body?.[key]
    if (raw === undefined || raw === null || raw === "") return 0
    const n = Number(raw)
    if (!Number.isFinite(n) || n < 0) return `${label} must be a number, 0 or more.`
    if (max !== undefined && n > max) return `${label} cannot be more than ${max}.`
    return n
  }
  const nums: Record<string, number> = {}
  const numFields: [string, string, { max?: number }?][] = [
    ["interest_rate", "Interest rate", { max: 50 }],
    ["minimum_deposit", "Min deposit"],
    ["maximum_deposit", "Max deposit"],
    ["minimum_period_months", "Min period (months)"],
    ["maximum_period_months", "Max period (months)"],
    ["minimum_period_days", "Min period (days)"],
    ["maximum_period_days", "Max period (days)"],
    ["minimum_installment_amount", "Min installment"],
    ["maximum_installment_amount", "Max installment"],
    ["premature_penal_rate", "Premature penal rate", { max: 100 }],
    ["penal_rate", "Penal rate", { max: 100 }],
    ["agent_commission_percent", "Agent commission", { max: 100 }],
    ["minimum_age", "Min age", { max: 150 }],
    ["maximum_age", "Max age", { max: 150 }],
  ]
  for (const [key, label, opts] of numFields) {
    const r = num(key, label, opts)
    if (typeof r === "string") return { error: r }
    nums[key] = r
  }
  const pairs: [string, string, string][] = [
    ["minimum_deposit", "maximum_deposit", "deposit"],
    ["minimum_period_months", "maximum_period_months", "period (months)"],
    ["minimum_period_days", "maximum_period_days", "period (days)"],
    ["minimum_installment_amount", "maximum_installment_amount", "installment"],
    ["minimum_age", "maximum_age", "age"],
  ]
  for (const [lo, hi, label] of pairs) {
    if (nums[hi] > 0 && nums[lo] > nums[hi]) return { error: `Min ${label} cannot be more than max ${label}.` }
  }

  const status = text(body?.scheme_status || "ACTIVE").toUpperCase()
  if (!SCHEME_STATUSES.includes(status as any)) return { error: "Status must be ACTIVE, INACTIVE or CLOSED." }
  const frequency = text(body?.interest_frequency || "ON_MATURITY").toUpperCase()
  if (!INTEREST_FREQUENCIES.includes(frequency as any)) return { error: "Please select an interest frequency." }
  const method = text(body?.interest_calculation_method || "SIMPLE").toUpperCase()
  if (!CALCULATION_METHODS.includes(method as any)) return { error: "Calculation method must be SIMPLE or COMPOUND." }

  const depositGl = text(body?.deposit_gl_account)
  const payableGl = text(body?.interest_payable_gl_account)
  const expenseGl = text(body?.interest_expense_gl_account)
  if (!depositGl) return { error: "Deposit GL account is required." }
  if (!payableGl) return { error: "Interest payable GL account is required." }
  if (!expenseGl) return { error: "Interest expense GL account is required." }

  return {
    scheme: {
      category_id: category.id,
      // The category decides the account workflow (TERM / RECURRING)
      deposit_type: category.accountDepositType,
      scheme_name: name,
      scheme_description: optText(body?.scheme_description),
      scheme_status: status,
      interest_code: text(body?.interest_code) || "0",
      interest_rate: nums.interest_rate,
      interest_frequency: frequency,
      interest_calculation_method: method,
      compounding_frequency: optText(body?.compounding_frequency),
      interest_rounding: optText(body?.interest_rounding),
      minimum_deposit: nums.minimum_deposit,
      maximum_deposit: nums.maximum_deposit,
      minimum_period_months: nums.minimum_period_months,
      maximum_period_months: nums.maximum_period_months,
      minimum_period_days: nums.minimum_period_days,
      maximum_period_days: nums.maximum_period_days,
      installment_frequency: optText(body?.installment_frequency),
      minimum_installment_amount: nums.minimum_installment_amount,
      maximum_installment_amount: nums.maximum_installment_amount,
      premature_closure_allowed: body?.premature_closure_allowed !== false,
      premature_penal_rate: nums.premature_penal_rate,
      auto_renewal_allowed: body?.auto_renewal_allowed === true,
      tds_applicable: body?.tds_applicable === true,
      penal_rate: nums.penal_rate,
      agent_commission_percent: nums.agent_commission_percent,
      minimum_age: nums.minimum_age,
      maximum_age: nums.maximum_age,
      is_staff_only: body?.is_staff_only === true,
      deposit_gl_account: depositGl,
      interest_payable_gl_account: payableGl,
      interest_expense_gl_account: expenseGl,
      penal_interest_gl_account: optText(body?.penal_interest_gl_account),
    },
  }
}

// ── Database helpers ─────────────────────────────────────────────────────────

/** The categories as stored (the database is the source of truth), in display order. */
export async function listCategories(db: Queryable) {
  const { rows } = await db.query(
    `SELECT category_id, category_code, category_name, account_deposit_type, display_order
       FROM deposit_scheme_categories
      ORDER BY display_order, category_id`
  )
  return rows as {
    category_id: number
    category_code: DepositSchemeCategoryCode
    category_name: string
    account_deposit_type: "TERM" | "RECURRING"
    display_order: number
  }[]
}

/** The stored category for an id or code, or null when there is no such category. */
export async function getCategory(db: Queryable, v: unknown) {
  const known = findCategory(v)
  if (!known) return null
  const { rows } = await db.query(
    `SELECT category_id, category_code, category_name, account_deposit_type
       FROM deposit_scheme_categories WHERE category_id = $1`,
    [known.id]
  )
  return rows[0] ?? null
}

/** Deposit accounts opened under a branch scheme. */
export async function accountsUnderScheme(db: Queryable, branchId: string | number, schemeId: number | string) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM deposit_account WHERE branch_id = $1 AND schemeid = $2::numeric`,
    [Number(branchId), Number(schemeId)]
  )
  return Number(rows[0]?.n) || 0
}
