/**
 * Accounts Opened and Closed Register (Proforma 23) — the calculation layer shared by the five
 * member-level modules (Membership, Savings, Term Deposit, Loans, Locker).
 *
 * Each module supplies its accounts as RegisterAccount records (see accounts-register-sources.ts
 * for where every date comes from); this file turns them into the register:
 *
 *   one folio per account type (membership class, savings / deposit / loan scheme, locker type),
 *   as the reference says "Separate folios to be maintained for each personal account type";
 *   one line per event in the period, in date order: an opening (column 4 only) or a closure
 *   (columns 4 and 5), with the number of accounts subsisting after it (column 6);
 *   per type and in all: subsisting at the start, opened, closed, subsisting at the To date.
 *
 * Rules
 *   Opened      — the recorded opening date falls in the period.
 *   Closed      — the account is closed and its recorded closure date falls in the period.
 *   Subsisting  — on a date D: opened on or before D, and not closed on or before D.
 *   An account opened and closed in the same period gives two lines (opened and closed), and is
 *   not subsisting at the To date. Each account gives at most one opening and one closure.
 *
 * Nothing is inferred: an account whose dates cannot be placed (closed with no closure date, no
 * opening date, closure before opening, or a duplicate record) is left out of every count and
 * listed as an exception, so the totals always reconcile with the lines printed.
 */
import { compareMembershipNo } from "./proforma-2"

export type RegisterModule = "membership" | "savings" | "term-deposit" | "loans" | "locker"

export type RegisterModuleInfo = {
  /** Module name, as in the app's navigation */
  name: string
  /** Label of the account type on the register ("Scheme :" on the reference) */
  typeLabel: string
  /** Remarks for an opening line */
  openRemark: string
  /** Remarks for a closure line when no reason is recorded */
  closeRemark: string
}

export const REGISTER_MODULES: Record<RegisterModule, RegisterModuleInfo> = {
  membership: { name: "Membership", typeLabel: "Class", openRemark: "New Member", closeRemark: "Closed" },
  savings: { name: "Savings", typeLabel: "Scheme", openRemark: "New Account", closeRemark: "Closed" },
  "term-deposit": { name: "Term Deposit", typeLabel: "Scheme", openRemark: "New Account", closeRemark: "Closed" },
  loans: { name: "Loans", typeLabel: "Scheme", openRemark: "New Loan", closeRemark: "Closed" },
  locker: { name: "Locker", typeLabel: "Locker Type", openRemark: "New Account", closeRemark: "Closed" },
}

export const isRegisterModule = (v: unknown): v is RegisterModule =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(REGISTER_MODULES, v)

/** One account of a module, as recorded. Dates are YYYY-MM-DD. */
export type RegisterAccount = {
  accountNo: string
  holderName: string
  /** Groups the account into its folio (e.g. the scheme id) */
  typeKey: string
  typeName: string
  openDate: string | null
  /** The account is closed now (from its status) */
  closed: boolean
  /** Recorded closure date (used only when `closed`) */
  closeDate: string | null
  /** Recorded closure reason, if any */
  closeRemark: string
  /** Initials of the officer who recorded the opening / closure, if recorded */
  openInitials: string
  closeInitials: string
}

export type RegisterLine = {
  sNo: number
  event: "open" | "close"
  accountNo: string
  holderName: string
  openDate: string
  /** Closure date (closure lines only) */
  closeDate: string | null
  /** Accounts of the type subsisting after this event */
  subsisting: number
  remarks: string
  initials: string
}

export type RegisterCounts = {
  /** Subsisting at the end of the day before the From date */
  broughtForward: number
  opened: number
  closed: number
  /** Subsisting at the end of the To date */
  subsisting: number
}

export type RegisterFolio = RegisterCounts & {
  typeKey: string
  typeName: string
  lines: RegisterLine[]
}

export type RegisterException = {
  accountNo: string
  holderName: string
  typeName: string
  reason: string
}

export type RegisterReport = {
  module: RegisterModule
  /** Every type with an account subsisting or an event in the period, in type order */
  folios: RegisterFolio[]
  total: RegisterCounts
  exceptions: RegisterException[]
}

export const EXCEPTION_REASONS = {
  closedNoDate: "Marked closed, but no closure date is recorded",
  noOpenDate: "No opening date is recorded",
  closeBeforeOpen: "Closure date is before the opening date",
  duplicate: "Duplicate record for the same account number",
} as const

const ISO = /^\d{4}-\d{2}-\d{2}$/
const isIso = (s: unknown): s is string => typeof s === "string" && ISO.test(s)

/** Account numbers: digit strings compare as numbers (leading zeros ignored), others as text. */
export function compareAccountNo(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) return compareMembershipNo(a, b) || (a < b ? -1 : a > b ? 1 : 0)
  return a < b ? -1 : a > b ? 1 : 0
}

/** Type order: numeric keys (scheme ids) as numbers, then text; the "not recorded" type last. */
export function compareTypeKey(a: string, b: string): number {
  if (a === b) return 0
  if (a === "") return 1
  if (b === "") return -1
  return compareAccountNo(a, b)
}

type Placed = { acc: RegisterAccount; open: string; close: string | null }

