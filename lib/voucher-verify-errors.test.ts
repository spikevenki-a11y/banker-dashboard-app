import { describe, expect, it } from "vitest"
import { isDatabaseError, UNKNOWN_VERIFY_REASON, verifyFailureReason } from "./voucher-verify-errors"

const pgError = (code: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`new row for relation "savings_accounts" violates ... SELECT secret`), {
    code,
    severity: "ERROR",
    ...extra,
  })

describe("verifyFailureReason", () => {
  it("shows business rule messages as they are", () => {
    expect(verifyFailureReason(new Error("Batch #12: checker cannot be the same as maker"))).toBe(
      "Batch #12: checker cannot be the same as maker",
    )
  })

  it("never shows the raw database message", () => {
    for (const code of ["23514", "23505", "40P01", "XX000", "42703"]) {
      expect(verifyFailureReason(pgError(code))).not.toMatch(/relation|SELECT/)
    }
  })

  it("explains a broken data rule with the rule name", () => {
    expect(verifyFailureReason(pgError("23514", { constraint: "savings_accounts_balance_check" }))).toBe(
      "A record in this voucher breaks a data rule (rule: savings_accounts_balance_check).",
    )
  })

  it("asks to retry on lock conflicts", () => {
    expect(verifyFailureReason(pgError("40P01"))).toBe("Another user was updating the same records. Please try again.")
  })

  it("falls back for unknown database errors and empty errors", () => {
    expect(verifyFailureReason(pgError("42703"))).toBe(UNKNOWN_VERIFY_REASON)
    expect(verifyFailureReason(new Error("  "))).toBe(UNKNOWN_VERIFY_REASON)
    expect(verifyFailureReason("oops")).toBe(UNKNOWN_VERIFY_REASON)
    expect(verifyFailureReason(null)).toBe(UNKNOWN_VERIFY_REASON)
  })

  it("an Error with a code but no severity is not a database error", () => {
    const e = Object.assign(new Error("Insufficient shares for member"), { code: "INSUFFICIENT" })
    expect(isDatabaseError(e)).toBe(false)
    expect(verifyFailureReason(e)).toBe("Insufficient shares for member")
  })
})
