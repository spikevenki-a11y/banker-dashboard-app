// Appraiser charge on loan disbursement applies only to loans secured by Gold.
// Shared by the Loan Disbursement page and POST /api/loans/disbursement so both
// apply the same rule. Pure: no DB, no Next APIs.

// loan_securities.security_type_id for Gold (see lib/loan-security-value.ts); the
// disbursement routes test for it in SQL as is_gold_security
export const GOLD_SECURITY_TYPE_ID = 6

export const APPRAISER_CHARGE_GOLD_ONLY_MESSAGE = "Appraiser charge applies only to loans secured by Gold"

// The charge applies only when the loan scheme allows it AND the loan has a Gold security.
export function appraiserChargeApplies(schemeAllowed: unknown, isGoldSecurity: unknown): boolean {
  return schemeAllowed === true && isGoldSecurity === true
}
