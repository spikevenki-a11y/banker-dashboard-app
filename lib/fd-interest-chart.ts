// Interest Calculation Chart for a term deposit being opened (Create Deposit → View Interest Chart).
//
// Breaks the interest the system calculates for a deposit into periods. It adds no formula
// of its own: the term, maturity date and total interest come from the same functions the
// open-account route uses (termPeriod / computeTermMaturity in lib/fd-interest-policy, and
// the route's simple-interest rule for schemes without an interest policy), and every
// period row is derived so that the cumulative interest ends exactly on that total.
//
//   • Compounded (policy deposit, interest paid at maturity): one row per compounding
//     period of the policy, using the same growth factor as computeTermMaturity
//     (rate / periods-per-year, a fractional last period). Rows are shown to the paisa;
//     the policy's Interest Rounding Method is applied once, to the total, on the last row.
//   • Periodic payout (Monthly / Quarterly / Half Yearly): simple interest on the principal
//     for each payout period's calendar days, rounded per period like a payout. The last
//     period takes the remainder, so the total equals the interest stored with the deposit.
//   • Simple interest paid at maturity: one row.
//
// Maturity amount payable = principal + total interest − interest paid out before maturity.
// Pure (no DB, no Next APIs): used by the Create Deposit page and unit-tested.

import { add, addSimpleInterest, applyRate, compoundInterest, sub, sum, toPaise, toRupees, type Paise, type Rounding } from "@/lib/money"
import {
  COMPOUNDING_FREQUENCIES,
  computeTermMaturity,
  interestRoundingOf,
  termPeriod,
  type CompoundingFrequency,
  type InterestRounding,
} from "@/lib/fd-interest-policy"

/** Months per payout period; anything else (ON_MATURITY) pays once, at maturity. */
export const PAYOUT_STEP_MONTHS: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 }

/**
 * Payout Frequency choices for a term deposit: a scheme whose period is in days pays on
 * maturity only; a term in whole quarters can pay half-yearly, quarterly or monthly;
 * any other term monthly. Shared by Create Deposit and chart generation for older deposits.
 */
export function payoutFrequencyOptions(periodUnit: string | null | undefined, months: number): { value: string; label: string }[] {
  if (periodUnit === "DAYS") return [{ value: "ON_MATURITY", label: "On Maturity" }]
  if (months > 0 && months % 3 === 0) {
    return [
      { value: "HALF_YEARLY", label: "Half Yearly" },
      { value: "QUARTERLY", label: "Quarterly" },
      { value: "MONTHLY", label: "Monthly" },
      { value: "ON_MATURITY", label: "On Maturity" },
    ]
  }
  return [
    { value: "MONTHLY", label: "Monthly" },
    { value: "ON_MATURITY", label: "On Maturity" },
  ]
}

export type InterestChartKind = "COMPOUNDED" | "PERIODIC" | "AT_MATURITY"

export type InterestChartRow = {
  period: number
  fromDate: string
  toDate: string
  days: number
  /** Amount interest is worked on for this period (principal, or principal + interest so far when compounded) */
  openingAmount: number
  /** % p.a. */
  rate: number
  interest: number
  cumulativeInterest: number
  /** Paid out to the member on toDate, before maturity (periodic payout, all but the last period) */
  paidBeforeMaturity: boolean
}

export type InterestChart = {
  kind: InterestChartKind
  principal: number
  rate: number
  openDate: string
  maturityDate: string
  totalDays: number
  compounding: CompoundingFrequency
  rows: InterestChartRow[]
  totalInterest: number
  interestPaidBeforeMaturity: number
  /** principal + total interest − interest paid before maturity */
  maturityAmountPayable: number
}

export type InterestChartParams = {
  principal: number
  annualRate: number
  /** YYYY-MM-DD */
  openDate: string
  months: number
  days: number
  /** ON_MATURITY, MONTHLY, QUARTERLY, HALF_YEARLY */
  payoutFrequency: string
  /**
   * The interest policy that applies (compounding and Interest Rounding Method), or null
   * for a scheme without a policy (simple interest, nearest rupee — as open-account does).
   */
  policy: { compounding_frequency: CompoundingFrequency; interest_rounding: InterestRounding } | null
  /**
   * Total interest already fixed for the deposit (its stored maturity amount − principal).
   * The server passes it when storing the schedule, so the stored rows always add up to
   * the stored maturity figure; the last period absorbs any difference. Omitted on screen.
   */
  totalInterest?: number
}

/** A YYYY-MM-DD date moved by whole months and days (UTC; month overflow as Date#setMonth). */
function shiftDate(ymd: string, months: number, days = 0): string {
  const [y, m, d] = ymd.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1 + months, d + days)).toISOString().slice(0, 10)
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** Policy Interest Rounding Method as a lib/money mode (as computeTermMaturity does). */
const policyMode = (m: InterestRounding): Rounding => (interestRoundingOf(m) === "ROUND_UP" ? "RUPEE_UP" : "RUPEE_DOWN")

/**
 * A balancing (last) period can only come out negative when earlier periods were rounded
 * up by more than the last period earns (tiny deposits, Round Up). It is moved back into
 * the periods before it, latest first, so no period is negative and the total is unchanged.
 */