/**
 * Validates the accounts: returns the ones whose events can be placed in time, and the
 * exceptions. A repeated account number is kept once (the first record).
 */
export function placeAccounts(accounts: RegisterAccount[]): { placed: Placed[]; exceptions: RegisterException[] } {
  const placed: Placed[] = []
  const exceptions: RegisterException[] = []
  const seen = new Set<string>()
  const exception = (acc: RegisterAccount, reason: string) =>
    exceptions.push({ accountNo: acc.accountNo, holderName: acc.holderName, typeName: acc.typeName, reason })

  for (const acc of accounts) {
    if (seen.has(acc.accountNo)) {
      exception(acc, EXCEPTION_REASONS.duplicate)
      continue
    }
    seen.add(acc.accountNo)
    if (!isIso(acc.openDate)) {
      exception(acc, EXCEPTION_REASONS.noOpenDate)
      continue
    }
    if (acc.closed && !isIso(acc.closeDate)) {
      exception(acc, EXCEPTION_REASONS.closedNoDate)
      continue
    }
    const close = acc.closed ? (acc.closeDate as string) : null
    if (close !== null && close < acc.openDate) {
      exception(acc, EXCEPTION_REASONS.closeBeforeOpen)
      continue
    }
    placed.push({ acc, open: acc.openDate, close })
  }
  exceptions.sort((a, b) => compareAccountNo(a.accountNo, b.accountNo))
  return { placed, exceptions }
}

/** Whether a placed account is subsisting at the end of `date`. */
export const subsistingOn = (p: { open: string; close: string | null }, date: string) =>
  p.open <= date && (p.close === null || p.close > date)

/** The day before a YYYY-MM-DD date. */
export function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** Builds the register for the period [from, to] (inclusive, YYYY-MM-DD). */
export function buildRegister(module: RegisterModule, accounts: RegisterAccount[], from: string, to: string): RegisterReport {
  const info = REGISTER_MODULES[module]
  const { placed, exceptions } = placeAccounts(accounts)
  const before = dayBefore(from)
  const inPeriod = (d: string | null) => d !== null && d >= from && d <= to

  const byType = new Map<string, Placed[]>()
  for (const p of placed) {
    const list = byType.get(p.acc.typeKey) ?? byType.set(p.acc.typeKey, []).get(p.acc.typeKey)!
    list.push(p)
  }

  const folios: RegisterFolio[] = []
  for (const [typeKey, list] of byType) {
    const broughtForward = list.filter((p) => subsistingOn(p, before)).length

    type Ev = { date: string; event: "open" | "close"; p: Placed }
    const events: Ev[] = []
    for (const p of list) {
      if (inPeriod(p.open)) events.push({ date: p.open, event: "open", p })
      if (inPeriod(p.close)) events.push({ date: p.close!, event: "close", p })
    }
    // Date order; on one day openings before closures (an account opened and closed the same
    // day is opened first), then by account number
    events.sort(
      (a, b) =>
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
        (a.event === b.event ? 0 : a.event === "open" ? -1 : 1) ||
        compareAccountNo(a.p.acc.accountNo, b.p.acc.accountNo)
    )

    let running = broughtForward
    const lines: RegisterLine[] = events.map((e, i) => {
      running += e.event === "open" ? 1 : -1
      const acc = e.p.acc
      return {
        sNo: i + 1,
        event: e.event,
        accountNo: acc.accountNo,
        holderName: acc.holderName,
        openDate: e.p.open,
        closeDate: e.event === "close" ? e.p.close : null,
        subsisting: running,
        remarks: e.event === "open" ? info.openRemark : acc.closeRemark.trim() || info.closeRemark,
        initials: e.event === "open" ? acc.openInitials : acc.closeInitials,
      }
    })
    const opened = events.filter((e) => e.event === "open").length
    const closed = events.length - opened
    const subsisting = list.filter((p) => subsistingOn(p, to)).length
    if (broughtForward === 0 && events.length === 0 && subsisting === 0) continue
    folios.push({ typeKey, typeName: list[0].acc.typeName, lines, broughtForward, opened, closed, subsisting })
  }
  folios.sort((a, b) => compareTypeKey(a.typeKey, b.typeKey) || (a.typeName < b.typeName ? -1 : 1))

  const total = folios.reduce<RegisterCounts>(
    (t, f) => ({
      broughtForward: t.broughtForward + f.broughtForward,
      opened: t.opened + f.opened,
      closed: t.closed + f.closed,
      subsisting: t.subsisting + f.subsisting,
    }),
    { broughtForward: 0, opened: 0, closed: 0, subsisting: 0 }
  )
  return { module, folios, total, exceptions }
}

/** Folios that have lines to print (types with an opening or closure in the period). */
export const foliosWithLines = (r: Pick<RegisterReport, "folios">) => r.folios.filter((f) => f.lines.length > 0)

/** Text of a remark: "MEMBER_REQUEST" → "Member Request"; ordinary text is kept. */
export function remarkText(v: unknown): string {
  const t = String(v ?? "").trim()
  if (!t) return ""
  if (/^[A-Z0-9_]+$/.test(t) && t.includes("_")) {
    return t.toLowerCase().split("_").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")
  }
  return t
}
