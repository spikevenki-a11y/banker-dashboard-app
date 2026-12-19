// Financial year helpers (April–March), shared by server routes and client components.
//
// Dates are handled as "YYYY-MM-DD" strings and calculated with UTC calendar arithmetic
// only, so the result never depends on the server's or browser's timezone (a local
// `new Date("2024-04-01")` minus one day can land on the wrong date east/west of UTC).

/** Month (1–12) and day the financial year starts on. */
export const FY_START_MONTH = 4
export const FY_START_DAY = 1

const pad = (n: number, len = 2) => String(n).padStart(len, "0")

/** True for a whole-number year the financial-year helpers accept. */
export function isValidFinancialYear(startYear: unknown): startYear is number {
  return typeof startYear === "number" && Number.isInteger(startYear) && startYear >= 1900 && startYear <= 9998
}

/** "2024–2025" for the financial year starting in 2024. */
export function financialYearLabel(startYear: number): string {
  return `${startYear}–${startYear + 1}`
}

/** "2024-04-01" for the financial year starting in 2024. */
export function financialYearStartDate(startYear: number): string {
  return `${pad(startYear, 4)}-${pad(FY_START_MONTH)}-${pad(FY_START_DAY)}`
}

/** The calendar day before an ISO date: "2024-04-01" → "2024-03-31", "2024-03-01" → "2024-02-29". */
export function previousDay(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!m) throw new Error(`Invalid date: ${isoDate}`)
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1))
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/**
 * Opening Balance Date = Financial Year Start Date − 1 day, i.e. the closing date of
 * the previous financial year. FY 2024–2025 → "2024-03-31".
 */
export function openingBalanceDate(startYear: number): string {
  return previousDay(financialYearStartDate(startYear))
}

/** Start year of the financial year containing an ISO date: "2025-02-10" → 2024. */
export function financialYearOf(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!m) throw new Error(`Invalid date: ${isoDate}`)
  const y = Number(m[1])
  const md = Number(m[2]) * 100 + Number(m[3])
  return md >= FY_START_MONTH * 100 + FY_START_DAY ? y : y - 1
}
