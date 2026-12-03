// Borrowing Accounts → Repayments → Repayment Chart.
//
// Borrowing accounts have no stored repayment schedule, so the chart is derived each
// time from the account's own settings with the existing loan schedule engine
// (lib/loan-repayment-schedule → buildRepaymentSchedule), and matched against the
// account's posted repayments. Nothing here is stored or posted.
//
// Schedule (from borrowing_master):
//   principal        amount_sanctioned
//   rate             rate_of_interest (% p.a.)
//   start            date_of_sanction
//   repayment_type   MONTHLY / QUARTERLY / HALF_YEARLY / YEARLY → Fixed Principal at that
//                    frequency over number_of_installments, after moratorium_months
//                    (gestation); BULLET → one instalment (principal + interest) on the
//                    repayment start date
//   moratorium_interest            interest-only instalments during gestation
//   repayment_start_date           due date of the first principal instalment
//                                  (falls back to installment_start_date)
//
// Payments (borrowing_transactions, transaction_type 'repayment', status 'COMPLETED'):
//   repayment_amount is the total paid; interest_amount the interest part; charges,
//   IOD and penal interest are not schedule items. Principal paid is therefore
//   repayment − interest − charges − IOD − penal (as Record Repayment computes it).
//   Interest paid fills the instalments' interest and principal paid fills their
//   principal, oldest due date first.
//
// Row status: Paid (nothing outstanding) · Overdue (due before the business date and
// not fully paid) · Partially Paid · Pending.

import { add, sub, sum, toPaise, toRupees, type Paise } from "./money"
import { buildRepaymentSchedule, frequencyMonths, type RepaymentFrequency } from "./loan-repayment-schedule"

export type BorrowingScheduleInput = {
  amount_sanctioned: unknown
  rate_of_interest: unknown
  date_of_sanction: string | null
  repayment_type: string | null
  number_of_installments: unknown
  moratorium_months: unknown
  moratorium_interest: boolean | null
  repayment_start_date: string | null
  installment_start_date: string | null
}

export type BorrowingRepayment = {
  repayment_amount: unknown
  interest_amount: unknown
  charge_amount: unknown
  iod_amount: unknown
  penal_interest_amount: unknown
}

export type ChartStatus = "PAID" | "PARTIALLY_PAID" | "PENDING" | "OVERDUE"

export type ChartRow = {
  installmentNo: number
  dueDate: string
  type: "REGULAR" | "GESTATION_INTEREST"
  principal: number
  interest: number
  total: number
  principalPaid: number
  interestPaid: number
  paid: number
  outstanding: number
  status: ChartStatus
}

export type ChartSummary = {
  sanctioned: number
  scheduledPrincipal: number
  scheduledInterest: number
  scheduledTotal: number
  /** Σ repayment_amount (includes interest, charges, IOD and penal interest) */
  totalRepaid: number
  principalRepaid: number
  interestRepaid: number
  otherChargesRepaid: number
  /** Scheduled principal not yet repaid */
  remainingPrincipal: number
  /** Scheduled interest not yet paid */
  outstandingInterest: number
  overdueAmount: number
  overdueInstallments: number
  nextDueDate: string | null
  nextDueAmount: number | null
  /** Paid beyond the schedule (principal / interest), if any */
  excessPrincipal: number
  excessInterest: number
}

export type RepaymentChart =
  | { ok: true; rows: ChartRow[]; summary: ChartSummary }
  | { ok: false; reason: string }

const FREQUENCIES: Record<string, RepaymentFrequency> = {
  MONTHLY: "MONTHLY",
  QUARTERLY: "QUARTERLY",
  HALF_YEARLY: "HALF_YEARLY",
  YEARLY: "YEARLY",
}

const ymd = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null)

// Whole months from a to b (b's day before a's day → the month isn't complete)
function monthsBetween(a: string, b: string) {
  const [ay, am, ad] = a.split("-").map(Number)
  const [by, bm, bd] = b.split("-").map(Number)
  return (by - ay) * 12 + (bm - am) - (bd < ad ? 1 : 0)
}

const paise = (v: unknown): Paise => {
  try {
    return toPaise(v === null || v === undefined || v === "" ? 0 : (v as number | string))
  } catch {
    return toPaise(0)
  }
}

