import { describe, expect, it } from "vitest"
import {
  accrueInterest,
  allocateCollection,
  applyCollection,
  collectionBasis,
  collectionSummary,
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
    // 10,000 × 12% × 26/365 = 85.479 → ₹85 (whole rupees)
    expect(d.installments[0]).toMatchObject({ stage: "RUNNING", interest_days: 26, interest_base: 10000, interest_due: 85, penal_due: 0 })
    expect(d.installments[1].stage).toBe("UPCOMING")
    expect(d.totals).toMatchObject({ principal_overdue: 0, interest_accrued: 85, penal_due: 0 })
  })

  it("charges scheduled interest on due instalments and penal on overdue principal", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20" })
    const [a, b, c] = d.installments
    // 3333.33 × 2% × 33/365 = 6.027 → ₹6
    expect(a).toMatchObject({ stage: "DUE", interest_basis: "SCHEDULED", interest_due: 100, overdue_days: 33, penal_days: 33, penal_due: 6 })
    // scheduled interest 66.67 → ₹67; penal 3333.33 × 2% × 5/365 = 0.913 → ₹1
    expect(b).toMatchObject({ stage: "DUE", interest_due: 67, overdue_days: 5, penal_due: 1 })
    // 3333.34 × 12% × 5/365 = 5.479 → ₹5
    expect(c).toMatchObject({ stage: "RUNNING", period_start: "2026-03-15", interest_days: 5, interest_due: 5 })
    expect(d.totals).toMatchObject({
      principal_overdue: 6666.66,
      interest_overdue: 167,
      interest_due: 172,
      penal_due: 7,
      total_due_now: 6840.66,
    })
  })

  it("gives grace days free of penal interest", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20", penaltyGraceDays: 7 })
    // 3333.33 × 2% × 26/365 = 4.749 → ₹5; instalment 2 is within its grace period
    expect(d.installments[0]).toMatchObject({ overdue_days: 33, penal_from: "2026-02-22", penal_days: 26, penal_due: 5 })
    expect(d.installments[1]).toMatchObject({ overdue_days: 5, penal_days: 0, penal_due: 0 })
  })

  it("does not charge interest or penal again after a collection", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20" })
    const paid = collect(rows, d1, defaultCollection(d1))
    expect(paid.map((r) => r.payment_status)).toEqual(["PAID", "PAID", "PENDING"])

    // same day: nothing more due on the settled instalments
    const d2 = computeLoanDues(paid, { ...cfg, asOf: "2026-03-20" })
    expect(d2.totals).toMatchObject({ principal_overdue: 0, interest_overdue: 0, penal_due: 0 })

    // ten days later: only the running instalment's interest since the collection
    // (its interest up to 20 Mar was collected with the overdue dues)
    const d3 = computeLoanDues(paid, { ...cfg, asOf: "2026-03-30" })
    // ₹5 charged up to 20 Mar + 3333.34 × 12% × 10/365 (10.96) = 15.96 → ₹16, less ₹5 paid
    expect(d3.totals).toMatchObject({ penal_due: 0, interest_due: 11 })
  })

  it("keeps a part-paid instalment open with the remainder due", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-02-25" })
    // instalment 1: 100 interest + 3333.33 principal; penal 3333.33 × 2% × 10/365 = 1.83 → ₹2
    expect(d1.installments[0]).toMatchObject({ interest_due: 100, penal_due: 2 })
    // instalment 2 is running with ₹22 accrued (6666.67 × 12% × 10/365 = 21.92 → ₹22): all
    // interest is taken before principal, so ₹1,500 = penal 2 + interest 122 + principal 1376
    const split = splitCollection(d1, 1500)
    expect(split).toEqual({ penal: 2, interest: 122, principal: 1376, excess: 0 })
    const part = collect(rows, d1, split)
    expect(part[0]).toMatchObject({ payment_status: "PENDING", penal_interest_charged: 2, penal_interest_paid: 2, interest_paid: 100, principal_paid: 1376 })
    expect(part[1]).toMatchObject({ payment_status: "PENDING", interest_paid: 22, interest_calculated_upto: "2026-02-25" })

    // ten days later: penal only on the principal still unpaid, for the new days
    const d2 = computeLoanDues(part, { ...cfg, asOf: "2026-03-07" })
    // ₹2 charged + 1957.33 × 2% × 10/365 (1.07) = 3.07 → ₹3, less ₹2 paid
    expect(d2.installments[0]).toMatchObject({ principal_unpaid: 1957.33, interest_due: 0, penal_days: 10, penal_charged: 3, penal_due: 1 })
  })

  it("refuses more interest or penal than is due", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-20" })
    expect(allocateCollection(d, { principal: 0, interest: 200, penal: 0 }).error).toMatch(/Interest .* exceeds the interest due \(₹172\.00\)/)
    expect(allocateCollection(d, { principal: 0, interest: 0, penal: 7.01 }).error).toMatch(/Penal interest .* exceeds/)
    expect(splitCollection(d, 20000).excess).toBeGreaterThan(0)
  })

  it("closes every instalment when the loan is paid off early", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-02-10" })
    expect(d.totals.payoff_amount).toBe(10085)
    const closed = collect(rows, d, splitCollection(d, d.totals.payoff_amount))
    expect(closed.every((r) => r.payment_status === "PAID")).toBe(true)
  })

  it("keeps an instalment paid early open for the rest of its scheduled interest", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-02-10" })
    const early = collect(rows, d1, { principal: 3333.33, interest: 85, penal: 0 })
    expect(early[0]).toMatchObject({ payment_status: "PENDING", interest_calculated_upto: "2026-02-10" })

    // on the due date: interest for the last 5 days on the principal still outstanding
    const d2 = computeLoanDues(early, { ...cfg, asOf: "2026-02-15" })
    // ₹85 charged + 6666.67 × 12% × 5/365 (10.96) = 95.96 → ₹96, less ₹85 paid
    expect(d2.installments[0]).toMatchObject({ stage: "DUE", interest_basis: "ACCRUED", interest_days: 5, interest_due: 11, penal_due: 0 })
  })
})

