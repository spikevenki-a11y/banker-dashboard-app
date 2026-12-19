// Rejected loan transactions (loan_transaction_details): kept in the table for audit, but
// never shown in Loan Collection's Transaction History and never counted in a balance,
// total or report.
//
// A loan transaction is rejected when
//   • its posting_status is REJECTED (collections saved since scripts/106: the voucher was
//     rejected in FAS → Verify Vouchers), or
//   • its GL voucher was rejected (gl_batches.status REJECTED) and no other voucher with the
//     same number on that date and branch was not — covers rows from before scripts/106.
// The voucher is matched as everywhere else: branch, business date = transaction date,
// voucher number (see the Proforma 9 / 26 ledgers).
//
// posting_status is read through to_jsonb so the SQL also runs before scripts/106.

const voucherMatch = (t: string) =>
  `b.branch_id = ${t}.branch_id AND b.business_date = ${t}.transaction_date AND b.voucher_id = ${t}.voucher_no`

/** SQL condition: the loan transaction aliased `t` was rejected. */
export function loanTxnRejectedSql(t: string) {
  return `(COALESCE(to_jsonb(${t}) ->> 'posting_status', '') = 'REJECTED'
    OR (EXISTS (SELECT 1 FROM gl_batches b WHERE ${voucherMatch(t)} AND UPPER(TRIM(b.status)) = 'REJECTED')
        AND NOT EXISTS (SELECT 1 FROM gl_batches b WHERE ${voucherMatch(t)} AND UPPER(TRIM(b.status)) <> 'REJECTED')))`
}

/** SQL condition: the loan transaction aliased `t` was not rejected (pending, verified, or no voucher). */
export function loanTxnNotRejectedSql(t: string) {
  return `NOT ${loanTxnRejectedSql(t)}`
}

/**
 * SQL condition: the transaction counts in the loan's ledger balance — not rejected, and
 * (since scripts/106) applied to the loan, i.e. not a collection awaiting verification.
 */
export function loanTxnInBalanceSql(t: string) {
  return `(${loanTxnNotRejectedSql(t)} AND COALESCE(to_jsonb(${t}) ->> 'posting_status', 'POSTED') = 'POSTED')`
}
