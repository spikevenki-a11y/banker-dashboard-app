import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import { RUNNING_BALANCE_MODULES } from "@/lib/porting/running-balance"
import { REJECT_LEDGER_MODULES, reverseLedgerBalancesOnReject, reverseLedgerSql } from "./voucher-reject-ledgers"

const flat = (s: string) => s.replace(/\s+/g, " ")
const sqlOf = (txnTable: string) => flat(reverseLedgerSql(REJECT_LEDGER_MODULES.find((m) => m.txnTable === txnTable)!))
const DEBIT_NATURE = ["other_assets_transactions", "sundry_debitors_transactions", "expense_transactions"]

describe("reverseLedgerSql", () => {
  it("covers every bank-level module, with the same tables and balance side as the running balance rules", () => {
    const bankLevel = RUNNING_BALANCE_MODULES.filter((m) => m.verifiedBy !== "ROW_STATUS")
    const pick = (table: string, accounts: string, side: string) => `${table}|${accounts}|${side}`
    expect(REJECT_LEDGER_MODULES.map((m) => pick(m.txnTable, m.accountsTable, m.increasesOn)).sort()).toEqual(
      bankLevel.map((m) => pick(m.table, m.accountsTable, m.increasesOn)).sort()
    )
  })

  it("takes debits back out of debit-nature accounts and credits out of the rest", () => {
    for (const m of REJECT_LEDGER_MODULES) {
      const debitFirst = /SUM\(COALESCE\(\w\.debit_amount, 0\) - COALESCE\(\w\.credit_amount, 0\)\)/.test(reverseLedgerSql(m))
      expect([m.txnTable, debitFirst]).toEqual([m.txnTable, DEBIT_NATURE.includes(m.txnTable)])
    }
  })

  it("adds up all entries on an account and stays within the branch", () => {
    for (const m of REJECT_LEDGER_MODULES) {
      expect(flat(reverseLedgerSql(m))).toMatch(/GROUP BY \w\.account_number\) e WHERE m\.branch_id = \$1::bigint/)
      expect(flat(reverseLedgerSql(m))).toMatch(/WHERE \w\.branch_id = \$1::bigint/)
    }
  })

  it("never matches income or expenses on the reference number typed by the user", () => {
    expect(sqlOf("expense_transactions")).toContain("t.gl_batch_id = $2::bigint")
    expect(sqlOf("income_transactions")).toContain("l.batch_id = $2::bigint")
    for (const t of ["expense_transactions", "income_transactions"]) expect(sqlOf(t)).not.toContain("reference_no")
  })
})

describe("reverseLedgerBalancesOnReject", () => {
  it("runs once per module with the session branch and the batch", async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] }))
    await reverseLedgerBalancesOnReject({ query }, { branchId: 1, batchId: 25 })
    expect(query).toHaveBeenCalledTimes(REJECT_LEDGER_MODULES.length)
    expect(query.mock.calls.every((c) => JSON.stringify(c[1]) === "[1,25]")).toBe(true)
  })

  it("is used by both the single and the bulk verify routes", () => {
    for (const f of ["route.ts", "bulk/route.ts"]) {
      const src = readFileSync(new URL(`../app/api/fas/verify-voucher/${f}`, import.meta.url), "utf8")
      expect(src).toMatch(/await reverseLedgerBalancesOnReject\(client, \{ branchId(: u\.branch)?, batchId: batch\.batch_id \}\)/)
      expect(src).not.toContain("txnTable:")
    }
  })
})
