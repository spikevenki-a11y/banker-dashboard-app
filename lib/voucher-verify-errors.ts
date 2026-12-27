// Reason shown to the checker when a voucher cannot be verified (pure; unit-tested).
//
// Business rules throw plain Errors whose message is written for staff (e.g. "checker
// cannot be the same as maker", insufficient share balance, loan collection problems) —
// those are shown as they are. PostgreSQL errors carry a SQLSTATE `code`; their raw
// message can contain SQL or table details, so they are turned into a plain reason.

interface PgLikeError {
  code: string
  severity?: string
  constraint?: string
  table?: string
}

/** A PostgreSQL error from `pg` (has a 5-character SQLSTATE code and a severity). */
export function isDatabaseError(e: unknown): e is PgLikeError {
  if (!e || typeof e !== "object") return false
  const err = e as Record<string, unknown>
  return typeof err.code === "string" && /^[0-9A-Z]{5}$/.test(err.code) && typeof err.severity === "string"
}

const DB_REASONS: Record<string, string> = {
  "23514": "A record in this voucher breaks a data rule",
  "23505": "This voucher would create a duplicate record",
  "23503": "This voucher refers to a record that does not exist",
  "23502": "A required value is missing in this voucher's records",
  "22003": "An amount in this voucher is too large",
  "40P01": "Another user was updating the same records. Please try again",
  "40001": "Another user was updating the same records. Please try again",
  "55P03": "The records are locked by another user. Please try again",
  "57014": "Verification took too long and was stopped. Please try again",
}

export const UNKNOWN_VERIFY_REASON = "Unexpected error while verifying this voucher. Please contact support."

/** The reason to show for a voucher that failed to verify. */
export function verifyFailureReason(e: unknown): string {
  if (isDatabaseError(e)) {
    const base = DB_REASONS[e.code]
    if (!base) return UNKNOWN_VERIFY_REASON
    // The rule name helps support find which check failed; it holds no customer data
    return e.code.startsWith("23") && e.constraint ? `${base} (rule: ${e.constraint}).` : `${base}.`
  }
  if (e instanceof Error && e.message.trim()) return e.message.trim()
  return UNKNOWN_VERIFY_REASON
}