function absorbNegative(amounts: Paise[]): Paise[] {
  const out = [...amounts]
  for (let i = out.length - 1; i > 0; i--) {
    if (out[i] < 0) {
      out[i - 1] = add(out[i - 1], out[i])
      out[i] = 0 as Paise
    }
  }
  return out
}

/** The chart, or null when amount, rate or term is missing. */
export function buildInterestChart(params: InterestChartParams): InterestChart | null {
  const { principal, annualRate, openDate, payoutFrequency, policy } = params
  const months = Number(params.months) || 0
  const days = Number(params.days) || 0
  if (!(principal > 0) || !(annualRate > 0) || (months <= 0 && days <= 0) || !/^\d{4}-\d{2}-\d{2}$/.test(openDate)) return null

  const P = toPaise(principal)
  const { maturityDate, totalDays } = termPeriod(openDate, months, days)
  if (!(totalDays > 0)) return null
  const step = PAYOUT_STEP_MONTHS[payoutFrequency]
  const cumulative = !step

  // Total interest: exactly what the system stores with the deposit
  let total: Paise
  let compounding: CompoundingFrequency = "NONE"
  let perYear = 0
  if (policy) {
    const r = computeTermMaturity({
      principal,
      annualRate,
      openDate,
      months,
      days,
      compounding: policy.compounding_frequency,
      interestRounding: policy.interest_rounding,
      cumulative,
    })
    total = toPaise(r.interest)
    if (r.compounded) {
      compounding = policy.compounding_frequency
      perYear = COMPOUNDING_FREQUENCIES.find((c) => c.value === compounding)?.perYear || 0
    }
  } else {
    // open-account without a policy: maturity = round(principal + simple interest) to the rupee
    total = sub(addSimpleInterest(P, annualRate, totalDays, 365, "RUPEE_HALF_UP"), P)
  }
  if (params.totalInterest !== undefined) {
    const fixed = toPaise(params.totalInterest)
    if (fixed < 0) return null
    total = fixed
  }

  const rows: InterestChartRow[] = []
  const pushRow = (fromDate: string, toDate: string, opening: Paise, interest: Paise, cum: Paise, paid: boolean) =>
    rows.push({
      period: rows.length + 1,
      fromDate,
      toDate,
      days: daysBetween(fromDate, toDate),
      openingAmount: toRupees(opening),
      rate: annualRate,
      interest: toRupees(interest),
      cumulativeInterest: toRupees(cum),
      paidBeforeMaturity: paid,
    })

  let kind: InterestChartKind
  if (perYear > 0) {
    // Same growth as computeTermMaturity: (1 + r/m)^n with n = m × days / 365 periods,
    // each 365/m days long; the last period may be a fraction.
    kind = "COMPOUNDED"
    const n = (perYear * totalDays) / 365
    const count = Math.ceil(n - 1e-9)
    const ends: string[] = []
    const amounts: Paise[] = []
    let prevCum = 0 as Paise
    for (let k = 1; k <= count; k++) {
      const last = k === count
      const cum = last ? total : compoundInterest(P, annualRate, perYear, k, "PAISA")
      ends.push(last ? maturityDate : shiftDate(openDate, 0, Math.round((k * 365) / perYear)))
      amounts.push(sub(cum, prevCum))
      prevCum = cum
    }
    let cum = 0 as Paise
    let fromDate = openDate
    absorbNegative(amounts).forEach((interest, i) => {
      // Opening amount: principal + interest compounded so far
      pushRow(fromDate, ends[i], add(P, cum), interest, (cum = add(cum, interest)), false)
      fromDate = ends[i]
    })
  } else if (step) {
    // Periodic payout: calendar payout periods, simple interest on the principal each period
    kind = "PERIODIC"
    const mode: Rounding = policy ? policyMode(policy.interest_rounding) : "RUPEE_HALF_UP"
    const ends: string[] = []
    for (let k = 1; ; k++) {
      const end = shiftDate(openDate, k * step)
      if (end >= maturityDate) break
      ends.push(end)
    }
    ends.push(maturityDate)
    const amounts: Paise[] = []
    let start = openDate
    for (const end of ends.slice(0, -1)) {
      amounts.push(applyRate(P, annualRate, daysBetween(start, end), 365, mode))
      start = end
    }
    // The last payout takes the remainder, so the total is the stored interest
    amounts.push(sub(total, sum(amounts)))
    let cum = 0 as Paise
    let fromDate = openDate
    absorbNegative(amounts).forEach((interest, i) => {
      const last = i === ends.length - 1
      cum = add(cum, interest)
      pushRow(fromDate, ends[i], P, interest, cum, !last)
      fromDate = ends[i]
    })
  } else {
    kind = "AT_MATURITY"
    pushRow(openDate, maturityDate, P, total, total, false)
  }

  const paid = sum(rows.filter((r) => r.paidBeforeMaturity).map((r) => toPaise(r.interest)))
  return {
    kind,
    principal: toRupees(P),
    rate: annualRate,
    openDate,
    maturityDate,
    totalDays,
    compounding,
    rows,
    totalInterest: toRupees(total),
    interestPaidBeforeMaturity: toRupees(paid),
    maturityAmountPayable: toRupees(sub(add(P, total), paid)),
  }
}