/** Builds the account's schedule with the shared loan schedule engine. */
export function buildBorrowingSchedule(acc: BorrowingScheduleInput) {
  const principal = toRupees(paise(acc.amount_sanctioned))
  const rate = Number(acc.rate_of_interest) || 0
  const start = ymd(acc.date_of_sanction)
  const firstDate = ymd(acc.repayment_start_date) || ymd(acc.installment_start_date)
  const type = String(acc.repayment_type || "").trim().toUpperCase()
  const moratorium = Math.max(0, Math.floor(Number(acc.moratorium_months) || 0))

  if (!(principal > 0)) return { error: "The account has no sanctioned amount." } as const
  if (!start) return { error: "The account has no date of sanction." } as const

  if (type === "BULLET") {
    if (!firstDate) return { error: "Bullet repayment needs a repayment start date." } as const
    const tenure = monthsBetween(start, firstDate)
    if (tenure < 1) return { error: "The repayment start date must be at least a month after sanction." } as const
    const rows = buildRepaymentSchedule({
      principal, annualRate: rate, tenureMonths: tenure, method: "ON_MATURITY",
      frequency: "CLOSING_TIME", startDate: start, firstInstallmentDate: firstDate,
    })
    return rows.length ? ({ rows } as const) : ({ error: "Could not build the repayment schedule." } as const)
  }

  const frequency = FREQUENCIES[type]
  if (!frequency) return { error: `Repayment type "${acc.repayment_type || "not set"}" has no instalment schedule.` } as const
  const n = Math.floor(Number(acc.number_of_installments) || 0)
  if (!(n > 0)) return { error: "Number of installments is not set for this account." } as const

  const tenure = moratorium + n * frequencyMonths(frequency)
  const rows = buildRepaymentSchedule({
    principal, annualRate: rate, tenureMonths: tenure, moratoriumMonths: moratorium,
    moratoriumInterestPayable: !!acc.moratorium_interest, method: "FIXED_PRINCIPAL",
    frequency, startDate: start, firstInstallmentDate: firstDate,
  })
  return rows.length ? ({ rows } as const) : ({ error: "Could not build the repayment schedule." } as const)
}

/** Schedule + payments → chart rows and summary. */
export function buildRepaymentChart(
  acc: BorrowingScheduleInput,
  repayments: BorrowingRepayment[],
  businessDate: string
): RepaymentChart {
  const built = buildBorrowingSchedule(acc)
  if ("error" in built) return { ok: false, reason: built.error as string }

  // Payments split into the schedule's two parts
  let interestPool = sum(repayments.map((r) => paise(r.interest_amount)))
  const otherCharges = sum(
    repayments.map((r) => add(paise(r.charge_amount), paise(r.iod_amount), paise(r.penal_interest_amount)))
  )
  const totalRepaid = sum(repayments.map((r) => paise(r.repayment_amount)))
  let principalPool = sub(sub(totalRepaid, interestPool), otherCharges)
  const interestRepaid = interestPool
  const principalRepaid = principalPool

  const today = businessDate.slice(0, 10)
  const sorted = [...built.rows].sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : a.installment_no - b.installment_no))

  const rows: ChartRow[] = sorted.map((r) => {
    const p = toPaise(r.principal)
    const i = toPaise(r.interest)
    const iPaid = (interestPool > i ? i : interestPool > 0 ? interestPool : 0) as Paise
    interestPool = sub(interestPool, iPaid)
    const pPaid = (principalPool > p ? p : principalPool > 0 ? principalPool : 0) as Paise
    principalPool = sub(principalPool, pPaid)
    const total = add(p, i)
    const paid = add(pPaid, iPaid)
    const outstanding = sub(total, paid)
    const status: ChartStatus =
      outstanding <= 0 ? "PAID" : r.due_date < today ? "OVERDUE" : paid > 0 ? "PARTIALLY_PAID" : "PENDING"
    return {
      installmentNo: r.installment_no,
      dueDate: r.due_date,
      type: r.installment_type === "MORATORIUM_INTEREST" ? "GESTATION_INTEREST" : "REGULAR",
      principal: toRupees(p),
      interest: toRupees(i),
      total: toRupees(total),
      principalPaid: toRupees(pPaid),
      interestPaid: toRupees(iPaid),
      paid: toRupees(paid),
      outstanding: toRupees(outstanding),
      status,
    }
  })

  const scheduledPrincipal = sum(sorted.map((r) => toPaise(r.principal)))
  const scheduledInterest = sum(sorted.map((r) => toPaise(r.interest)))
  const allocatedPrincipal = sum(rows.map((r) => toPaise(r.principalPaid)))
  const allocatedInterest = sum(rows.map((r) => toPaise(r.interestPaid)))
  const overdue = rows.filter((r) => r.status === "OVERDUE")
  const next = rows.find((r) => r.status !== "PAID") ?? null

  return {
    ok: true,
    rows,
    summary: {
      sanctioned: toRupees(paise(acc.amount_sanctioned)),
      scheduledPrincipal: toRupees(scheduledPrincipal),
      scheduledInterest: toRupees(scheduledInterest),
      scheduledTotal: toRupees(add(scheduledPrincipal, scheduledInterest)),
      totalRepaid: toRupees(totalRepaid),
      principalRepaid: toRupees(principalRepaid),
      interestRepaid: toRupees(interestRepaid),
      otherChargesRepaid: toRupees(otherCharges),
      remainingPrincipal: toRupees(sub(scheduledPrincipal, allocatedPrincipal)),
      outstandingInterest: toRupees(sub(scheduledInterest, allocatedInterest)),
      overdueAmount: toRupees(sum(overdue.map((r) => toPaise(r.outstanding)))),
      overdueInstallments: overdue.length,
      nextDueDate: next?.dueDate ?? null,
      nextDueAmount: next ? next.outstanding : null,
      excessPrincipal: toRupees(principalPool > 0 ? principalPool : toPaise(0)),
      excessInterest: toRupees(interestPool > 0 ? interestPool : toPaise(0)),
    },
  }
}
