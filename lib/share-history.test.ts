import { describe, expect, it } from "vitest"
import { buildShareHistory, shareCount, type ShareTxnInput } from "./share-history"
import { toPaise } from "./money"

// Synthetic member, face value ₹100 per share; rows in posting order (oldest first)
const txn = (id: number, date: string, credit: string, debit: string, status: string, voucherNo: number | null = id): ShareTxnInput => ({
  id,
  date,
  voucherNo,
  voucherType: "CASH",
  credit,
  debit,
  status,
  narration: null,
})

describe("buildShareHistory", () => {
  const txns = [
    txn(1, "2025-04-01", "1000.00", "0.00", "COMPLETED"), // first purchase: 10 shares
    txn(2, "2025-06-15", "500.00", "0.00", "COMPLETED"), // additional: 5 shares
    txn(3, "2025-09-01", "300.00", "0.00", "REJECTED"), // never posted — left out
    txn(4, "2026-01-10", "0.00", "200.00", "COMPLETED"), // withdrawal: 2 shares
    txn(5, "2026-03-31", "400.00", "0.00", "PENDING"), // awaiting verification
  ]
  const h = buildShareHistory(txns, 100)

  it("lists newest first and leaves out rejected rows", () => {
    expect(h.rows.map((r) => r.id)).toEqual(["5", "4", "2", "1"])
  })

  it("names each transaction from its row", () => {
    expect(h.rows.map((r) => r.type)).toEqual([
      "Additional Share Purchase",
      "Share Withdrawal / Refund",
      "Additional Share Purchase",
      "Share Purchase",
    ])
  })

  it("runs the balance over approved rows only", () => {
    expect(h.rows.map((r) => r.runningBalance)).toEqual([null, 1300, 1500, 1000])
    expect(h.rows.map((r) => r.status)).toEqual(["PENDING", "VERIFIED", "VERIFIED", "VERIFIED"])
  })

  it("gives debit, credit, amount and shares per row", () => {
    expect(h.rows[1]).toMatchObject({ debit: 200, credit: 0, amount: 200, shares: 2, voucherNo: "4" })
    expect(h.rows[3]).toMatchObject({ debit: 0, credit: 1000, amount: 1000, shares: 10 })
  })

  it("totals the approved share capital and keeps pending apart", () => {
    expect(h.totals).toEqual({ shares: 13, amount: 1300, pendingCredit: 400, pendingDebit: 0 })
  })

  it("counts legacy approved statuses as verified", () => {
    const legacy = buildShareHistory([txn(1, "2024-04-01", "100", "0", "approved")], 100)
    expect(legacy.rows[0]).toMatchObject({ status: "VERIFIED", runningBalance: 100 })
  })

  it("calls a pending first purchase the Share Purchase", () => {
    const first = buildShareHistory([txn(1, "2026-04-01", "100", "0", "PENDING")], 100)
    expect(first.rows[0]).toMatchObject({ type: "Share Purchase", status: "PENDING", runningBalance: null })
    expect(first.totals).toEqual({ shares: 0, amount: 0, pendingCredit: 100, pendingDebit: 0 })
  })

  it("adds in paise without float drift", () => {
    const many = Array.from({ length: 10 }, (_, i) => txn(i + 1, "2026-01-01", "0.10", "0", "COMPLETED"))
    expect(buildShareHistory(many, 100).totals.amount).toBe(1)
  })

  it("has no share counts when the face value isn't configured", () => {
    const none = buildShareHistory(txns, null)
    expect(none.rows.every((r) => r.shares === null)).toBe(true)
    expect(none.totals.shares).toBeNull()
    expect(none.totals.amount).toBe(1300)
  })

  it("is empty for a member with no share transactions", () => {
    expect(buildShareHistory([], 100)).toEqual({
      rows: [],
      totals: { shares: 0, amount: 0, pendingCredit: 0, pendingDebit: 0 },
    })
  })
})

describe("shareCount", () => {
  it("divides by the face value, to 2 decimals", () => {
    expect(shareCount(toPaise("1000"), 100)).toBe(10)
    expect(shareCount(toPaise("250"), 100)).toBe(2.5)
    expect(shareCount(toPaise("100"), 30)).toBe(3.33)
    expect(shareCount(toPaise("100"), 0)).toBeNull()
  })
})
