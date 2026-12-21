import { describe, expect, it } from "vitest"
import { buildInterestChart, type InterestChart, type InterestChartParams } from "./fd-interest-chart"
import { computeTermMaturity, type CompoundingFrequency, type InterestRounding } from "./fd-interest-policy"

const policy = (compounding_frequency: CompoundingFrequency, interest_rounding: InterestRounding = "ROUND_DOWN") => ({
  compounding_frequency,
  interest_rounding,
})

const base: InterestChartParams = {
  principal: 100000,
  annualRate: 7.5,
  openDate: "2026-04-01",
  months: 12,
  days: 0,
  payoutFrequency: "ON_MATURITY",
  policy: policy("QUARTERLY"),
}

const chart = (p: Partial<InterestChartParams>): InterestChart => {
  const c = buildInterestChart({ ...base, ...p })
  if (!c) throw new Error("expected a chart")
  return c
}

/** Chart internals that must hold for every chart */
function expectConsistent(c: InterestChart) {
  let cum = 0
  let prevTo = c.openDate
  for (const r of c.rows) {
    cum = Math.round((cum + r.interest) * 100) / 100
    expect(r.cumulativeInterest).toBe(cum)
    expect(r.fromDate).toBe(prevTo)
    expect(r.days).toBeGreaterThan(0)
    expect(r.interest).toBeGreaterThanOrEqual(0)
    prevTo = r.toDate
  }
  expect(prevTo).toBe(c.maturityDate)
  expect(c.rows.reduce((s, r) => s + r.days, 0)).toBe(c.totalDays)
  expect(c.rows[c.rows.length - 1].cumulativeInterest).toBe(c.totalInterest)
}

/** What open-account stores for a policy deposit */
const stored = (p: InterestChartParams) =>
  computeTermMaturity({
    principal: p.principal,
    annualRate: p.annualRate,
    openDate: p.openDate,
    months: p.months,
    days: p.days,
    compounding: p.policy!.compounding_frequency,
    interestRounding: p.policy!.interest_rounding,
    cumulative: p.payoutFrequency === "ON_MATURITY",
  })

describe("buildInterestChart — missing input", () => {
  it.each([
    [{ principal: 0 }],
    [{ annualRate: 0 }],
    [{ months: 0, days: 0 }],
    [{ openDate: "" }],
  ])("%o → null", (p) => {
    expect(buildInterestChart({ ...base, ...p })).toBeNull()
  })
})

describe("buildInterestChart — compounded, paid at maturity", () => {
  it("₹1,00,000 @ 7.5% quarterly for 12 months: 4 quarters ending on the stored ₹7,713", () => {
    const c = chart({})
    expect(c.kind).toBe("COMPOUNDED")
    expect(stored(base).interest).toBe(7713)
    expect(c.totalInterest).toBe(7713)
    expect(c.rows.map((r) => r.interest)).toEqual([1875, 1910.16, 1945.97, 1981.87])
    expect(c.rows.map((r) => r.openingAmount)).toEqual([100000, 101875, 103785.16, 105731.13])
    expect(c.rows.map((r) => r.cumulativeInterest)).toEqual([1875, 3785.16, 5731.13, 7713])
    expect(c.rows.every((r) => r.rate === 7.5 && !r.paidBeforeMaturity)).toBe(true)
    expect(c.interestPaidBeforeMaturity).toBe(0)
    expect(c.maturityAmountPayable).toBe(stored(base).maturityAmount)
    expectConsistent(c)
  })

  it("Round Up applies once, to the total, on the last row", () => {
    const p = { ...base, policy: policy("QUARTERLY", "ROUND_UP") }
    const c = chart(p)
    expect(c.totalInterest).toBe(7714)
    expect(c.totalInterest).toBe(stored(p).interest)
    expect(c.rows[3].interest).toBe(1982.87)
    expectConsistent(c)
  })

  it("fractional last period (400 days, quarterly): last row is the part period", () => {
    const p = { ...base, months: 0, days: 400 }
    const c = chart(p)
    expect(c.totalDays).toBe(400)
    expect(c.rows).toHaveLength(5)
    expect(c.rows[4].days).toBeLessThan(c.rows[0].days)
    expect(c.totalInterest).toBe(stored(p).interest)
    expectConsistent(c)
  })

  it.each([
    ["MONTHLY", 12],
    ["HALF_YEARLY", 2],
    ["YEARLY", 1],
  ] as const)("%s compounding over 12 months → %i rows, total = stored", (freq, n) => {
    const p = { ...base, policy: policy(freq) }
    const c = chart(p)
    expect(c.rows).toHaveLength(n)
    expect(c.totalInterest).toBe(stored(p).interest)
    expect(c.maturityAmountPayable).toBe(stored(p).maturityAmount)
    expectConsistent(c)
  })

  it("leap-year term (2027-04-01 → 2028-04-01 = 366 days)", () => {
    const p = { ...base, openDate: "2027-04-01" }
    const c = chart(p)
    expect(c.totalDays).toBe(366)
    expect(c.rows).toHaveLength(5) // 4 × 91.25 days + a 1-day part period
    expect(c.totalInterest).toBe(stored(p).interest)
    expectConsistent(c)
  })
})

