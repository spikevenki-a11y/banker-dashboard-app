import { describe, expect, it } from "vitest"
import {
  accrueInterest,
  allocateCollection,
  applyCollection,
  computeLoanDues,
  defaultCollection,
  splitCollection,
  type DuesConfig,
  type DuesScheduleRow,
  type LoanDues,
} from "./loan-collection-dues"
import { buildRepaymentSchedule } from "./loan-repayment-schedule"
import { toPaise } from "./money"

const toRows = (s: ReturnType<typeof buildRepaymentSchedule>): DuesScheduleRow[] =>
  s.map((r) => ({
    installment_no: r.installment_no,
    due_date: r.due_date,
    principal_amount: r.principal,
    interest_amount: r.interest,
    installment_type: r.installment_type,
    payment_status: "PENDING",
  }))

// Applies a collection to the stored rows, the way POST /api/loans/repayment does
function collect(rows: DuesScheduleRow[], dues: LoanDues, split: { principal: number; interest: number; penal: number }) {
  const { allocations, error } = allocateCollection(dues, split)
  expect(error).toBeNull()
  const updates = new Map(applyCollection(dues, allocations).map((u) => [u.installment_no, u]))
  return rows.map((r) => {
    const u = updates.get(Number(r.installment_no))
    if (!u) return r
    return {
      ...r,
      principal_paid: u.principal_paid,
      interest_paid: u.interest_paid,
      interest_charged: u.interest_charged,
      interest_calculated_upto: u.interest_calculated_upto,
      penal_interest_charged: u.penal_interest_charged,
      penal_interest_paid: u.penal_interest_paid,
      penal_calculated_upto: u.penal_calculated_upto,
      payment_status: u.settled ? "PAID" : r.payment_status,
    }
  })
}

describe("Fixed Principal, monthly", () => {
  // 10,000 @ 12% for 3 months from 15 Jan: due 15 Feb / 15 Mar / 15 Apr,
  // principal 3333.33 / 3333.33 / 3333.34, interest 100.00 / 66.67 / 33.33
  const rows = toRows(
    buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-02-10",
    disbursementDate: "2026-01-15",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 1,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
  }

  it("accrues interest day-wise in the running period", () => {
    const d = computeLoanDues(rows, cfg)
    // 10,000 × 12% × 26/365 = 85.479 → 85.48
    expect(d.installments[0]).toMatchObject({ stage: "RUNNING", interest_days: 26, interest_base: 10000, interest_due: 85.48, penal_due: 0 })
    expect(d.installments[1].stage).toBe("UPCOMING")
    expect(d.totals).toMatchObject({ principal_overdue: 0, interest_accrued: 85.48, penal_due: 0 })
  })

  it("charges scheduled interest on due instalments and penal on overdue principal", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20" })
    const [a, b, c] = d.installments
    // 3333.33 × 2% × 33/365 = 6.027 → 6.03
    expect(a).toMatchObject({ stage: "DUE", interest_basis: "SCHEDULED", interest_due: 100, overdue_days: 33, penal_days: 33, penal_due: 6.03 })
    // 3333.33 × 2% × 5/365 = 0.913 → 0.91
    expect(b).toMatchObject({ stage: "DUE", interest_due: 66.67, overdue_days: 5, penal_due: 0.91 })
    // 3333.34 × 12% × 5/365 = 5.479 → 5.48
    expect(c).toMatchObject({ stage: "RUNNING", period_start: "2026-03-15", interest_days: 5, interest_due: 5.48 })
    expect(d.totals).toMatchObject({
      principal_overdue: 6666.66,
      interest_overdue: 166.67,
      interest_due: 172.15,
      penal_due: 6.94,
      total_due_now: 6840.27,
    })
  })

  it("gives grace days free of penal interest", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20", penaltyGraceDays: 7 })
    // 3333.33 × 2% × 26/365 = 4.749 → 4.75; instalment 2 is within its grace period
    expect(d.installments[0]).toMatchObject({ overdue_days: 33, penal_from: "2026-02-22", penal_days: 26, penal_due: 4.75 })
    expect(d.installments[1]).toMatchObject({ overdue_days: 5, penal_days: 0, penal_due: 0 })
  })

  it("does not charge interest or penal again after a collection", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20" })
    const paid = collect(rows, d1, defaultCollection(d1))
    expect(paid.map((r) => r.payment_status)).toEqual(["PAID", "PAID", "PENDING"])

    // same day: nothing more due on the settled instalments
    const d2 = computeLoanDues(paid, { ...cfg, asOf: "2026-03-20" })
    expect(d2.totals).toMatchObject({ principal_overdue: 0, interest_overdue: 0, penal_due: 0 })

    // ten days later: only the running instalment's interest, from its period start
    const d3 = computeLoanDues(paid, { ...cfg, asOf: "2026-03-30" })
    // 3333.34 × 12% × 15/365 = 16.438 → 16.44
    expect(d3.totals).toMatchObject({ penal_due: 0, interest_due: 16.44 })
  })

  it("keeps a part-paid instalment open with the remainder due", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-02-25" })
    // instalment 1: 100 interest + 3333.33 principal; penal 3333.33 × 2% × 10/365 = 1.83
    expect(d1.installments[0]).toMatchObject({ interest_due: 100, penal_due: 1.83 })
    const part = collect(rows, d1, splitCollection(d1, 1500))
    expect(part[0]).toMatchObject({ payment_status: "PENDING", penal_interest_paid: 1.83, interest_paid: 100, principal_paid: 1398.17 })

    // ten days later: penal only on the principal still unpaid, for the new days
    const d2 = computeLoanDues(part, { ...cfg, asOf: "2026-03-07" })
    // 1935.16 × 2% × 10/365 = 1.060 → 1.06
    expect(d2.installments[0]).toMatchObject({ principal_unpaid: 1935.16, interest_due: 0, penal_days: 10, penal_due: 1.06 })
  })

  it("refuses more interest or penal than is due", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20" })
    expect(allocateCollection(d, { principal: 0, interest: 200, penal: 0 }).error).toMatch(/Interest .* exceeds the interest due \(₹172\.15\)/)
    expect(allocateCollection(d, { principal: 0, interest: 0, penal: 7 }).error).toMatch(/Penal interest .* exceeds/)
    expect(splitCollection(d, 20000).excess).toBeGreaterThan(0)
  })

  it("closes every instalment when the loan is paid off early", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-02-10" })
    expect(d.totals.payoff_amount).toBe(10085.48)
    const closed = collect(rows, d, splitCollection(d, d.totals.payoff_amount))
    expect(closed.every((r) => r.payment_status === "PAID")).toBe(true)
  })

  it("keeps an instalment paid early open for the rest of its scheduled interest", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-02-10" })
    const early = collect(rows, d1, { principal: 3333.33, interest: 85.48, penal: 0 })
    expect(early[0]).toMatchObject({ payment_status: "PENDING", interest_calculated_upto: "2026-02-10" })

    // on the due date: interest for the last 5 days on the principal still outstanding
    const d2 = computeLoanDues(early, { ...cfg, asOf: "2026-02-15" })
    // 6666.67 × 12% × 5/365 = 10.959 → 10.96
    expect(d2.installments[0]).toMatchObject({ stage: "DUE", interest_basis: "ACCRUED", interest_days: 5, interest_due: 10.96, penal_due: 0 })
  })
})

