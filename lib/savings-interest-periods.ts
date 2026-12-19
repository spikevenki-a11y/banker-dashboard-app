// Interest periods for Savings → Interest Calculation, aligned to the financial year
// (April–March, see lib/financial-year) and to the scheme's interest_frequency:
//   MONTHLY      each calendar month
//   QUARTERLY    Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar
//   HALF_YEARLY  Apr–Sep, Oct–Mar
//   YEARLY       Apr–Mar
// Shared by the page (period picker) and the API (validation), so both agree.
// Dates are "YYYY-MM-DD" strings handled with UTC calendar arithmetic only.

import { FY_START_MONTH } from "@/lib/financial-year"

export const SAVINGS_INTEREST_FREQUENCIES = ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"] as const
export type SavingsInterestFrequency = (typeof SAVINGS_INTEREST_FREQUENCIES)[number]

const MONTHS_PER_PERIOD: Record<SavingsInterestFrequency, number> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  HALF_YEARLY: 6,
  YEARLY: 12,
}

export const FREQUENCY_LABELS: Record<SavingsInterestFrequency, string> = {
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  HALF_YEARLY: "Half-yearly",
  YEARLY: "Yearly",
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const pad = (n: number, len = 2) => String(n).padStart(len, "0")

export type InterestPeriod = { from: string; to: string; label: string }

export function normaliseFrequency(value: unknown): SavingsInterestFrequency | null {
  const v = String(value ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_")
  const aliased = v === "HALFYEARLY" ? "HALF_YEARLY" : v === "ANNUAL" || v === "ANNUALLY" ? "YEARLY" : v
  return (SAVINGS_INTEREST_FREQUENCIES as readonly string[]).includes(aliased) ? (aliased as SavingsInterestFrequency) : null
}

// Month index counted from the FY start: (year, month 1–12) ↔ serial
const serial = (y: number, m: number) => y * 12 + (m - 1)
const fromSerial = (s: number) => ({ y: Math.floor(s / 12), m: (s % 12) + 1 })
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

function periodAt(startSerial: number, months: number): InterestPeriod {
  const a = fromSerial(startSerial)
  const b = fromSerial(startSerial + months - 1)
  const from = `${pad(a.y, 4)}-${pad(a.m)}-01`
  const to = `${pad(b.y, 4)}-${pad(b.m)}-${pad(lastDay(b.y, b.m))}`
  const label =
    months === 1
      ? `${MONTH_NAMES[a.m - 1]} ${a.y}`
      : `${MONTH_NAMES[a.m - 1]} ${a.y} – ${MONTH_NAMES[b.m - 1]} ${b.y}`
  return { from, to, label }
}

/** The period of this frequency that contains `date`. */
export function periodContaining(frequency: SavingsInterestFrequency, date: string): InterestPeriod {
  const months = MONTHS_PER_PERIOD[frequency]
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7))
  const offset = (serial(y, m) - serial(0, FY_START_MONTH)) % months
  return periodAt(serial(y, m) - offset, months)
}

/**
 * Completed periods of this frequency that end on or before `businessDate`,
 * most recent first.
 */
export function recentPeriods(frequency: SavingsInterestFrequency, businessDate: string, count = 8): InterestPeriod[] {
  const months = MONTHS_PER_PERIOD[frequency]
  let p = periodContaining(frequency, businessDate)
  if (p.to > businessDate) p = periodContaining(frequency, previousMonthEnd(p.from))
  const out: InterestPeriod[] = []
  for (let i = 0; i < count; i++) {
    out.push(p)
    const y = Number(p.from.slice(0, 4))
    const m = Number(p.from.slice(5, 7))
    p = periodAt(serial(y, m) - months, months)
  }
  return out
}

/** True when from/to is exactly one period of this frequency. */
export function isPeriodOf(frequency: SavingsInterestFrequency, from: string, to: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return false
  const p = periodContaining(frequency, from)
  return p.from === from && p.to === to
}

function previousMonthEnd(firstOfMonth: string): string {
  const y = Number(firstOfMonth.slice(0, 4))
  const m = Number(firstOfMonth.slice(5, 7))
  const s = fromSerial(serial(y, m) - 1)
  return `${pad(s.y, 4)}-${pad(s.m)}-${pad(lastDay(s.y, s.m))}`
}
