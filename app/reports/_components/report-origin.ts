/**
 * Module Reports pages (e.g. Savings › Reports) open the shared report screens under
 * /reports with `from=<module>`. The report screen's Back button then returns to that
 * module's Reports page instead of the main /reports page.
 *
 * Only the keys listed here are honoured, so `from` can never send Back to an
 * arbitrary URL.
 */
export const REPORT_ORIGINS = {
  savings: "/savings/reports",
  members: "/members/reports",
  deposits: "/fixed-deposits/reports",
  loans: "/loans/reports",
  lockers: "/lockers/reports",
  "fixed-assets": "/bank-level/fixed-assets/reports",
  borrowings: "/bank-level/borrowings/reports",
  "bank-level": "/bank-level/reports",
  fas: "/fas/reports",
  bot: "/report-bot",
  "claude-bot": "/claude-bot",
} as const

export type ReportOrigin = keyof typeof REPORT_ORIGINS

/** Where a report screen's Back button goes, given its `from` query value. */
export function reportBackHref(from: string | null | undefined): string {
  return (from && REPORT_ORIGINS[from as ReportOrigin]) || "/reports"
}

/** Link to a report screen that returns to `origin`'s Reports page on Back. */
export function reportHref(path: string, origin: ReportOrigin, params: Record<string, string> = {}): string {
  const qs = new URLSearchParams({ ...params, from: origin })
  return `${path}?${qs}`
}