describe("On Maturity", () => {
  // 10,000 @ 12% for 12 months: one instalment on 1 Jan 2027 with 1,200 interest
  const rows = toRows(
    buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 12, method: "ON_MATURITY", frequency: "CLOSING_TIME", startDate: "2026-01-01" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-04-01",
    disbursementDate: "2026-01-01",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 0,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
  }

  it("accrues interest on the principal outstanding after a part-payment", () => {
    const d1 = computeLoanDues(rows, cfg)
    // 10,000 × 12% × 90/365 = 295.89
    expect(d1.installments[0]).toMatchObject({ stage: "RUNNING", interest_days: 90, interest_due: 295.89 })
    const part = collect(rows, d1, { principal: 4000, interest: 295.89, penal: 0 })
    expect(part[0].payment_status).toBe("PENDING")

    const d2 = computeLoanDues(part, { ...cfg, asOf: "2026-07-01" })
    // 6,000 × 12% × 91/365 = 179.51
    expect(d2.installments[0]).toMatchObject({ interest_from: "2026-04-01", interest_days: 91, interest_base: 6000, interest_due: 179.51 })

    const closed = collect(part, d2, splitCollection(d2, d2.totals.payoff_amount))
    expect(closed[0].payment_status).toBe("PAID")
  })

  it("carries penal interest not collected and adds only the new days", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2027-01-31" })
    // 10,000 × 2% × 30/365 = 16.44
    expect(d1.installments[0]).toMatchObject({ interest_due: 1200, overdue_days: 30, penal_due: 16.44 })
    const part = collect(rows, d1, { principal: 0, interest: 1200, penal: 10 })

    const same = computeLoanDues(part, { ...cfg, asOf: "2027-01-31" })
    expect(same.installments[0]).toMatchObject({ interest_due: 0, penal_carried: 6.44, penal_days: 0, penal_due: 6.44 })

    const later = computeLoanDues(part, { ...cfg, asOf: "2027-02-10" })
    // 6.44 carried + 10,000 × 2% × 10/365 (5.48)
    expect(later.installments[0]).toMatchObject({ penal_days: 10, penal_accrued: 5.48, penal_due: 11.92 })
  })
})

describe("moratorium without interest instalments", () => {
  it("starts the first instalment's period one frequency before its due date", () => {
    const rows = toRows(
      buildRepaymentSchedule({ principal: 12000, annualRate: 12, tenureMonths: 6, moratoriumMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" })
    )
    const cfg: DuesConfig = {
      asOf: "2026-03-01",
      disbursementDate: "2026-01-15",
      annualRate: 12,
      penalRate: 0,
      penaltyGraceDays: 0,
      periodMonths: 1,
    }
    const d = computeLoanDues(rows, cfg)
    expect(d.installments[0]).toMatchObject({ due_date: "2026-05-15", period_start: "2026-04-15", stage: "UPCOMING", interest_due: 0 })
    expect(d.totals.interest_due).toBe(0)
  })
})

describe("rounding", () => {
  it("follows the scheme's interest rounding", () => {
    const p = toPaise(10000)
    // 10,000 × 12% × 26/365 = 85.4794…
    expect(accrueInterest(p, 12, 26, "NEAREST")).toBe(8548)
    expect(accrueInterest(p, 12, 26, "FLOOR")).toBe(8547)
    expect(accrueInterest(p, 12, 26, "CEIL")).toBe(8548)
    expect(accrueInterest(p, 0, 26, "NEAREST")).toBe(0)
  })
})
