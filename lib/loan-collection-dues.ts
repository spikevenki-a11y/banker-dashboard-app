// Loans → Loan Collection: interest and penal interest due on a loan, worked out from
// its repayment schedule (loan_repayment_schedule_details) as on a collection date.
//
// Shared by GET/POST /api/loans/repayment (authoritative: the server works out the
// dues and validates every collection against them) and the Loan Collection screen
// (which shows the server's dues and splits an amount with the same functions), so
// both always agree.
//
// Each instalment covers a period [period start, due date]. The period starts on the
// previous instalment's due date (the disbursement date for the first), but never
// earlier than one Repayment Frequency before its due date — so a moratorium without
// interest instalments isn't charged.
//
// INTEREST (loan interest rate from the sanction, % p.a., days / 365)
//   On the loan account's outstanding (loan_applications.loan_outstanding, when recorded):
//     every period not yet charged — from the period start, or the date interest was
//     last worked out up to (a collection) — is accrued day-wise on that outstanding, for
//     instalments fallen due and the running one alike, and isn't capped at the schedule's
//     interest. A collection of principal fixes the interest up to its date, so a change
//     in the outstanding only applies from then on. The rules below apply when the
//     outstanding isn't recorded (the schedule's balances are used):
//   Instalment fallen due (due date ≤ collection date)
//     → its scheduled interest, less interest already collected on it. If principal of
//       it or later instalments was prepaid before its period began (Reducing Balance),
//       the schedule's figure was built on a larger balance than was outstanding, so the
//       interest is worked out day-wise for the period on the principal actually
//       outstanding instead (never more than the scheduled interest). If a collection
//       was made during its period, interest was accrued day-wise up to that date and
//       the rest of the period is accrued day-wise on the principal then outstanding.
//   Instalment whose period is running (period start < collection date < due date)
//     → interest accrued for the days from the period start (or the last date interest
//       was worked out) to the collection date, on the principal outstanding for the
//       period (Reducing Balance: unpaid principal of this and later instalments;
//       Flat: the original loan principal).
//   Never more than the instalment's scheduled interest in total.
//   Instalments whose period hasn't started → no interest.
//
// PENAL INTEREST (scheme penal interest rate, % p.a., days / 365)
//   On the unpaid principal of each instalment past its due date, for the days after
//   the due date + the scheme's penalty grace days (grace days are free) up to the
//   collection date. Penal interest already charged up to a date (penal_calculated_upto)
//   is carried forward and never charged again; penal already collected is deducted.
//
// Rounding follows the scheme's Interest Rounding (NEAREST/ROUND: nearest paisa,
// FLOOR: down, CEIL: up), applied once per instalment and component.
//
// WHOLE RUPEES: the interest charged on an instalment (scheduled or day-wise, including
// what was charged earlier) is rounded to the whole rupee — NEAREST/ROUND: nearest rupee,
// a half rupee up (₹125.49 → ₹125, ₹125.50 → ₹126); FLOOR: down; CEIL: up. The rounded
// figure is what is shown, collected and saved (interest_charged). Penal interest charged
// on an instalment (including what was charged earlier) is always rounded to the nearest
// whole rupee, a half rupee up, whatever the scheme's Interest Rounding (₹125.25 → ₹125,
// ₹125.49 → ₹125, ₹125.50 → ₹126, ₹125.60 → ₹126); the rounded figure is what is shown,
// collected and saved (penal_interest_charged).

import { add, applyRate, roundToRupee, sub, toPaise, toRupees, ZERO_PAISE, type Paise } from "./money"
import { addMonths } from "./loan-repayment-schedule"

export const DAYS_IN_YEAR = 365

type Num = number | string | null | undefined
type DateLike = string | Date | null | undefined

/** A schedule row as stored (SELECT * from loan_repayment_schedule_details). */
export type DuesScheduleRow = {
  installment_no: number | string
  due_date: DateLike
  principal_amount: Num
  interest_amount: Num
  payment_status?: string | null
  installment_type?: string | null
  principal_paid?: Num
  interest_paid?: Num
  interest_charged?: Num
  interest_calculated_upto?: DateLike
  penal_interest_charged?: Num
  penal_interest_paid?: Num
  penal_calculated_upto?: DateLike
}

