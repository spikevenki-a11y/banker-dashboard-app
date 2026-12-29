import { beforeEach, describe, expect, it, vi } from "vitest"

// Bank-level ledger entries are dated with the session's business date, the same date as
// their voucher, whatever date the request sends.

const queries: { sql: string; params: unknown[] }[] = []
const client = {
  query: async (sql: string, params: unknown[] = []) => {
    queries.push({ sql: sql.replace(/\s+/g, " ").trim(), params })
    if (/last_batch_id/.test(sql)) return { rows: [{ last_batch_id: 25 }] }
    if (/last_voucher_no/.test(sql)) return { rows: [{ last_voucher_no: 7 }] }
    if (/FOR UPDATE OF/i.test(sql)) return { rows: [{ account_number: "A1", current_balance: "100.00", ledger_balance: "100.00", gl_account_code: "500" }] }
    return { rows: [] }
  },
  release: () => {},
}
vi.mock("server-only", () => ({}))
vi.mock("next/headers", () => ({ cookies: async () => ({}) }))
vi.mock("@/lib/connection/db", () => ({ default: { connect: async () => client, query: client.query } }))
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ userId: "u1", fullName: "Test", role: "clerk", branch: "1", businessDate: "2026-03-31" }),
}))
vi.mock("@/lib/dayend-check", () => ({ checkDayEndRestriction: async () => null }))

const modules = [
  { table: "income_transactions", load: () => import("@/app/api/income/transactions/route"), singleEntry: true },
  { table: "expense_transactions", load: () => import("@/app/api/expenses/transactions/route"), singleEntry: true },
  { table: "other_assets_transactions", load: () => import("@/app/api/other-assets/transactions/route") },
  { table: "other_liabilities_transactions", load: () => import("@/app/api/other-liabilities/transactions/route") },
  { table: "grands_and_subsidies_transactions", load: () => import("@/app/api/grants-and-subsidies/transactions/route") },
  { table: "reserve_and_fund_transactions", load: () => import("@/app/api/reserve-and-fund/transactions/route") },
  { table: "provisions_transactions", load: () => import("@/app/api/provisions/transactions/route") },
  { table: "sundry_creditor_transactions", load: () => import("@/app/api/sundry-creditors/transactions/route") },
  { table: "sundry_debitors_transactions", load: () => import("@/app/api/sundry-debtors/transactions/route") },
]

describe.each(modules)("$table entry date", ({ table, load, singleEntry }) => {
  beforeEach(() => {
    queries.length = 0
  })

  const post = async (body: object) => {
    const { POST } = await load()
    const req = new Request("http://test/", { method: "POST", body: JSON.stringify({ transaction_type: "CREDIT", voucher_type: "CASH", ...body }) })
    const res = await POST(req as never)
    return { status: res.status, data: await res.json() }
  }
  const datesOf = (name: string) => queries.filter((q) => q.sql.startsWith(`INSERT INTO ${name} (`)).map((q) => q.params)

  it("ignores a date sent by the browser and matches the voucher", async () => {
    const { status, data } = await post({ entries: [{ account_number: "A1", amount: 10 }], transaction_date: "2026-04-01" })
    expect(status).toBe(201)
    expect(data.transaction_date).toBe("2026-03-31")
    const [entry] = datesOf(table)
    expect(entry[2]).toBe("2026-03-31")
    expect(datesOf("gl_batches")[0][0]).toBe("2026-03-31")
    expect(queries.some((q) => q.params.includes("2026-04-01"))).toBe(false)
  })

  it.runIf(singleEntry)("accepts the single-account request without a date", async () => {
    const { status } = await post({ account_number: "A1", credit_amount: 10 })
    expect(status).toBe(201)
    expect(datesOf(table)[0][2]).toBe("2026-03-31")
  })
})
