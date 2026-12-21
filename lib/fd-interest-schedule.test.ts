import { describe, expect, it } from "vitest"
import { buildInterestChart, payoutFrequencyOptions, type InterestChartParams } from "./fd-interest-chart"
import {
  applyEarlierPayments,
  closureBlockReason,
  isPayable,
  scheduleRowsFromChart,
  selectPeriodsForPayment,
  type ScheduleRow,
} from "./fd-interest-schedule"

const quarterly: InterestChartParams = {
  principal: 100000,
  annualRate: 7.5,
  openDate: "2026-04-01",
  months: 12,
  days: 0,
  payoutFrequency: "QUARTERLY",
  policy: { compounding_frequency: "QUARTERLY", interest_rounding: "ROUND_DOWN" },
}

const chartOf = (p: Partial<InterestChartParams> = {}) => {
  const c = buildInterestChart({ ...quarterly, ...p })
  if (!c) throw new Error("expected a chart")
  return c
}

/** Stored rows as read back from the database (NUMERIC as strings) */
const stored = (p: Partial<InterestChartParams> = {}, patch: Partial<ScheduleRow>[] = []): ScheduleRow[] =>
  scheduleRowsFromChart(chartOf(p)).map((r, i) => ({
    period_no: r.period_no,
    interest_start_date: r.interest_start_date,
    interest_end_date: r.interest_end_date,
    interest_due_date: r.interest_due_date,
    principal_amount: r.principal_amount.toFixed(2),
    interest_rate: String(r.interest_rate),
    interest_amount: r.interest_amount.toFixed(2),
    cumulative_interest: r.cumulative_interest.toFixed(2),
    paid_amount: "0.00",
    payment_status: "PENDING",
    paid_date: null,
    payment_batch_id: null,
    payment_voucher_no: null,
    ...(patch[i] ?? {}),
  }))

describe("scheduleRowsFromChart", () => {
  it("periodic payout: one row per period, due at the end of each period, same figures as the screen chart", () => {
    const chart = chartOf()
    const rows = scheduleRowsFromChart(chart)
    expect(rows.map((r) => r.interest_due_date)).toEqual(["2026-07-01", "2026-10-01", "2027-01-01", "2027-04-01"])
    expect(rows.map((r) => r.interest_amount)).toEqual(chart.rows.map((r) => r.interest))
    expect(rows.map((r) => r.interest_amount)).toEqual([1869, 1890, 1890, 1851])
    expect(rows.every((r) => r.principal_amount === 100000 && r.interest_rate === 7.5)).toBe(true)
    expect(rows[3].cumulative_interest).toBe(7500)
  })

  it("compounded, paid at maturity: every period is due on the maturity date", () => {
    const rows = scheduleRowsFromChart(chartOf({ payoutFrequency: "ON_MATURITY" }))
    expect(rows).toHaveLength(4)
    expect(rows.every((r) => r.interest_due_date === "2027-04-01")).toBe(true)
    expect(rows.map((r) => r.principal_amount)).toEqual([100000, 101875, 103785.16, 105731.13])
    expect(rows[3].cumulative_interest).toBe(7713)
  })
})

describe("buildInterestChart — stored total", () => {
  it("totalInterest fixes the total; the last period absorbs the difference", () => {
    const c = chartOf({ policy: null, totalInterest: 7501 })
    expect(c.totalInterest).toBe(7501)
    expect(c.rows[3].interest).toBe(1851)
    expect(c.rows[3].cumulativeInterest).toBe(7501)
  })

  it("negative totalInterest → null", () => {
    expect(buildInterestChart({ ...quarterly, totalInterest: -1 })).toBeNull()
  })

  it("Round Up on a tiny monthly deposit: no period goes negative, total unchanged", () => {
    // ₹1,000 @ 7.5% monthly for 12 months: each month rounds ₹6.x up to ₹7 (11 × ₹7 = ₹77 > ₹75)
    const c = chartOf({ principal: 1000, payoutFrequency: "MONTHLY", policy: { compounding_frequency: "NONE", interest_rounding: "ROUND_UP" } })
    expect(c.totalInterest).toBe(75)
    expect(c.rows.every((r) => r.interest >= 0)).toBe(true)
    expect(c.rows.reduce((s, r) => s + r.interest, 0)).toBe(75)
    expect(c.rows[c.rows.length - 1].cumulativeInterest).toBe(75)
  })
})

describe("payoutFrequencyOptions", () => {
  it.each([
    ["DAYS", 12, ["ON_MATURITY"]],
    ["MONTHS", 12, ["HALF_YEARLY", "QUARTERLY", "MONTHLY", "ON_MATURITY"]],
    ["MONTHS", 7, ["MONTHLY", "ON_MATURITY"]],
    ["MONTHS", 0, ["MONTHLY", "ON_MATURITY"]],
  ] as const)("%s, %i months → %o", (unit, months, values) => {
    expect(payoutFrequencyOptions(unit, months).map((o) => o.value)).toEqual(values)
  })
})