export type DuesConfig = {
  /** Collection date (YYYY-MM-DD) */
  asOf: string
  /** Disbursement date (YYYY-MM-DD): start of the first instalment's period */
  disbursementDate: string | null
  /** Loan interest rate, % p.a. (from the sanction) */
  annualRate: Num
  /** Scheme penal interest rate, % p.a. */
  penalRate: Num
  /** Scheme penalty grace days */
  penaltyGraceDays: Num
  /** Months in one repayment period; 0 = the whole tenure (Closing Time / On Maturity) */
  periodMonths: number
  /** Scheme interest calculation method (REDUCING_BALANCE, FLAT, …) */
  interestMethod?: string | null
  /** Scheme interest rounding (NEAREST, ROUND, FLOOR, CEIL) */
  rounding?: string | null
  /**
   * Principal outstanding on the loan account (loan_applications.loan_outstanding).
   * When given, interest is worked out day-wise on this amount for every period not
   * yet charged — not on the sanctioned amount or the schedule's figures. When null
   * (not recorded), the schedule's balances are used.
   */
  outstandingPrincipal?: Num
}

/** PAID: settled · DUE: due date reached · RUNNING: period in progress · UPCOMING: period not started */
export type InstallmentStage = "PAID" | "DUE" | "RUNNING" | "UPCOMING"

export type InstallmentDues = {
  installment_no: number
  installment_type: string
  due_date: string
  period_start: string
  stage: InstallmentStage

  principal_scheduled: number
  principal_paid: number
  principal_unpaid: number

  interest_scheduled: number
  interest_paid: number
  /** SCHEDULED: scheduled interest applies · ACCRUED: worked out day-wise · NONE */
  interest_basis: "SCHEDULED" | "ACCRUED" | "NONE"
  interest_from: string | null
  interest_to: string | null
  interest_days: number
  /** principal the day-wise interest was worked out on (0 when scheduled) */
  interest_base: number
  /** total interest charged on the instalment as on the collection date */
  interest_charged: number
  interest_due: number

  overdue_days: number
  penal_from: string | null
  penal_days: number
  penal_base: number
  /** penal interest for penal_days (new, not yet charged) */
  penal_accrued: number
  /** penal charged earlier and not yet collected */
  penal_carried: number
  penal_charged: number
  penal_paid: number
  penal_due: number

  /** Stored values, kept for instalments a collection doesn't touch */
  stored_interest_charged: number
  stored_interest_upto: string | null
}

export type LoanDues = {
  as_of: string
  /** ACCOUNT: interest on the loan account's outstanding · SCHEDULE: on the schedule's balances */
  interest_on: "ACCOUNT" | "SCHEDULE"
  /** loan_applications.loan_outstanding, when recorded */
  account_outstanding: number | null
  interest_rate: number
  penal_rate: number
  penalty_grace_days: number
  interest_method: string
  rounding: string
  days_in_year: number
  installments: InstallmentDues[]
  totals: {
    /** unpaid principal of instalments that have fallen due */
    principal_overdue: number
    /** unpaid principal of all instalments */
    principal_outstanding: number
    /** interest due on instalments that have fallen due */
    interest_overdue: number
    /** interest accrued on the running instalment */
    interest_accrued: number
    interest_due: number
    penal_due: number
    /** principal overdue + interest overdue + penal */
    total_due_now: number
    /** everything needed to close the loan today */
    payoff_amount: number
  }
}

// ── Dates (calendar days, YYYY-MM-DD) ───────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0")

/** YYYY-MM-DD from a string or a Date (pg DATE values arrive as local midnight). */
export function toYmd(value: DateLike): string | null {
  if (value === null || value === undefined || value === "") return null
  if (typeof value === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
    if (m) return `${m[1]}-${m[2]}-${m[3]}`
    value = new Date(value)
  }
  if (isNaN(value.getTime())) return null
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}

export const isYmd = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(`${v}T00:00:00Z`))

const utc = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number)
  return Date.UTC(y, m - 1, d)
}

