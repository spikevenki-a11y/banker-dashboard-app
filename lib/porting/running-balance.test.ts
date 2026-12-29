import { describe, expect, it } from "vitest"
import { toPaise } from "@/lib/money"
import {
  RUNNING_BALANCE_MODULES,
  accountKey,
  calculateRunningBalances,
  findRunningBalanceModule,
  type RunningBalanceTxn,
} from "./running-balance"

const mod = (id: string) => findRunningBalanceModule(id)!
let n = 0
const txn = (o: { cr?: string; dr?: string; stored: string | null; acc?: string; branch?: string; type?: string }): RunningBalanceTxn => ({
  id: String(++n),
  branchId: o.branch ?? "1",
  accountNumber: o.acc ?? "A1",
  date: "2026-04-01",
  type: o.type ?? null,
  debit: toPaise(o.dr ?? "0"),
  credit: toPaise(o.cr ?? "0"),
  stored: o.stored === null ? null : toPaise(o.stored),
})
const opening = (v: string, acc = "A1", branch = "1") => new Map([[accountKey(branch, acc), toPaise(v)]])
const calc = (id: string, txns: RunningBalanceTxn[], openings = new Map()) =>
  calculateRunningBalances(mod(id), txns, openings).map((r) => r.calculated)

describe("calculateRunningBalances", () => {
  it("carries the balance before From Date forward, exactly in paise", () => {
    const rows = calculateRunningBalances(
      mod("savings"),
      [txn({ cr: "0.10", stored: "1000.10" }), txn({ cr: "0.20", stored: "1000.20" }), txn({ dr: "100.05", stored: "900.25" })],
      opening("1000.00")
    )
    expect(rows.map((r) => r.calculated)).toEqual([100010, 100030, 90025])
    expect(rows.map((r) => r.changed)).toEqual([false, true, false])
    expect(rows[2].opening).toBe(100000)
  })

  it("keeps a ported opening when there is no earlier transaction", () => {
    expect(calc("savings", [txn({ cr: "500", stored: "5500" }), txn({ dr: "200", stored: "5000" })])).toEqual([550000, 530000])
  })

  it("starts from zero when the first row has no stored balance", () => {
    expect(calc("sundry-creditors", [txn({ cr: "75.50", stored: null })])).toEqual([7550])
  })

  it("adds debits for expenses, other assets and sundry debtors only", () => {
    for (const m of RUNNING_BALANCE_MODULES) {
      const debitNature = ["expenses", "other-assets", "sundry-debtors"].includes(m.id)
      expect([m.id, ...calc(m.id, [txn({ dr: "10", stored: "0" })], opening("100"))]).toEqual([m.id, debitNature ? 11000 : 9000])
    }
  })

  it("does not reduce a deposit by interest paid out, and closes it to zero", () => {
    expect(
      calc("deposits", [
        txn({ cr: "10000", stored: "10000", type: "DEPOSIT" }),
        txn({ dr: "250", stored: "10000", type: "INTEREST_PAYOUT" }),
        txn({ dr: "10000", stored: "0", type: "CLOSURE" }),
      ])
    ).toEqual([1000000, 1000000, 0])
  })

  it("keeps accounts and branches separate, even with the same account number", () => {
    const openings = new Map([...opening("100"), ...opening("900", "A1", "2")])
    expect(calc("income", [txn({ cr: "1", stored: "0" }), txn({ cr: "1", stored: "0", branch: "2" }), txn({ cr: "1", stored: "0" })], openings))
      .toEqual([10100, 90100, 10200])
  })

  it("changes nothing on a second run", () => {
    const first = calculateRunningBalances(mod("savings"), [txn({ cr: "5", stored: "105" }), txn({ cr: "5", stored: "105" })], new Map())
    const second = calculateRunningBalances(mod("savings"), first.map((r) => ({ ...r, stored: r.calculated })), new Map())
    expect(second.some((r) => r.changed)).toBe(false)
  })

  it("returns nothing for no transactions", () => {
    expect(calc("savings", [])).toEqual([])
  })
})

describe("findRunningBalanceModule", () => {
  it("accepts only listed modules", () => {
    expect(findRunningBalanceModule("savings_transactions; DROP TABLE users")).toBeUndefined()
    expect(findRunningBalanceModule(null)).toBeUndefined()
  })
})
