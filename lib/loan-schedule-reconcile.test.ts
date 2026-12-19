import { describe, expect, it } from "vitest"
import {
  buildRepaymentSchedule,
  defaultRepaymentStartDate,
  getRepaymentStartDateError,
  type RepaymentScheduleRow,
} from "./loan-repayment-schedule"
import { hasCollectionActivity, planScheduleUpdate, type SavedScheduleRow } from "./loan-schedule-reconcile"

const fp = {
  principal: 12000,
  annualRate: 12,
  tenureMonths: 3,
  method: "FIXED_PRINCIPAL" as const,
  frequency: "MONTHLY",
  startDate: "2026-01-31",
}

// Saved copy of a generated row, as SELECT * returns it
const saved = (g: RepaymentScheduleRow, extra: Partial<SavedScheduleRow> = {}): SavedScheduleRow => ({
  id: `row-${g.installment_no}`,
  installment_no: g.installment_no,
  due_date: g.due_date,
  principal_amount: g.principal.toFixed(2),
  interest_amount: g.interest.toFixed(2),
  total_installment: g.total.toFixed(2),
  balance_principal: g.balance.toFixed(2),
  payment_status: "PENDING",
  installment_type: g.installment_type,
  principal_paid: "0.00",
  interest_paid: "0.00",
  interest_charged: "0.00",
  interest_calculated_upto: null,
  penal_interest_charged: "0.00",
  penal_interest_paid: "0.00",
  penal_calculated_upto: null,
  last_payment_date: null,
  ...extra,
})