describe("interest on the principal actually outstanding", () => {
  const rows = toRows(
    buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-02-15",
    disbursementDate: "2026-01-15",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 1,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
  }

  it("works out a later instalment's interest on the balance left after a prepayment", () => {
    const d1 = computeLoanDues(rows, cfg)
    // instalment 1 in full, plus instalment 2's principal in advance
    const pre = collect(rows, d1, { principal: 6666.66, interest: 100, penal: 0 })
    expect(pre.map((r) => r.payment_status)).toEqual(["PAID", "PENDING", "PENDING"])

    const d2 = computeLoanDues(pre, { ...cfg, asOf: "2026-03-15" })
    // scheduled 66.67 assumed 6,666.67 outstanding; only 3,333.34 was:
    // 3,333.34 × 12% × 28/365 = 30.6849 → ₹31
    expect(d2.installments[1]).toMatchObject({
      stage: "DUE",
      interest_basis: "ACCRUED",
      interest_base: 3333.34,
      interest_days: 28,
      interest_due: 31,
      principal_unpaid: 0,
    })
  })

  it("keeps the scheduled interest when the balance is as scheduled", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-15" })
    expect(d.installments[1]).toMatchObject({ interest_basis: "SCHEDULED", interest_due: 67 }) // 66.67 → ₹67
  })

  it("keeps Flat interest on the loan principal", () => {
    const flat = { ...cfg, interestMethod: "FLAT" }
    const d1 = computeLoanDues(rows, flat)
    const pre = collect(rows, d1, { principal: 6666.66, interest: 100, penal: 0 })
    const d2 = computeLoanDues(pre, { ...flat, asOf: "2026-03-15" })
    expect(d2.installments[1]).toMatchObject({ interest_basis: "SCHEDULED", interest_due: 67 })
  })
})