describe("isPayable / selectPeriodsForPayment", () => {
  it("only periods due on or before the business date are payable", () => {
    const rows = stored()
    expect(rows.map((r) => isPayable(r, "2026-10-01"))).toEqual([true, true, false, false])
    expect(rows.map((r) => isPayable(r, "2026-09-30"))).toEqual([true, false, false, false])
  })

  it("amount is fixed to the selected periods' chart amounts", () => {
    const r = selectPeriodsForPayment(stored(), [2, 1], "2026-10-01")
    expect("error" in r).toBe(false)
    if ("error" in r) return
    expect(r.rows.map((x) => x.period_no)).toEqual([1, 2])
    expect(r.amount).toBe(375900) // ₹1,869 + ₹1,890, in paise
  })

  it.each([
    [[], "Select at least one"],
    [[1, 1], "more than once"],
    [[9], "does not exist"],
    [[3], "not due until 01-01-2027"],
  ])("%o → %s", (periods, msg) => {
    const r = selectPeriodsForPayment(stored(), periods as number[], "2026-10-01")
    expect("error" in r && r.error).toContain(msg)
  })

  it("paid, cancelled and reserved periods cannot be paid again", () => {
    const rows = stored({}, [
      { payment_status: "PAID", paid_date: "2026-07-01", paid_amount: "1869.00" },
      { payment_batch_id: 41, payment_voucher_no: 7 },
      { payment_status: "CANCELLED" },
    ])
    const at = "2027-01-02"
    expect(selectPeriodsForPayment(rows, [1], at)).toEqual({ error: "Interest period 1 is already paid." })
    expect("error" in selectPeriodsForPayment(rows, [2], at) && selectPeriodsForPayment(rows, [2], at)).toBeTruthy()
    expect(selectPeriodsForPayment(rows, [3], at)).toEqual({ error: "Interest period 3 is cancelled." })
    expect(rows.map((r) => isPayable(r, at))).toEqual([false, false, false, false])
  })

  it("a period part-paid before the chart existed pays only the rest", () => {
    const rows = stored({}, [{ paid_amount: "1000.00" }])
    const r = selectPeriodsForPayment(rows, [1], "2026-07-01")
    expect("error" in r ? r.error : r.amount).toBe(86900)
  })

  it("compounded deposit: nothing is payable before maturity, everything on it", () => {
    const rows = stored({ payoutFrequency: "ON_MATURITY" })
    expect(rows.some((r) => isPayable(r, "2027-03-31"))).toBe(false)
    const r = selectPeriodsForPayment(rows, [1, 2, 3, 4], "2027-04-01")
    expect("error" in r ? r.error : r.amount).toBe(771300)
  })
})

describe("closureBlockReason", () => {
  it("premature closure with nothing due: allowed (future periods are cancelled on verification)", () => {
    expect(closureBlockReason(stored({}, [{ payment_status: "PAID", paid_date: "2026-07-01" }]), "2026-08-15")).toBeNull()
  })

  it("due, unpaid interest blocks the closure", () => {
    expect(closureBlockReason(stored(), "2026-08-15")).toContain("₹1,869.00 for 1 period(s) is due")
  })

  it("maturity: all interest must be paid first", () => {
    expect(closureBlockReason(stored({ payoutFrequency: "ON_MATURITY" }), "2027-04-01")).toContain("₹7,713.00 for 4 period(s)")
  })

  it("a payment awaiting verification blocks the closure", () => {
    expect(closureBlockReason(stored({}, [{ payment_batch_id: 12 }]), "2026-08-15")).toContain("awaiting verification")
  })

  it("everything paid: allowed", () => {
    const paid = { payment_status: "PAID" as const, paid_date: "2027-04-01" }
    expect(closureBlockReason(stored({}, [paid, paid, paid, paid]), "2027-04-01")).toBeNull()
  })
})

describe("applyEarlierPayments (chart generated for an existing deposit)", () => {
  const rows = scheduleRowsFromChart(chartOf())

  it("no earlier payments: all PENDING", () => {
    const r = applyEarlierPayments(rows, [])
    expect("error" in r ? r.error : r.rows.map((x) => x.payment_status)).toEqual(["PENDING", "PENDING", "PENDING", "PENDING"])
  })

  it("payments fill periods oldest first; full periods PAID on the completing payout's date", () => {
    const r = applyEarlierPayments(rows, [
      { date: "2026-10-05", amount: "2890.00" },
      { date: "2026-07-02", amount: "1869.00" },
    ])
    if ("error" in r) throw new Error(r.error)
    expect(r.rows.map((x) => [x.payment_status, x.paid_date, x.paid_amount])).toEqual([
      ["PAID", "2026-07-02", 1869],
      ["PAID", "2026-10-05", 1890],
      ["PENDING", null, 1000],
      ["PENDING", null, 0],
    ])
  })

  it("more paid than the chart holds → error", () => {
    const r = applyEarlierPayments(rows, [{ date: "2027-04-01", amount: "7500.01" }])
    expect("error" in r && r.error).toContain("₹0.01 more than its interest schedule")
  })
})