describe("Repayment Start Date", () => {
  it("leaves the schedule unchanged when it is the natural first due date", () => {
    const natural = buildRepaymentSchedule(fp)
    expect(defaultRepaymentStartDate(fp)).toBe("2026-02-28")
    expect(buildRepaymentSchedule({ ...fp, firstInstallmentDate: "2026-02-28" })).toEqual(natural)
    // anchored on the start date: 31 Jan → 28 Feb, 31 Mar, 30 Apr
    expect(natural.map((r) => r.due_date)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"])
  })

  it("counts every due date from the chosen first date", () => {
    const rows = buildRepaymentSchedule({ ...fp, firstInstallmentDate: "2026-02-15" })
    expect(rows.map((r) => r.due_date)).toEqual(["2026-02-15", "2026-03-15", "2026-04-15"])
    // amounts are unchanged
    expect(rows.map((r) => r.total)).toEqual(buildRepaymentSchedule(fp).map((r) => r.total))
  })

  it("moves the single On Maturity instalment", () => {
    const [row] = buildRepaymentSchedule({ ...fp, method: "ON_MATURITY", firstInstallmentDate: "2026-04-10" })
    expect(row.due_date).toBe("2026-04-10")
  })

  it("follows the Loan Sanction rule: after gestation end, nothing after maturity", () => {
    const p = { ...fp, startDate: "2026-01-10", tenureMonths: 6, moratoriumMonths: 2 }
    expect(getRepaymentStartDateError("2026-03-10", p)).toMatch(/after 2026-03-10/)
    expect(getRepaymentStartDateError("2026-03-11", p)).toBe("")
    expect(getRepaymentStartDateError("2026-04-10", p)).toBe("")
    expect(getRepaymentStartDateError("2026-04-11", p)).toMatch(/maturity date \(2026-07-10\)/)
    expect(getRepaymentStartDateError("", p)).toMatch(/enter/)
    // On Maturity may fall on any date up to maturity
    expect(getRepaymentStartDateError("2026-07-10", { ...p, method: "ON_MATURITY" })).toBe("")
  })

  it("shifts moratorium-interest instalments with the first date", () => {
    const rows = buildRepaymentSchedule({
      ...fp,
      startDate: "2026-01-10",
      tenureMonths: 4,
      moratoriumMonths: 2,
      moratoriumInterestPayable: true,
      firstInstallmentDate: "2026-04-05",
    })
    expect(rows.map((r) => [r.installment_type, r.due_date])).toEqual([
      ["MORATORIUM_INTEREST", "2026-02-05"],
      ["MORATORIUM_INTEREST", "2026-03-05"],
      ["REGULAR", "2026-04-05"],
      ["REGULAR", "2026-05-05"],
    ])
  })
})

describe("planScheduleUpdate", () => {
  const gen = buildRepaymentSchedule(fp)

  it("creates the schedule when nothing is saved", () => {
    const plan = planScheduleUpdate([], gen)
    expect(plan.status).toBe("CREATE")
    expect(plan.inserts).toHaveLength(3)
  })

  it("is idempotent: an identical schedule needs no changes", () => {
    const plan = planScheduleUpdate(gen.map((g) => saved(g)), gen)
    expect(plan).toMatchObject({ status: "UNCHANGED", inserts: [], updates: [], deletes: [], unchanged: 3 })
  })

  it("treats DB numerics and Date objects as equal to the generated values", () => {
    const rows = gen.map((g) => {
      const [y, m, d] = g.due_date.split("-").map(Number)
      return saved(g, { due_date: new Date(y, m - 1, d), principal_amount: String(g.principal) })
    })
    expect(planScheduleUpdate(rows, gen).status).toBe("UNCHANGED")
  })

  it("updates instalments without collections in place", () => {
    const moved = buildRepaymentSchedule({ ...fp, firstInstallmentDate: "2026-02-15" })
    const plan = planScheduleUpdate(gen.map((g) => saved(g)), moved)
    expect(plan.status).toBe("UPDATE")
    expect(plan.updates.map((u) => [u.id, u.row.due_date, u.resetStatus])).toEqual([
      ["row-1", "2026-02-15", true],
      ["row-2", "2026-03-15", true],
      ["row-3", "2026-04-15", true],
    ])
    expect(plan.inserts).toEqual([])
    expect(plan.deletes).toEqual([])
  })

  it("inserts missing instalments and deletes surplus unlocked ones", () => {
    const longer = buildRepaymentSchedule({ ...fp, tenureMonths: 4 })
    const plan = planScheduleUpdate(gen.map((g) => saved(g)), longer)
    expect(plan.inserts.map((r) => r.installment_no)).toEqual([4])
    expect(plan.updates.length).toBe(3) // amounts change with the tenure

    const shorter = planScheduleUpdate(longer.map((g) => saved(g)), gen)
    expect(shorter.deletes).toEqual(["row-4"])
  })

  it("keeps paid instalments that the new schedule leaves unchanged", () => {
    const rows = gen.map((g, i) => saved(g, i === 0 ? { payment_status: "PAID", principal_paid: "4000.00" } : {}))
    const plan = planScheduleUpdate(rows, gen)
    expect(plan.status).toBe("UNCHANGED")
    expect(plan.preserved).toEqual([1])
  })

  it("refuses to change an instalment with collections", () => {
    const rows = gen.map((g, i) => saved(g, i === 0 ? { interest_paid: "50.00", last_payment_date: "2026-02-10" } : {}))
    const moved = buildRepaymentSchedule({ ...fp, firstInstallmentDate: "2026-02-15" })
    const plan = planScheduleUpdate(rows, moved)
    expect(plan.status).toBe("CONFLICT")
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.conflicts[0].installment_no).toBe(1)
    expect(plan.conflicts[0].reason).toMatch(/due date 2026-02-28 → 2026-02-15/)
  })

  it("refuses to drop a collected instalment", () => {
    const longer = buildRepaymentSchedule({ ...fp, tenureMonths: 4 })
    const rows = longer.map((g, i) => saved(g, i === 3 ? { interest_charged: "10.00", interest_calculated_upto: "2026-05-01" } : {}))
    const plan = planScheduleUpdate(rows, gen)
    expect(plan.status).toBe("CONFLICT")
    expect(plan.conflicts[0]).toMatchObject({ installment_no: 4 })
  })

  it("removes unlocked duplicate rows, keeping the collected copy", () => {
    const rows = [...gen.map((g) => saved(g)), saved(gen[1], { id: "dup-2", payment_status: "PAID" })]
    const plan = planScheduleUpdate(rows, gen)
    expect(plan.status).toBe("UPDATE")
    expect(plan.deletes).toEqual(["row-2"])
    expect(plan.preserved).toEqual([2])
  })

  it("detects collection activity from any tracking column", () => {
    const base = saved(gen[0])
    expect(hasCollectionActivity(base)).toBe(false)
    expect(hasCollectionActivity({ ...base, payment_status: "paid" })).toBe(true)
    expect(hasCollectionActivity({ ...base, penal_interest_charged: "0.01" })).toBe(true)
    expect(hasCollectionActivity({ ...base, penal_calculated_upto: "2026-03-01" })).toBe(true)
  })
})