describe("interest on the loan account's outstanding", () => {
  const rows = toRows(
    buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-03-20",
    disbursementDate: "2026-01-15",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 1,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
    outstandingPrincipal: 10000,
  }

  it("accrues every period on the outstanding, not the schedule's interest", () => {
    const d = computeLoanDues(rows, cfg)
    expect(d).toMatchObject({ interest_on: "ACCOUNT", account_outstanding: 10000 })
    const [a, b, c] = d.installments
    // 10,000 × 12% × 31/365 = 101.92 → ₹102 · × 28/365 = 92.05 → ₹92 · × 5/365 = 16.44 → ₹16
    expect(a).toMatchObject({ interest_basis: "ACCRUED", interest_base: 10000, interest_days: 31, interest_due: 102 })
    expect(b).toMatchObject({ interest_base: 10000, interest_days: 28, interest_due: 92 })
    expect(c).toMatchObject({ stage: "RUNNING", interest_days: 5, interest_due: 16 })
    expect(d.totals.interest_due).toBe(210)
  })

  it("uses the recorded outstanding even when the schedule shows more", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-02-10", outstandingPrincipal: 5000 })
    // 5,000 × 12% × 26/365 = 42.74 → ₹43
    expect(d.installments[0]).toMatchObject({ interest_base: 5000, interest_due: 43 })
  })

  it("falls back to the schedule when the outstanding isn't recorded", () => {
    const d = computeLoanDues(rows, { ...cfg, outstandingPrincipal: null })
    expect(d.interest_on).toBe("SCHEDULE")
    expect(d.installments[0]).toMatchObject({ interest_basis: "SCHEDULED", interest_due: 100 })
  })

  it("fixes the running interest when principal is collected, then runs on the new outstanding", () => {
    const d1 = computeLoanDues(rows, cfg)
    const split = splitCollection(d1, 7000)
    const paid = collect(rows, d1, split)
    // principal collected on overdue instalments still changes the base for the running one
    expect(paid[2]).toMatchObject({ interest_calculated_upto: "2026-03-20", interest_charged: 16 })

    const outstanding = Math.round((10000 - split.principal) * 100) / 100
    const d2 = computeLoanDues(paid, { ...cfg, asOf: "2026-03-30", outstandingPrincipal: outstanding })
    // all interest to 20 Mar was collected; ₹16 charged + 10 days on the new outstanding, in whole rupees
    const days10 = Math.round(outstanding * 12 * 10 / 365) / 100
    expect(split.interest).toBe(d1.totals.interest_due)
    expect(d2.installments[2]).toMatchObject({ interest_from: "2026-03-20", interest_days: 10, interest_base: outstanding })
    expect(d2.totals.interest_due).toBe(Math.round(16 + days10) - 16)
  })
})

describe("suggested collection by business date", () => {
  // 10,000 @ 12%, due 15 Feb / 15 Mar / 15 Apr; outstanding from loan_applications
  const rows = toRows(
    buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-03-20",
    disbursementDate: "2026-01-15",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 1,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
    outstandingPrincipal: 10000,
  }

  it("A: overdue rows → overdue principal + interest + penal", () => {
    const d = computeLoanDues(rows, cfg)
    expect(collectionBasis(d)).toMatchObject({ basis: "OVERDUE", overdue_installments: [1, 2], overdue_principal: 6666.66 })
    const split = defaultCollection(d)
    // interest on 10,000 for 15 Jan – 20 Mar (₹102 + ₹92 + ₹16); penal on overdue rows
    expect(split).toEqual({ principal: 6666.66, interest: 210, penal: d.totals.penal_due })
    expect(d.totals.penal_due).toBeGreaterThan(0)
    expect(allocateCollection(d, split).error).toBeNull()
  })

  it("A: a row due today isn't overdue — its principal stays out", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-03-15" })
    expect(collectionBasis(d)).toMatchObject({ basis: "OVERDUE", overdue_installments: [1], due_today_installments: [2] })
    expect(defaultCollection(d).principal).toBe(3333.33)
  })

  it("B: nothing overdue, a row due today → interest only", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-02-15" })
    expect(collectionBasis(d1)).toMatchObject({ basis: "DUE_TODAY", due_today_installments: [1] })
    // 10,000 × 12% × 31/365 = 101.92 → ₹102, no principal, no penal
    expect(defaultCollection(d1)).toEqual({ principal: 0, interest: 102, penal: 0 })
  })

  it("neither → interest on the outstanding only", () => {
    const d = computeLoanDues(rows, { ...cfg, asOf: "2026-02-10" })
    expect(collectionBasis(d).basis).toBe("INTEREST")
    // 10,000 × 12% × 26/365 = 85.48 → ₹85
    expect(defaultCollection(d)).toEqual({ principal: 0, interest: 85, penal: 0 })
  })

  it("interest collected on the due date isn't charged again when the row turns overdue", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2026-02-15" })
    const paid = collect(rows, d1, defaultCollection(d1))
    expect(paid[0]).toMatchObject({ payment_status: "PENDING", interest_paid: 102 })
    const d2 = computeLoanDues(paid, { ...cfg, asOf: "2026-02-16" })
    expect(collectionBasis(d2).basis).toBe("OVERDUE")
    // instalment 1: no interest left; instalment 2: one day on 10,000 = 3.29 → ₹3
    expect(d2.installments[0].interest_due).toBe(0)
    expect(d2.totals.interest_due).toBe(3)
    expect(defaultCollection(d2).principal).toBe(3333.33)
  })
})