describe("buildInterestChart — simple interest at maturity", () => {
  it("policy without compounding: one row = stored interest", () => {
    const p = { ...base, policy: policy("NONE") }
    const c = chart(p)
    expect(c.kind).toBe("AT_MATURITY")
    expect(c.rows).toHaveLength(1)
    expect(c.totalInterest).toBe(7500)
    expect(c.maturityAmountPayable).toBe(stored(p).maturityAmount)
    expectConsistent(c)
  })

  it("no policy: nearest rupee, as open-account (round(principal + interest))", () => {
    // ₹10,001 @ 7.25% for 100 days = ₹198.65… → maturity ₹10,200 → interest ₹199
    const c = chart({ principal: 10001, annualRate: 7.25, months: 0, days: 100, policy: null })
    expect(c.totalInterest).toBe(Math.round(10001 + (10001 * 7.25 * 100) / 36500) - 10001)
    expect(c.totalInterest).toBe(199)
    expect(c.maturityAmountPayable).toBe(10200)
    expectConsistent(c)
  })
})

describe("buildInterestChart — periodic payout", () => {
  it("quarterly ₹1,00,000 @ 7.5% Round Down: last quarter absorbs the rounding (₹1,851 not ₹1,849)", () => {
    const p = { ...base, payoutFrequency: "QUARTERLY" }
    const c = chart(p)
    expect(c.kind).toBe("PERIODIC")
    expect(stored(p).interest).toBe(7500) // simple interest over the term: what is stored
    expect(c.rows.map((r) => r.days)).toEqual([91, 92, 92, 90])
    expect(c.rows.map((r) => r.toDate)).toEqual(["2026-07-01", "2026-10-01", "2027-01-01", "2027-04-01"])
    expect(c.rows.map((r) => r.interest)).toEqual([1869, 1890, 1890, 1851])
    expect(c.rows.every((r) => r.openingAmount === 100000)).toBe(true)
    expect(c.rows.map((r) => r.paidBeforeMaturity)).toEqual([true, true, true, false])
    expect(c.totalInterest).toBe(7500)
    // principal + full interest − interest paid before maturity
    expect(c.interestPaidBeforeMaturity).toBe(5649)
    expect(c.maturityAmountPayable).toBe(100000 + 7500 - 5649)
    expectConsistent(c)
  })

  it("compounding policy is ignored for periodic payout (as open-account: simple interest)", () => {
    const c = chart({ payoutFrequency: "MONTHLY", policy: policy("MONTHLY") })
    expect(c.compounding).toBe("NONE")
    expect(c.rows).toHaveLength(12)
    expect(c.totalInterest).toBe(7500)
    expectConsistent(c)
  })

  it("month-end opening (31-01): payout dates roll as the maturity date does", () => {
    const p = { ...base, openDate: "2026-01-31", months: 3, payoutFrequency: "MONTHLY" }
    const c = chart(p)
    expect(c.maturityDate).toBe(stored(p).maturityDate)
    expect(c.rows.map((r) => r.toDate)).toEqual(["2026-03-03", "2026-03-31", "2026-05-01"])
    expect(c.totalInterest).toBe(stored(p).interest)
    expectConsistent(c)
  })

  it("FY boundary: opening 31-03, half-yearly over 12 months", () => {
    const p = { ...base, openDate: "2026-03-31", payoutFrequency: "HALF_YEARLY" }
    const c = chart(p)
    expect(c.rows.map((r) => r.toDate)).toEqual(["2026-10-01", "2027-03-31"])
    expect(c.totalInterest).toBe(stored(p).interest)
    expectConsistent(c)
  })

  it("term not a whole number of payout periods: short last period", () => {
    const p = { ...base, months: 7, days: 10, payoutFrequency: "QUARTERLY" }
    const c = chart(p)
    expect(c.rows).toHaveLength(3)
    expect(c.rows[2].days).toBeLessThan(c.rows[0].days)
    expect(c.totalInterest).toBe(stored(p).interest)
    expectConsistent(c)
  })

  it("Round Up per payout, total still the stored interest", () => {
    const p = { ...base, payoutFrequency: "QUARTERLY", policy: policy("NONE", "ROUND_UP") }
    const c = chart(p)
    expect(c.rows.map((r) => r.interest)).toEqual([1870, 1891, 1891, 1848])
    expect(c.totalInterest).toBe(stored(p).interest)
    expectConsistent(c)
  })

  it("no policy: each payout to the nearest rupee, total = open-account's", () => {
    const c = chart({ payoutFrequency: "QUARTERLY", policy: null })
    expect(c.rows.map((r) => r.interest)).toEqual([1870, 1890, 1890, 1850])
    expect(c.totalInterest).toBe(7500)
    expectConsistent(c)
  })
})
