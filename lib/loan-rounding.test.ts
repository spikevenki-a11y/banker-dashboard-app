// Loans: whole-rupee rounding of Loan Collection interest and of generated repayment
// schedules (member loans), penal interest (always the nearest rupee),
// and what stays to the paisa (Borrowings).
import { describe, expect, it } from "vitest"
import { applyRate, divideBy, roundToRupee, toPaise, toRupees, type Paise } from "./money"
import {
  allocateCollection,
  applyCollection,
  computeLoanDues,
  penalChargedToRupee,
  roundInterestToRupee,
  type DuesConfig,
  type DuesScheduleRow,
} from "./loan-collection-dues"
import { buildRepaymentSchedule, type RepaymentScheduleRow } from "./loan-repayment-schedule"
import { planScheduleUpdate, type SavedScheduleRow } from "./loan-schedule-reconcile"

const rs = (v: string) => toPaise(v)

describe("nearest rupee, a half rupee up", () => {
  it.each([
    ["125.25", 125],
    ["125.49", 125],
    ["125.50", 126],
    ["125.60", 126],
    ["124.50", 125], // not to the even rupee
    ["0.49", 0],
    ["0.50", 1],
  ])("₹%s → ₹%d", (amount, rupees) => {
    expect(toRupees(roundInterestToRupee(rs(amount)))).toBe(rupees)
    expect(toRupees(roundInterestToRupee(rs(amount), "NEAREST"))).toBe(rupees)
    expect(toRupees(roundToRupee(rs(amount), "RUPEE_HALF_UP"))).toBe(rupees)
  })

  it("a scheme with Interest Rounding FLOOR / CEIL keeps its direction, in whole rupees", () => {
    expect(toRupees(roundInterestToRupee(rs("125.60"), "FLOOR"))).toBe(125)
    expect(toRupees(roundInterestToRupee(rs("125.25"), "CEIL"))).toBe(126)
    expect(toRupees(roundInterestToRupee(rs("125.00"), "CEIL"))).toBe(125)
  })

  it("rounds the exact value once (no paisa rounding first)", () => {
    // 1,001 × 1% × 1/2 = 5.005 → ₹5; 1,001 / 2 = 500.50 → ₹501; 10,000.50 / 2 = 5,000.25 → ₹5,000
    expect(applyRate(rs("1001"), 1, 1, 2, "RUPEE_HALF_UP")).toBe(500)
    expect(divideBy(rs("1001"), 2, "RUPEE_HALF_UP")).toBe(50100) // 500.50 → 501
    expect(divideBy(rs("10000.50"), 2, "RUPEE_HALF_UP")).toBe(500000)
    expect(divideBy(rs("10000"), 3)).toBe(333333) // default: still to the paisa
  })
})

// ---- Loan Collection --------------------------------------------------------------------
const legacyRows = (s: RepaymentScheduleRow[]): DuesScheduleRow[] =>
  s.map((r) => ({
    installment_no: r.installment_no,
    due_date: r.due_date,
    principal_amount: r.principal,
    interest_amount: r.interest,
    installment_type: r.installment_type,
    payment_status: "PENDING",
  }))