describe("collection summary on the account's outstanding", () => {
  const rows = toRows(
    buildRepaymentSchedule({ principal: 100000, annualRate: 12, tenureMonths: 12, method: "ON_MATURITY", frequency: "CLOSING_TIME", startDate: "2026-01-01" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-01-31",
    disbursementDate: "2026-01-01",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 0,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
    outstandingPrincipal: 100000,
  }

  it("₹1,00,000 @ 12% for 30 days, then ₹20,000 collected", () => {
    const d1 = computeLoanDues(rows, cfg)
    const split = splitCollection(d1, 20000)
    const s1 = collectionSummary(d1, split)
    // 1,00,000 × 12% × 30/365 = 986.30 → ₹986
    expect(s1).toMatchObject({ outstanding_principal: 100000, applicable_interest: 986, total_outstanding: 100986 })
    expect(s1.remaining.total).toBe(80986)

    // the account's outstanding goes down by the principal collected
    const part = collect(rows, d1, split)
    const d2 = computeLoanDues(part, { ...cfg, asOf: "2026-03-02", outstandingPrincipal: 100000 - split.principal })
    const s2 = collectionSummary(d2, { principal: 0, interest: 0, penal: 0 })
    // 80,986 × 12% × 30/365 = 798.77 → ₹799
    expect(s2).toMatchObject({ outstanding_principal: 80986, interest_from: "2026-01-31", applicable_interest: 799, total_outstanding: 81785 })
  })
})

describe("collection summary", () => {
  // 1,00,000 @ 12% on maturity, 30 days after disbursement
  const rows = toRows(
    buildRepaymentSchedule({ principal: 100000, annualRate: 12, tenureMonths: 12, method: "ON_MATURITY", frequency: "CLOSING_TIME", startDate: "2026-01-01" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-01-31",
    disbursementDate: "2026-01-01",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 0,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
  }

  it("adds outstanding principal, interest and charges, and what remains after a collection", () => {
    const d = computeLoanDues(rows, cfg)
    const split = splitCollection(d, 20000)
    const s = collectionSummary(d, split)
    // 1,00,000 × 12% × 30/365 = 986.30 → ₹986
    expect(s).toMatchObject({
      outstanding_principal: 100000,
      interest_rate: 12,
      interest_from: "2026-01-01",
      collection_date: "2026-01-31",
      applicable_interest: 986,
      other_charges: 0,
      total_outstanding: 100986,
      collection_amount: 20000,
      excess: 0,
    })
    // interest first, then principal
    expect(s.remaining).toEqual({ principal: 80986, interest: 0, penal: 0, total: 80986 })
  })

  it("starts interest from the last collection and reports an excess", () => {
    const d1 = computeLoanDues(rows, cfg)
    const part = collect(rows, d1, splitCollection(d1, 20000))
    const d2 = computeLoanDues(part, { ...cfg, asOf: "2026-03-02" })
    const s = collectionSummary(d2, { principal: 0, interest: 0, penal: 0 })
    // ₹986 charged + 80,986 × 12% × 30/365 (798.77) = 1784.77 → ₹1,785, less ₹986 paid = ₹799
    expect(s).toMatchObject({ outstanding_principal: 80986, interest_from: "2026-01-31", applicable_interest: 799 })
    expect(collectionSummary(d2, { principal: 90000, interest: 0, penal: 0 }).excess).toBeGreaterThan(0)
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
    // 10,000 × 12% × 90/365 = 295.89 → ₹296
    expect(d1.installments[0]).toMatchObject({ stage: "RUNNING", interest_days: 90, interest_due: 296 })
    const part = collect(rows, d1, { principal: 4000, interest: 296, penal: 0 })
    expect(part[0].payment_status).toBe("PENDING")

    const d2 = computeLoanDues(part, { ...cfg, asOf: "2026-07-01" })
    // ₹296 charged + 6,000 × 12% × 91/365 (179.51) = 475.51 → ₹476, less ₹296 paid
    expect(d2.installments[0]).toMatchObject({ interest_from: "2026-04-01", interest_days: 91, interest_base: 6000, interest_due: 180 })

    const closed = collect(part, d2, splitCollection(d2, d2.totals.payoff_amount))
    expect(closed[0].payment_status).toBe("PAID")
  })

  it("carries penal interest not collected and adds only the new days", () => {
    const d1 = computeLoanDues(rows, { ...cfg, asOf: "2027-01-31" })
    // 10,000 × 2% × 30/365 = 16.44 → ₹16
    expect(d1.installments[0]).toMatchObject({ interest_due: 1200, overdue_days: 30, penal_due: 16 })
    const part = collect(rows, d1, { principal: 0, interest: 1200, penal: 10 })

    const same = computeLoanDues(part, { ...cfg, asOf: "2027-01-31" })
    expect(same.installments[0]).toMatchObject({ interest_due: 0, penal_carried: 6, penal_days: 0, penal_due: 6 })

    const later = computeLoanDues(part, { ...cfg, asOf: "2027-02-10" })
    // ₹16 charged + 10,000 × 2% × 10/365 (5.48) = 21.48 → ₹21, less ₹10 paid
    expect(later.installments[0]).toMatchObject({ penal_days: 10, penal_accrued: 5, penal_charged: 21, penal_due: 11 })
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

describe("collection amount split: penal → interest → principal", () => {
  // As on 20 Mar (schedule basis): instalments 1 and 2 overdue (interest 100 + 67, penal 6 + 1,
  // principal 3333.33 each), instalment 3 running (interest 5) → penal 7, interest 172
  const rows = toRows(
    buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" })
  )
  const cfg: DuesConfig = {
    asOf: "2026-03-20",
    disbursementDate: "2026-01-15",
    annualRate: 12,
    penalRate: 2,
    penaltyGraceDays: 0,
    periodMonths: 1,
    interestMethod: "REDUCING_BALANCE",
    rounding: "NEAREST",
  }
  const d = computeLoanDues(rows, cfg)

  it("takes all interest, the running instalment's included, before any principal", () => {
    expect(d.totals).toMatchObject({ penal_due: 7, interest_due: 172, principal_overdue: 6666.66 })
    expect(splitCollection(d, 3500)).toEqual({ penal: 7, interest: 172, principal: 3321, excess: 0 })
    // exactly penal + all interest: nothing left for principal
    expect(splitCollection(d, 179)).toEqual({ penal: 7, interest: 172, principal: 0, excess: 0 })
  })

  it("part-allocates to the priority the amount runs out in", () => {
    expect(splitCollection(d, 5)).toEqual({ penal: 5, interest: 0, principal: 0, excess: 0 })
    expect(splitCollection(d, 100)).toEqual({ penal: 7, interest: 93, principal: 0, excess: 0 })
  })

  it("allocates each component oldest instalment first and carries the rest forward", () => {
    const split = splitCollection(d, 3500)
    const { allocations, error } = allocateCollection(d, split)
    expect(error).toBeNull()
    expect(allocations).toEqual([
      { installment_no: 1, penal: 6, interest: 100, principal: 3321 },
      { installment_no: 2, penal: 1, interest: 67, principal: 0 },
      { installment_no: 3, penal: 0, interest: 5, principal: 0 },
    ])
    // what verification applies: instalment 1 stays open with 12.33 principal unpaid
    const after = computeLoanDues(collect(rows, d, split), cfg)
    expect(after.installments[0]).toMatchObject({ stage: "DUE", principal_unpaid: 12.33, interest_due: 0, penal_due: 0 })
    expect(after.totals).toMatchObject({ interest_due: 0, penal_due: 0 })
  })

  it("full dues and payoff are unchanged", () => {
    expect(splitCollection(d, 6845.66)).toEqual({ penal: 7, interest: 172, principal: 6666.66, excess: 0 })
    expect(splitCollection(d, d.totals.payoff_amount).excess).toBe(0)
  })
})
