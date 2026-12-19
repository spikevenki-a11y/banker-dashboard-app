// Verification status of a transaction, from the status of its GL voucher (gl_batches.status),
// as set by FAS → Verify Vouchers: PENDING until a checker approves (COMPLETED; older data
// APPROVED / PASSED / POSTED) or rejects (REJECTED) it. Display only — nothing here changes
// the verification workflow.

/** Voucher statuses that count as verified (same set as the Day Book / Cash Book). */
export const VERIFIED_VOUCHER_STATUSES = ["COMPLETED", "APPROVED", "PASSED", "POSTED"] as const

export type VoucherVerification = "VERIFIED" | "NOT_VERIFIED" | "REJECTED" | "NO_VOUCHER"

/** VERIFIED, NOT_VERIFIED (pending), REJECTED, or NO_VOUCHER when no voucher was found. */
export function voucherVerification(status: string | null | undefined): VoucherVerification {
  const s = String(status ?? "").trim().toUpperCase()
  if (!s) return "NO_VOUCHER"
  if ((VERIFIED_VOUCHER_STATUSES as readonly string[]).includes(s)) return "VERIFIED"
  if (s === "REJECTED") return "REJECTED"
  return "NOT_VERIFIED"
}

export const VOUCHER_VERIFICATION_LABEL: Record<VoucherVerification, string> = {
  VERIFIED: "Verified",
  NOT_VERIFIED: "Not Verified",
  REJECTED: "Rejected",
  NO_VOUCHER: "No Voucher",
}
