// Query-string parsing shared by the Audit module APIs (/api/audit/*).

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
export const AUDIT_DEFAULT_LIMIT = 500
export const AUDIT_MAX_LIMIT = 2000
export const AUDIT_MAX_RANGE_DAYS = 366

function isValidDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

function isoDaysAgo(days: number, from = new Date()): string {
  const d = new Date(from)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

export type AuditRange = { from: string; to: string; limit: number }

/**
 * Reads ?from=YYYY-MM-DD&to=YYYY-MM-DD&limit=N. Defaults to the last 30 days.
 * Returns an error message instead when the input is invalid.
 */
export function parseAuditRange(params: URLSearchParams, today = new Date()): AuditRange | { error: string } {
  const to = params.get("to") || today.toISOString().slice(0, 10)
  const from = params.get("from") || isoDaysAgo(30, new Date(`${to}T00:00:00Z`))
  if (!isValidDate(from) || !isValidDate(to)) return { error: "from and to must be dates (YYYY-MM-DD)" }
  if (from > to) return { error: "from must be on or before to" }
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000
  if (days > AUDIT_MAX_RANGE_DAYS) return { error: `The date range can be at most ${AUDIT_MAX_RANGE_DAYS} days` }

  const rawLimit = Number(params.get("limit") || AUDIT_DEFAULT_LIMIT)
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, AUDIT_MAX_LIMIT) : AUDIT_DEFAULT_LIMIT
  return { from, to, limit }
}
