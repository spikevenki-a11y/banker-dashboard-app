// Stored Interest Calculation Chart of a term deposit (table deposit_interest_schedule).
//
// The rows are the Create Deposit chart (lib/fd-interest-chart) as stored with the
// account, one row per period, with a payment status:
//   PENDING   — not yet paid (may be reserved by a payment voucher awaiting verification)
//   PAID      — paid; paid_date is the date of the verified payment voucher
//   CANCELLED — never earned: the deposit was closed before the period's due date, or its
//               application was rejected
//
// Rules (decided for this bank):
//   • A period can be paid once its due date is on or before the business date. Periodic
//     payout: due at the end of each payout period. Interest paid at maturity (compounded
//     or simple): every period is due on the maturity date.
//   • Only whole periods are paid, for the chart amount (no partial or free amounts).
//   • A period reserved by a payment voucher awaiting verification cannot be paid again.
//
// Pure (no DB): used by the routes, the verification hook and the tests.

import { add, sub, sum, toPaise, toRupees, type Paise } from "@/lib/money"
import type { InterestChart } from "@/lib/fd-interest-chart"
import { formatCurrency } from "@/lib/number-format"
import { formatDate } from "@/lib/date-format"

export const SCHEDULE_STATUSES = ["PENDING", "PAID", "CANCELLED"] as const
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number]

/** A row to insert, from a chart. Amounts in rupees (convert with toSql(toPaise(x))). */
export type NewScheduleRow = {
  period_no: number
  interest_start_date: string
  interest_end_date: string
  interest_due_date: string
  principal_amount: number
  interest_rate: number
  interest_amount: number
  cumulative_interest: number
  calculation_kind: InterestChart["kind"]
}

/** A stored row, as read back (pg NUMERIC arrives as a string). */
export type ScheduleRow = {
  period_no: number
  interest_start_date: string
  interest_end_date: string
  interest_due_date: string
  principal_amount: string | number
  interest_rate: string | number
  interest_amount: string | number
  cumulative_interest: string | number
  paid_amount: string | number
  payment_status: ScheduleStatus
  paid_date: string | null
  payment_batch_id: number | string | null
  payment_voucher_no: number | string | null
}

/** Rows to store for a deposit's chart. */
export function scheduleRowsFromChart(chart: InterestChart): NewScheduleRow[] {
  // Paid with the principal at maturity: nothing is payable before the maturity date
  const atMaturity = chart.kind !== "PERIODIC"
  return chart.rows.map((r) => ({
    period_no: r.period,
    interest_start_date: r.fromDate,
    interest_end_date: r.toDate,
    interest_due_date: atMaturity ? chart.maturityDate : r.toDate,
    principal_amount: r.openingAmount,
    interest_rate: r.rate,
    interest_amount: r.interest,
    cumulative_interest: r.cumulativeInterest,
    calculation_kind: chart.kind,
  }))
}

/** What is still to be paid on a row (interest − amount already paid), in paise. */
export const payableOf = (r: ScheduleRow): Paise => sub(toPaise(r.interest_amount), toPaise(r.paid_amount))

const isReserved = (r: ScheduleRow) => r.payment_batch_id !== null && r.payment_batch_id !== undefined && String(r.payment_batch_id) !== ""

/** Due on the business date, unpaid and not reserved by a voucher awaiting verification. */
export const isPayable = (r: ScheduleRow, businessDate: string) =>
  r.payment_status === "PENDING" && !isReserved(r) && r.interest_due_date <= businessDate && payableOf(r) > 0

/**
 * The periods a payment covers, with the fixed amount, or why it can't be made.
 * `periodNos` are the periods the user selected.
 */
export function selectPeriodsForPayment(
  rows: ScheduleRow[],
  periodNos: number[],
  businessDate: string
): { rows: ScheduleRow[]; amount: Paise } | { error: string } {
  if (periodNos.length === 0) return { error: "Select at least one interest period to pay." }
  if (new Set(periodNos).size !== periodNos.length) return { error: "An interest period is selected more than once." }
  const picked: ScheduleRow[] = []
  for (const no of [...periodNos].sort((a, b) => a - b)) {
    const r = rows.find((x) => Number(x.period_no) === no)
    if (!r) return { error: `Interest period ${no} does not exist for this deposit.` }
    if (r.payment_status === "PAID") return { error: `Interest period ${no} is already paid.` }
    if (r.payment_status === "CANCELLED") return { error: `Interest period ${no} is cancelled.` }
    if (isReserved(r)) {
      return { error: `Interest period ${no} is already in a payment voucher awaiting verification (voucher ${r.payment_voucher_no ?? "-"}).` }
    }
    if (r.interest_due_date > businessDate) return { error: `Interest period ${no} is not due until ${formatDate(r.interest_due_date)}.` }
    if (payableOf(r) <= 0) return { error: `Interest period ${no} has nothing to pay.` }
    picked.push(r)
  }
  return { rows: picked, amount: sum(picked.map(payableOf)) }
}

/**
 * A closure may not be posted while interest is due and unpaid, or while a payment
 * voucher for the deposit awaits verification: pay (or verify) it first. Returns the
 * reason, or null. Periods not yet due are cancelled when the closure is verified.
 */
export function closureBlockReason(rows: ScheduleRow[], businessDate: string): string | null {
  const reserved = rows.filter((r) => r.payment_status === "PENDING" && isReserved(r))
  if (reserved.length > 0) {
    return `An interest payment for this deposit (period ${reserved.map((r) => r.period_no).join(", ")}) is awaiting verification. Verify or reject it before closing the deposit.`
  }
  const due = rows.filter((r) => isPayable(r, businessDate))
  if (due.length > 0) {
    const amount = toRupees(sum(due.map(payableOf)))
    return `Interest of ${formatCurrency(amount)} for ${due.length} period(s) is due on this deposit. Pay it in Deposit Interest Payment before closing.`
  }
  return null
}

/**
 * For a chart generated for an existing deposit: interest it was already paid (verified
 * payouts, oldest first) is applied to the periods in order. A period covered in full is
 * PAID on the date of the payout that completed it; a period covered in part keeps the
 * part as paid_amount and stays PENDING for the rest. More paid than the chart holds is
 * an error: the chart would not match the deposit.
 */
export function applyEarlierPayments(
  rows: NewScheduleRow[],
  payments: { date: string; amount: string | number }[]
): { rows: (NewScheduleRow & { paid_amount: number; payment_status: ScheduleStatus; paid_date: string | null })[] } | { error: string } {
  const queue = [...payments].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map((p) => ({ date: p.date, left: toPaise(p.amount) }))
  let q = 0
  const out = rows.map((r) => {
    const owed = toPaise(r.interest_amount)
    let paid = 0 as Paise
    let lastDate: string | null = null
    while (paid < owed && q < queue.length) {
      const take = (queue[q].left < sub(owed, paid) ? queue[q].left : sub(owed, paid)) as Paise
      paid = add(paid, take)
      queue[q].left = sub(queue[q].left, take)
      lastDate = queue[q].date
      if (queue[q].left === 0) q++
    }
    const full = paid === owed && owed > 0
    return {
      ...r,
      paid_amount: toRupees(paid),
      payment_status: (full ? "PAID" : "PENDING") as ScheduleStatus,
      paid_date: full ? lastDate : null,
    }
  })
  const unapplied = sum(queue.slice(q).map((x) => x.left))
  if (unapplied > 0) {
    return { error: `Interest already paid on this deposit is ${formatCurrency(toRupees(unapplied))} more than its interest schedule. The schedule was not saved.` }
  }
  return { rows: out }
}