describe("Loan Collection interest", () => {
  // ₹10,000 @ 12%, monthly, from 15 Jan; the loan account's outstanding is recorded
  const rows = legacyRows(
    buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" }),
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

  it("every interest figure is whole rupees: per instalment, totals, and the suggested collection", () => {
    const d = computeLoanDues(rows, cfg)
    for (const x of d.installments) {
      expect(Number.isInteger(x.interest_charged)).toBe(true)
      expect(Number.isInteger(x.interest_due)).toBe(true)
    }
    expect(d.installments.map((x) => x.interest_due)).toEqual([102, 92, 16]) // 101.92, 92.05, 16.44
    expect(d.totals.interest_due).toBe(210)
    // penal interest is whole rupees too
    for (const x of d.installments) {
      expect(Number.isInteger(x.penal_charged)).toBe(true)
      expect(Number.isInteger(x.penal_due)).toBe(true)
    }
    expect(d.totals.penal_due).toBeGreaterThan(0)
    expect(Number.isInteger(d.totals.penal_due)).toBe(true)
  })

  it("the saved transaction carries the rounded interest", () => {
    const d = computeLoanDues(rows, cfg)
    const { allocations, error } = allocateCollection(d, { principal: 0, interest: d.totals.interest_due, penal: 0 })
    expect(error).toBeNull()
    expect(allocations.map((a) => a.interest)).toEqual([102, 92, 16])
    const updates = applyCollection(d, allocations)
    expect(updates.map((u) => u.interest_charged)).toEqual([102, 92, 16]) // stored interest_charged
    expect(updates.map((u) => u.interest_paid)).toEqual([102, 92, 16])
    // a paisa more than the rounded interest is refused
    expect(allocateCollection(d, { principal: 0, interest: 210.01, penal: 0 }).error).toMatch(/exceeds the interest due \(₹210\.00\)/)
  })

  it("the saved transaction carries the rounded penal interest", () => {
    const d = computeLoanDues(rows, cfg)
    const penal = d.totals.penal_due
    const { allocations, error } = allocateCollection(d, { principal: 0, interest: 0, penal })
    expect(error).toBeNull()
    const updates = applyCollection(d, allocations)
    for (const u of updates) {
      expect(Number.isInteger(u.penal_interest_charged)).toBe(true)
      expect(Number.isInteger(u.penal_interest_paid)).toBe(true)
    }
    expect(updates.reduce((n, u) => n + u.penal_interest_paid, 0)).toBe(penal)
    // a paisa more than the rounded penal is refused
    expect(allocateCollection(d, { principal: 0, interest: 0, penal: penal + 0.01 }).error).toMatch(/Penal interest .* exceeds/)
  })

  it("a schedule saved with paise is charged in whole rupees", () => {
    const d = computeLoanDues(rows, { ...cfg, outstandingPrincipal: null })
    expect(rows[1].interest_amount).toBe(66.67)
    expect(d.installments[1]).toMatchObject({ interest_basis: "SCHEDULED", interest_due: 67 })
  })
})

// ---- Repayment schedule generation ------------------------------------------------------
const sumP = (rows: RepaymentScheduleRow[], f: (r: RepaymentScheduleRow) => number) =>
  toRupees(rows.reduce((s, r) => (s + toPaise(f(r))) as Paise, 0 as Paise))
const regular = (rows: RepaymentScheduleRow[]) => rows.filter((r) => r.installment_type === "REGULAR")
const fp = (over: Partial<Parameters<typeof buildRepaymentSchedule>[0]> = {}) =>
  buildRepaymentSchedule({
    principal: 10000,
    annualRate: 12,
    tenureMonths: 3,
    method: "FIXED_PRINCIPAL",
    frequency: "MONTHLY",
    startDate: "2026-01-15",
    wholeRupees: true,
    ...over,
  })

describe("repayment schedule in whole rupees", () => {
  it("₹10,000 in 3: ₹3,333 + ₹3,333 + ₹3,334, interest ₹100 / ₹67 / ₹33", () => {
    const rows = fp()
    expect(rows.map((r) => [r.principal, r.interest, r.total, r.balance])).toEqual([
      [3333, 100, 3433, 6667],
      [3333, 67, 3400, 3334], // 66.67 → 67
      [3334, 33, 3367, 0], // 33.34 → 33
    ])
  })

  it.each([
    [100000, 12, 36, "MONTHLY"],
    [250000, 11.5, 60, "QUARTERLY"],
    [99999, 9.25, 24, "HALF_YEARLY"],
    [1000001, 14, 84, "YEARLY"],
    [100000.5, 12, 12, "MONTHLY"], // a principal with paise: only the last instalment carries them
    [10, 12, 6, "MONTHLY"], // tiny principal: never a zero or negative last instalment
    [7, 12, 6, "MONTHLY"],
  ])("₹%s @ %s%% for %s months, %s: principal instalments add up to the loan exactly", (principal, rate, tenure, frequency) => {
    const rows = fp({ principal, annualRate: rate, tenureMonths: tenure, frequency })
    const reg = regular(rows)
    expect(sumP(reg, (r) => r.principal)).toBe(principal)
    expect(reg.at(-1)!.balance).toBe(0)
    reg.slice(0, -1).forEach((r) => expect(Number.isInteger(r.principal)).toBe(true))
    rows.forEach((r) => expect(Number.isInteger(r.interest)).toBe(true))
    expect(reg.every((r) => r.principal > 0)).toBe(true)
    // the equal instalments are the share rounded to the nearest rupee (or down for tiny loans)
    const share = principal / reg.length
    expect(Math.abs(reg[0].principal - share)).toBeLessThan(1)
  })

  it("moratorium interest instalments and On Maturity interest are whole rupees", () => {
    const mor = fp({ principal: 12345, tenureMonths: 12, moratoriumMonths: 3, moratoriumInterestPayable: true })
    const gestation = mor.filter((r) => r.installment_type === "MORATORIUM_INTEREST")
    expect(gestation.map((r) => r.interest)).toEqual([123, 123, 123]) // 123.45 → 123
    expect(sumP(regular(mor), (r) => r.principal)).toBe(12345)

    // ₹1,000 × 16.15% × 3/12 = 40.375 → ₹40
    const [m] = buildRepaymentSchedule({ principal: 1000, annualRate: 16.15, tenureMonths: 3, method: "ON_MATURITY", frequency: null, startDate: "2026-01-15", wholeRupees: true })
    expect(m).toMatchObject({ principal: 1000, interest: 40, total: 1040 })
  })

  it("without wholeRupees (Borrowings) the schedule is unchanged, to the paisa", () => {
    const rows = buildRepaymentSchedule({ principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY", startDate: "2026-01-15" })
    expect(rows.map((r) => [r.principal, r.interest])).toEqual([
      [3333.33, 100],
      [3333.33, 66.67],
      [3333.34, 33.33],
    ])
  })
})

describe("Generate Repayment Schedule on a loan saved before rounding", () => {
  const params = { principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL" as const, frequency: "MONTHLY", startDate: "2026-01-15" }
  const savedRow = (g: RepaymentScheduleRow, extra: Partial<SavedScheduleRow> = {}): SavedScheduleRow => ({
    id: `row-${g.installment_no}`,
    installment_no: g.installment_no,
    due_date: g.due_date,
    principal_amount: g.principal.toFixed(2),
    interest_amount: g.interest.toFixed(2),
    total_installment: g.total.toFixed(2),
    balance_principal: g.balance.toFixed(2),
    installment_type: g.installment_type,
    payment_status: "PENDING",
    ...extra,
  })
  const legacy = buildRepaymentSchedule(params)

  it("no collections yet: the saved schedule is updated to whole rupees", () => {
    const plan = planScheduleUpdate(legacy.map((g) => savedRow(g)), buildRepaymentSchedule({ ...params, wholeRupees: true }))
    expect(plan.status).toBe("UPDATE")
    expect(plan.updates.map((u) => u.row.principal)).toEqual([3333, 3333, 3334])
  })

  it("collected instalments: rounding would alter them, so the paisa calculation they were built with is kept", () => {
    const saved = legacy.map((g, i) => savedRow(g, i === 0 ? { payment_status: "PAID", principal_paid: "3333.33", interest_paid: "100.00" } : {}))
    // what the route does: whole rupees first…
    expect(planScheduleUpdate(saved, buildRepaymentSchedule({ ...params, wholeRupees: true })).status).toBe("CONFLICT")
    // …then the schedule's own calculation, which leaves it as it is
    expect(planScheduleUpdate(saved, buildRepaymentSchedule(params)).status).toBe("UNCHANGED")
  })
})

describe("Loan Collection penal interest: nearest rupee, a half rupee up", () => {
  it.each([
    ["125.25", 125],
    ["125.49", 125],
    ["125.50", 126],
    ["125.60", 126],
  ])("₹%s → ₹%d", (amount, rupees) => {
    expect(toRupees(penalChargedToRupee(rs(amount), 0 as Paise, 0, 0))).toBe(rupees)
  })

  it("rounds charged earlier + new penal once, whatever the scheme's Interest Rounding", () => {
    // ₹100 charged + 10,000 × 2% × 30/365 (16.438) = 116.44 → ₹116
    expect(toRupees(penalChargedToRupee(rs("100"), rs("10000"), 2, 30))).toBe(116)
    // 36,500 × 1% × 1/365 = 1.00; ₹124.50 charged + 1.00 = 125.50 → ₹126
    expect(toRupees(penalChargedToRupee(rs("124.50"), rs("36500"), 1, 1))).toBe(126)
    const rows: DuesScheduleRow[] = [
      { installment_no: 1, due_date: "2026-01-31", principal_amount: 10000, interest_amount: 0, payment_status: "PENDING" },
    ]
    for (const rounding of ["NEAREST", "FLOOR", "CEIL"]) {
      const d = computeLoanDues(rows, {
        asOf: "2026-03-02", disbursementDate: "2026-01-01", annualRate: 0, penalRate: 2, penaltyGraceDays: 0,
        periodMonths: 1, interestMethod: "REDUCING_BALANCE", rounding,
      })
      expect(d.installments[0].penal_due).toBe(16) // 10,000 × 2% × 30/365 = 16.44
    }
  })
})