/** Days from a to b (b − a); negative when b is earlier. */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b) - utc(a)) / 86_400_000)
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(utc(ymd) + days * 86_400_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

const maxYmd = (a: string, b: string) => (a > b ? a : b)
const minYmd = (a: string, b: string) => (a < b ? a : b)

// ── Interest ────────────────────────────────────────────────────────────────

const minP = (a: Paise, b: Paise) => (a < b ? a : b)
const maxP = (a: Paise, b: Paise) => (a > b ? a : b)
const pos = (p: Paise) => maxP(p, ZERO_PAISE)

/** Simple interest base × rate% × days / 365, rounded once per the scheme's rounding. */
export function accrueInterest(base: Paise, ratePercent: Num, days: number, rounding?: string | null): Paise {
  const rate = Number(ratePercent)
  if (!(base > 0) || !(days > 0) || !(rate > 0)) return ZERO_PAISE
  const mode = String(rounding || "").toUpperCase()
  if (mode === "FLOOR" || mode === "CEIL") {
    // worked in hundredths of a paisa, then rounded down / up to the paisa
    const centi = applyRate(base, String(ratePercent), days * 100, DAYS_IN_YEAR)
    return (mode === "FLOOR" ? Math.floor(centi / 100) : Math.ceil(centi / 100)) as Paise
  }
  return applyRate(base, String(ratePercent), days, DAYS_IN_YEAR)
}

/**
 * Penal interest charged on an instalment, in whole rupees: what was charged earlier
 * plus base × rate% × days / 365, rounded once to the nearest rupee (a half rupee up).
 * The new part is worked in hundredths of a paisa so it isn't rounded to the paisa first.
 */
export function penalChargedToRupee(stored: Paise, base: Paise, ratePercent: Num, days: number): Paise {
  const rate = Number(ratePercent)
  const centi = base > 0 && days > 0 && rate > 0 ? applyRate(base, String(ratePercent), days * 100, DAYS_IN_YEAR) : 0
  const totalCenti = stored * 100 + centi
  return (Math.floor((totalCenti + 5000) / 10000) * 100) as Paise
}

/**
 * Interest charged on an instalment, in whole rupees: the nearest rupee (a half rupee
 * up), or down / up for a scheme whose Interest Rounding is FLOOR / CEIL.
 */
export function roundInterestToRupee(p: Paise, rounding?: string | null): Paise {
  const mode = String(rounding || "").toUpperCase()
  return roundToRupee(p, mode === "FLOOR" ? "RUPEE_DOWN" : mode === "CEIL" ? "RUPEE_UP" : "RUPEE_HALF_UP")
}

// ── Dues ────────────────────────────────────────────────────────────────────

export function computeLoanDues(rows: DuesScheduleRow[], cfg: DuesConfig): LoanDues {
  const asOf = cfg.asOf
  const graceDays = Math.max(0, Math.floor(Number(cfg.penaltyGraceDays) || 0))
  const penalRate = Number(cfg.penalRate) || 0
  const flat = String(cfg.interestMethod || "").toUpperCase() === "FLAT"
  const accountOutstanding =
    cfg.outstandingPrincipal === null || cfg.outstandingPrincipal === undefined || cfg.outstandingPrincipal === ""
      ? null
      : pos(toPaise(cfg.outstandingPrincipal))
  const onAccount = accountOutstanding !== null

  const sorted = rows
    .map((r) => ({ r, no: Number(r.installment_no), due: toYmd(r.due_date) }))
    .filter((x): x is { r: DuesScheduleRow; no: number; due: string } => x.due !== null && Number.isFinite(x.no))
    .sort((a, b) => a.no - b.no)

  const isPaid = (r: DuesScheduleRow) => String(r.payment_status || "").toUpperCase() === "PAID"
  const scheduledP = sorted.map((x) => pos(toPaise(x.r.principal_amount)))
  const unpaidP = sorted.map((x, i) => (isPaid(x.r) ? ZERO_PAISE : pos(sub(scheduledP[i], toPaise(x.r.principal_paid)))))
  const totalScheduledP = add(...scheduledP)

  // unpaid principal of instalment i and every later one (Reducing Balance base), and
  // the schedule's own opening balance for instalment i (what its interest was built on)
  const unpaidFrom: Paise[] = new Array(sorted.length)
  const scheduledFrom: Paise[] = new Array(sorted.length)
  let run = ZERO_PAISE
  let runScheduled = ZERO_PAISE
  for (let i = sorted.length - 1; i >= 0; i--) {
    run = add(run, unpaidP[i])
    runScheduled = add(runScheduled, scheduledP[i])
    unpaidFrom[i] = run
    scheduledFrom[i] = runScheduled
  }

  let prevBoundary = cfg.disbursementDate || null
  const installments: InstallmentDues[] = sorted.map(({ r, no, due }, i) => {
    // period start
    const fromFrequency = cfg.periodMonths > 0 ? addMonths(due, -cfg.periodMonths) : null
    let start = prevBoundary ? (fromFrequency ? maxYmd(prevBoundary, fromFrequency) : prevBoundary) : (fromFrequency ?? due)
    start = minYmd(start, due)
    prevBoundary = due

    const paid = isPaid(r)
    const stage: InstallmentStage = paid ? "PAID" : asOf >= due ? "DUE" : asOf > start ? "RUNNING" : "UPCOMING"

    const interestScheduled = pos(toPaise(r.interest_amount))
    const interestPaid = pos(toPaise(r.interest_paid))
    const storedCharged = pos(toPaise(r.interest_charged))
    const storedUpto = toYmd(r.interest_calculated_upto)
    // the principal interest runs on: the loan account's outstanding, or else the
    // schedule's (Reducing Balance: unpaid principal of this and later instalments;
    // Flat: the loan principal). On the account's outstanding, interest isn't capped
    // at the schedule's figure.
    const base = onAccount ? accountOutstanding : flat ? totalScheduledP : unpaidFrom[i]
    const cap = (p: Paise) => (onAccount ? p : minP(interestScheduled, p))
    // interest charged is always a whole number of rupees
    const rupees = (p: Paise) => roundInterestToRupee(p, cfg.rounding)

    let basis: InstallmentDues["interest_basis"] = "NONE"
    let iFrom: string | null = null
    let iTo: string | null = null
    let iDays = 0
    let iBase = ZERO_PAISE
    let charged = ZERO_PAISE

    // Principal of this or later instalments repaid before this period started (a
    // prepayment): the period ran on a smaller outstanding than the schedule assumed
    const prepaidBefore = !flat && unpaidFrom[i] < scheduledFrom[i]

    if (stage === "DUE") {
      if (!storedUpto && (onAccount || prepaidBefore)) {
        // interest for the whole period on the principal actually outstanding
        basis = "ACCRUED"
        iFrom = start
        iTo = due
        iDays = Math.max(0, daysBetween(start, due))
        iBase = base
        charged = rupees(cap(accrueInterest(base, cfg.annualRate, iDays, cfg.rounding)))
      } else if (!storedUpto) {
        // untouched during its period → the scheduled interest
        basis = "SCHEDULED"
        iFrom = start
        iTo = due
        iDays = Math.max(0, daysBetween(start, due))
        charged = rupees(interestScheduled)
      } else {
        basis = "ACCRUED"
        iFrom = maxYmd(storedUpto, start)
        iTo = due
        iDays = Math.max(0, daysBetween(iFrom, due))
        iBase = base
        charged = rupees(cap(add(storedCharged, accrueInterest(base, cfg.annualRate, iDays, cfg.rounding))))
      }
    } else if (stage === "RUNNING") {
      basis = "ACCRUED"
      iFrom = storedUpto ? maxYmd(storedUpto, start) : start
      iTo = asOf
      iDays = Math.max(0, daysBetween(iFrom, asOf))
      iBase = base
      charged = rupees(cap(add(storedCharged, accrueInterest(base, cfg.annualRate, iDays, cfg.rounding))))
    } else if (stage === "UPCOMING") {
      charged = storedCharged
    }
    const interestDue = paid ? ZERO_PAISE : pos(sub(charged, interestPaid))

    // penal interest
    const overdueDays = !paid && asOf > due ? daysBetween(due, asOf) : 0
    const penalPaid = pos(toPaise(r.penal_interest_paid))
    const penalStored = pos(toPaise(r.penal_interest_charged))
    let pFrom: string | null = null
    let pDays = 0
    let pBase = ZERO_PAISE
    let pAccrued = ZERO_PAISE
    let penalCharged = penalStored
    if (overdueDays > 0) {
      const graceEnd = addDays(due, graceDays)
      const storedPenalUpto = toYmd(r.penal_calculated_upto)
      pFrom = storedPenalUpto ? maxYmd(storedPenalUpto, graceEnd) : graceEnd
      pDays = Math.max(0, daysBetween(pFrom, asOf))
      pBase = unpaidP[i]
      if (!paid) {
        // penal charged is always a whole number of rupees (nearest, a half rupee up)
        penalCharged = penalChargedToRupee(penalStored, pBase, penalRate, pDays)
        pAccrued = sub(penalCharged, penalStored)
      }
    }
    const penalCarried = paid ? ZERO_PAISE : pos(sub(penalStored, penalPaid))
    const penalDue = paid ? ZERO_PAISE : pos(sub(penalCharged, penalPaid))

    return {
      installment_no: no,
      installment_type: String(r.installment_type || "REGULAR"),
      due_date: due,
      period_start: start,
      stage,
      principal_scheduled: toRupees(scheduledP[i]),
      principal_paid: toRupees(paid ? scheduledP[i] : pos(toPaise(r.principal_paid))),
      principal_unpaid: toRupees(unpaidP[i]),
      interest_scheduled: toRupees(interestScheduled),
      interest_paid: toRupees(interestPaid),
      interest_basis: paid ? "NONE" : basis,
      interest_from: paid ? null : iFrom,
      interest_to: paid ? null : iTo,
      interest_days: paid ? 0 : iDays,
      interest_base: toRupees(paid ? ZERO_PAISE : iBase),
      interest_charged: toRupees(charged),
      interest_due: toRupees(interestDue),
      overdue_days: overdueDays,
      penal_from: pFrom,
      penal_days: pDays,
      penal_base: toRupees(pBase),
      penal_accrued: toRupees(pAccrued),
      penal_carried: toRupees(penalCarried),
      penal_charged: toRupees(penalCharged),
      penal_paid: toRupees(penalPaid),
      penal_due: toRupees(penalDue),
      stored_interest_charged: toRupees(storedCharged),
      stored_interest_upto: storedUpto,
    }
  })

  const sumOf = (f: (x: InstallmentDues) => number, filter: (x: InstallmentDues) => boolean = () => true) =>
    toRupees(add(...installments.filter(filter).map((x) => toPaise(f(x)))))
  const isDue = (x: InstallmentDues) => x.stage === "DUE"

  const principal_overdue = sumOf((x) => x.principal_unpaid, isDue)
  const principal_outstanding = sumOf((x) => x.principal_unpaid)
  const interest_overdue = sumOf((x) => x.interest_due, isDue)
  const interest_due = sumOf((x) => x.interest_due)
  const penal_due = sumOf((x) => x.penal_due)

  return {
    as_of: asOf,
    interest_on: onAccount ? "ACCOUNT" : "SCHEDULE",
    account_outstanding: accountOutstanding === null ? null : toRupees(accountOutstanding),
    interest_rate: Number(cfg.annualRate) || 0,
    penal_rate: penalRate,
    penalty_grace_days: graceDays,
    interest_method: String(cfg.interestMethod || "REDUCING_BALANCE"),
    rounding: String(cfg.rounding || "NEAREST"),
    days_in_year: DAYS_IN_YEAR,
    installments,
    totals: {
      principal_overdue,
      principal_outstanding,
      interest_overdue,
      interest_accrued: sumOf((x) => x.interest_due, (x) => x.stage === "RUNNING"),
      interest_due,
      penal_due,
      total_due_now: toRupees(add(toPaise(principal_overdue), toPaise(interest_overdue), toPaise(penal_due))),
      payoff_amount: toRupees(add(toPaise(principal_outstanding), toPaise(interest_due), toPaise(penal_due))),
    },
  }
}

// ── Instalment status (Repayment Schedule displays) ─────────────────────────

/**
 * UPCOMING: due date after the business date, nothing paid · DUE: due on the business date,
 * nothing paid · OVERDUE: due date passed, nothing paid · PART_PAID: something paid, the
 * demand not settled · PAID: the demand settled.
 */
export type InstallmentStatus = "UPCOMING" | "DUE" | "OVERDUE" | "PART_PAID" | "PAID"

export const INSTALLMENT_STATUS_LABEL: Record<InstallmentStatus, string> = {
  UPCOMING: "Upcoming",
  DUE: "Due",
  OVERDUE: "Overdue",
  PART_PAID: "Part Paid",
  PAID: "Paid",
}

/** Principal + interest + penal interest paid on a schedule row. */
export function installmentPaid(row: DuesScheduleRow): number {
  return toRupees(add(pos(toPaise(row.principal_paid)), pos(toPaise(row.interest_paid)), pos(toPaise(row.penal_interest_paid))))
}

/**
 * Status of a repayment schedule row on the ERP business date (YYYY-MM-DD).
 *
 * The paid amounts on a schedule row are written only when a collection's voucher is
 * verified (lib/loan-collection-posting), so a pending or rejected collection never
 * counts. "Settled" is the rule verification records as payment_status PAID
 * (applyCollection: principal and interest demanded paid; penal not collected on it is
 * waived) — not worked out a second time here.
 */
export function installmentStatus(row: DuesScheduleRow, businessDate: string): InstallmentStatus {
  if (String(row.payment_status || "").toUpperCase() === "PAID") return "PAID"
  if (installmentPaid(row) > 0) return "PART_PAID"
  const due = toYmd(row.due_date)
  if (!due || due > businessDate) return "UPCOMING"
  return due === businessDate ? "DUE" : "OVERDUE"
}

// ── Splitting and allocating a collection ───────────────────────────────────

export type CollectionSplit = { principal: number; interest: number; penal: number }

export type InstallmentAllocation = {
  installment_no: number
  principal: number
  interest: number
  penal: number
}

/** Open instalments a collection applies to: the selected ones, or all unpaid ones. */
export function collectionScope(dues: LoanDues, installmentNos?: number[] | null): InstallmentDues[] {
  const open = dues.installments.filter((x) => x.stage !== "PAID")
  if (!installmentNos || installmentNos.length === 0) return open
  const wanted = new Set(installmentNos.map(Number))
  return open.filter((x) => wanted.has(x.installment_no))
}

/** Most that can be collected for each component within the scope. */
export function scopeLimits(dues: LoanDues, installmentNos?: number[] | null): CollectionSplit {
  const scope = collectionScope(dues, installmentNos)
  const s = (f: (x: InstallmentDues) => number) => toRupees(add(...scope.map((x) => toPaise(f(x)))))
  return { principal: s((x) => x.principal_unpaid), interest: s((x) => x.interest_due), penal: s((x) => x.penal_due) }
}

/**
 * Which rule sets the suggested collection, comparing the unpaid schedule rows with the
 * collection (business) date:
 *  OVERDUE    — unpaid rows due before the date: overdue principal + interest + penal
 *  DUE_TODAY  — none overdue, an unpaid row due on the date: interest only (its
 *               principal isn't added)
 *  INTEREST   — neither: interest only, on the outstanding principal
 */
export type CollectionBasis = "OVERDUE" | "DUE_TODAY" | "INTEREST"

export function collectionBasis(dues: LoanDues): {
  basis: CollectionBasis
  /** unpaid principal of rows due before the collection date */
  overdue_principal: number
  /** unpaid rows due before the collection date */
  overdue_installments: number[]
  /** unpaid rows due on the collection date */
  due_today_installments: number[]
} {
  const open = dues.installments.filter((x) => x.stage !== "PAID")
  const overdue = open.filter((x) => x.due_date < dues.as_of)
  const dueToday = open.filter((x) => x.due_date === dues.as_of)
  return {
    basis: overdue.length > 0 ? "OVERDUE" : dueToday.length > 0 ? "DUE_TODAY" : "INTEREST",
    overdue_principal: toRupees(add(...overdue.map((x) => toPaise(x.principal_unpaid)))),
    overdue_installments: overdue.map((x) => x.installment_no),
    due_today_installments: dueToday.map((x) => x.installment_no),
  }
}

/**
 * Amount suggested when a loan is opened, the date changes or instalments are selected:
 *  - selected instalments: everything due on them;
 *  - OVERDUE: principal of the rows due before the collection date + all interest
 *    worked out up to the date (on the outstanding) + penal interest;
 *  - DUE_TODAY / INTEREST: the interest worked out up to the date only (no principal;
 *    penal is nil when nothing is overdue).
 * Schedule amounts aren't copied: interest is what computeLoanDues worked out.
 */
export function defaultCollection(dues: LoanDues, installmentNos?: number[] | null): CollectionSplit {
  if (installmentNos && installmentNos.length > 0) return scopeLimits(dues, installmentNos)
  const t = dues.totals
  const b = collectionBasis(dues)
  return {
    principal: b.basis === "OVERDUE" ? b.overdue_principal : 0,
    interest: t.interest_due,
    penal: t.penal_due,
  }
}

/**
 * Splits a collection amount in strict priority order:
 *   1. penal interest
 *   2. interest — on instalments fallen due, then accrued on the running instalment
 *   3. principal — of instalments fallen due, then of later instalments
 * Principal is never taken while penal interest or interest within the scope is unpaid.
 * Each step is limited to what is due within the scope; when the amount runs out, that
 * step is part-paid and the rest stays due. allocateCollection then spreads each
 * component over the instalments oldest first. `excess` is any amount left over
 * (more than everything due) — such a collection is refused.
 */
export function splitCollection(
  dues: LoanDues,
  amount: number,
  installmentNos?: number[] | null
): CollectionSplit & { excess: number } {
  const scope = collectionScope(dues, installmentNos)
  const s = (rows: InstallmentDues[], f: (x: InstallmentDues) => number) => add(...rows.map((x) => toPaise(f(x))))
  const due = scope.filter((x) => x.stage === "DUE")
  const notDue = scope.filter((x) => x.stage !== "DUE")

  let left = pos(toPaise(amount))
  const take = (limit: Paise) => {
    const t = minP(left, limit)
    left = sub(left, t)
    return t
  }
  const penal = take(s(scope, (x) => x.penal_due))
  const interestOverdue = take(s(due, (x) => x.interest_due))
  const interestAccrued = take(s(notDue, (x) => x.interest_due))
  const principalOverdue = take(s(due, (x) => x.principal_unpaid))
  const principalLater = take(s(notDue, (x) => x.principal_unpaid))
  return {
    principal: toRupees(add(principalOverdue, principalLater)),
    interest: toRupees(add(interestOverdue, interestAccrued)),
    penal: toRupees(penal),
    excess: toRupees(left),
  }
}

export type CollectionSummary = {
  /** unpaid principal of the loan (all instalments) */
  outstanding_principal: number
  interest_rate: number
  interest_method: string
  /** earliest date interest is being worked out from (after earlier collections) */
  interest_from: string | null
  collection_date: string
  applicable_interest: number
  /** penal interest */
  other_charges: number
  total_outstanding: number
  collection_amount: number
  /** outstanding left after this collection, per component */
  remaining: CollectionSplit & { total: number }
  /** amount collected beyond the total outstanding (refused) */
  excess: number
}

/**
 * Figures for the Record Collection panel: outstanding principal + applicable interest +
 * other charges (penal) = total outstanding, and what remains after the given collection
 * split (as allocated by splitCollection / allocateCollection).
 */
export function collectionSummary(dues: LoanDues, collected: CollectionSplit): CollectionSummary {
  const t = dues.totals
  const open = dues.installments.filter((x) => x.stage !== "PAID" && x.interest_due > 0 && x.interest_from)
  const interestFrom = open.length ? open.map((x) => x.interest_from as string).sort()[0] : null
  const amountP = add(toPaise(collected.principal), toPaise(collected.interest), toPaise(collected.penal))
  // principal outstanding on the loan account (the schedule's when not recorded)
  const principal = dues.account_outstanding ?? t.principal_outstanding
  const totalP = add(toPaise(principal), toPaise(t.interest_due), toPaise(t.penal_due))
  const left = (due: number, paid: number) => toRupees(pos(sub(toPaise(due), toPaise(paid))))
  const remaining = {
    principal: left(principal, collected.principal),
    interest: left(t.interest_due, collected.interest),
    penal: left(t.penal_due, collected.penal),
  }
  return {
    outstanding_principal: principal,
    interest_rate: dues.interest_rate,
    interest_method: dues.interest_method,
    interest_from: interestFrom,
    collection_date: dues.as_of,
    applicable_interest: t.interest_due,
    other_charges: t.penal_due,
    total_outstanding: toRupees(totalP),
    collection_amount: toRupees(amountP),
    remaining: {
      ...remaining,
      total: toRupees(add(toPaise(remaining.principal), toPaise(remaining.interest), toPaise(remaining.penal))),
    },
    excess: toRupees(pos(sub(amountP, totalP))),
  }
}

const COMPONENT_LABEL = { principal: "Principal", interest: "Interest", penal: "Penal interest" } as const

/**
 * Allocates a principal / interest / penal split across the instalments in the scope,
 * oldest first. Returns an error when a component is more than is due — this is what
 * stops interest or penal interest being collected twice.
 */
export function allocateCollection(
  dues: LoanDues,
  split: CollectionSplit,
  installmentNos?: number[] | null
): { allocations: InstallmentAllocation[]; error: string | null } {
  const scope = collectionScope(dues, installmentNos)
  const allocations: InstallmentAllocation[] = scope.map((x) => ({
    installment_no: x.installment_no,
    principal: 0,
    interest: 0,
    penal: 0,
  }))
  const dueField = { principal: "principal_unpaid", interest: "interest_due", penal: "penal_due" } as const

  for (const key of ["penal", "interest", "principal"] as const) {
    let left = toPaise(split[key])
    if (left < 0) return { allocations: [], error: `${COMPONENT_LABEL[key]} cannot be negative` }
    scope.forEach((x, i) => {
      const t = minP(left, toPaise(x[dueField[key]]))
      if (t > 0) {
        allocations[i][key] = toRupees(t)
        left = sub(left, t)
      }
    })
    if (left > 0) {
      const limit = toRupees(add(...scope.map((x) => toPaise(x[dueField[key]]))))
      return {
        allocations: [],
        error: `${COMPONENT_LABEL[key]} (₹${toRupees(toPaise(split[key])).toFixed(2)}) exceeds the ${COMPONENT_LABEL[key].toLowerCase()} due (₹${limit.toFixed(2)})`,
      }
    }
  }
  return { allocations, error: null }
}

export type InstallmentUpdate = {
  installment_no: number
  principal_paid: number
  interest_paid: number
  interest_charged: number
  interest_calculated_upto: string | null
  penal_interest_charged: number
  penal_interest_paid: number
  penal_calculated_upto: string | null
  paid_now: boolean
  settled: boolean
}

/**
 * New stored values for every open instalment after a collection:
 *  - interest and penal worked out up to the collection date are recorded as charged
 *    (instalments fallen due, and the running instalment when the collection touches
 *    it), so the next collection only adds interest for later days;
 *  - an instalment is settled when its principal and the interest due on it are paid
 *    (penal interest not collected on a settled instalment is waived). The running
 *    and upcoming instalments are settled only once the whole loan principal is repaid
 *    — otherwise their remaining interest falls due on their due dates.
 */
export function applyCollection(dues: LoanDues, allocations: InstallmentAllocation[]): InstallmentUpdate[] {
  const byNo = new Map(allocations.map((a) => [a.installment_no, a]))
  const open = dues.installments.filter((x) => x.stage !== "PAID")
  const zero = { principal: 0, interest: 0, penal: 0 }

  const principalLeft = add(
    ...open.map((x) => pos(sub(toPaise(x.principal_unpaid), toPaise((byNo.get(x.installment_no) ?? zero).principal))))
  )
  // last instalment that received principal: principal paid on the running instalment
  // or a later one changes the base its interest is worked out on
  const principalTouched = allocations.filter((a) => a.principal > 0).map((a) => a.installment_no)
  const maxPrincipalNo = principalTouched.length ? Math.max(...principalTouched) : -Infinity
  // on the account's outstanding, principal collected on any instalment changes the base
  const baseChanged = (no: number) =>
    dues.interest_on === "ACCOUNT" ? principalTouched.length > 0 : maxPrincipalNo >= no

  return open.map((x) => {
    const a = byNo.get(x.installment_no) ?? { installment_no: x.installment_no, ...zero }
    const principalPaid = add(toPaise(x.principal_paid), toPaise(a.principal))
    const interestPaid = add(toPaise(x.interest_paid), toPaise(a.interest))
    const penalPaid = add(toPaise(x.penal_paid), toPaise(a.penal))
    const principalUnpaidAfter = pos(sub(toPaise(x.principal_unpaid), toPaise(a.principal)))
    const interestDueAfter = pos(sub(toPaise(x.interest_due), toPaise(a.interest)))

    let interestCharged = toPaise(x.stored_interest_charged)
    let interestUpto = x.stored_interest_upto
    if (x.stage === "DUE") {
      interestCharged = toPaise(x.interest_charged)
      interestUpto = x.due_date
    } else if (x.stage === "RUNNING" && (a.interest > 0 || baseChanged(x.installment_no))) {
      interestCharged = toPaise(x.interest_charged)
      interestUpto = dues.as_of
    }

    let settled: boolean
    if (x.stage === "DUE") settled = principalUnpaidAfter === 0 && interestDueAfter === 0
    else if (x.stage === "RUNNING") settled = principalLeft === 0 && interestDueAfter === 0
    else settled = principalLeft === 0

    return {
      installment_no: x.installment_no,
      principal_paid: toRupees(principalPaid),
      interest_paid: toRupees(interestPaid),
      interest_charged: toRupees(interestCharged),
      interest_calculated_upto: interestUpto,
      penal_interest_charged: x.penal_charged,
      penal_interest_paid: toRupees(penalPaid),
      penal_calculated_upto: x.overdue_days > 0 ? dues.as_of : null,
      paid_now: a.principal > 0 || a.interest > 0 || a.penal > 0,
      settled,
    }
  })
}
