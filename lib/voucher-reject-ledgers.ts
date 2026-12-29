// Rejecting a voucher (FAS → Verify Vouchers, single and bulk): takes its entries back out of
// the bank-level ledger account balances.
//
// These modules add each entry to the account balance when it is saved, not when the voucher
// is verified, so a rejection has to undo exactly what was added:
//   • on the module's own balance side: expenses, other assets and sundry debtors grow on a
//     debit, the others on a credit;
//   • for every entry of the voucher, including several on the same account;
//   • only for this voucher. Entries are found by batch id. income_transactions has none, and
//     its date is typed by the user, so income is taken from the voucher's GL lines, which
//     hold the same amount against the income account number.

export type LedgerModule = {
  txnTable: string
  accountsTable: string
  balanceColumn: "ledger_balance" | "current_balance"
  increasesOn: "CREDIT" | "DEBIT"
  /** gl_batch_id column, batch id kept as text in reference_no, or the voucher's GL lines */
  linkedBy: "GL_BATCH_ID" | "REFERENCE_NO" | "GL_LINES"
}

export const REJECT_LEDGER_MODULES: readonly LedgerModule[] = [
  { txnTable: "other_liabilities_transactions", accountsTable: "other_liabilities_master", balanceColumn: "ledger_balance", increasesOn: "CREDIT", linkedBy: "REFERENCE_NO" },
  { txnTable: "other_assets_transactions", accountsTable: "other_assets_master", balanceColumn: "ledger_balance", increasesOn: "DEBIT", linkedBy: "REFERENCE_NO" },
  { txnTable: "grands_and_subsidies_transactions", accountsTable: "grands_and_subsidies_master", balanceColumn: "ledger_balance", increasesOn: "CREDIT", linkedBy: "REFERENCE_NO" },
  { txnTable: "reserve_and_fund_transactions", accountsTable: "reserve_and_fund_master", balanceColumn: "ledger_balance", increasesOn: "CREDIT", linkedBy: "REFERENCE_NO" },
  { txnTable: "provisions_transactions", accountsTable: "provisions_master", balanceColumn: "ledger_balance", increasesOn: "CREDIT", linkedBy: "REFERENCE_NO" },
  { txnTable: "sundry_creditor_transactions", accountsTable: "sundry_creditors", balanceColumn: "ledger_balance", increasesOn: "CREDIT", linkedBy: "GL_BATCH_ID" },
  { txnTable: "sundry_debitors_transactions", accountsTable: "sundry_debitors", balanceColumn: "ledger_balance", increasesOn: "DEBIT", linkedBy: "GL_BATCH_ID" },
  { txnTable: "expense_transactions", accountsTable: "expense_accounts", balanceColumn: "current_balance", increasesOn: "DEBIT", linkedBy: "GL_BATCH_ID" },
  { txnTable: "income_transactions", accountsTable: "income_accounts", balanceColumn: "current_balance", increasesOn: "CREDIT", linkedBy: "GL_LINES" },
]

/** $1 = branch, $2 = batch id. The arithmetic is exact (NUMERIC). */
export function reverseLedgerSql(m: LedgerModule): string {
  const [up, down] = m.increasesOn === "CREDIT" ? ["credit", "debit"] : ["debit", "credit"]
  const added = (alias: string) => `SUM(COALESCE(${alias}.${up}_amount, 0) - COALESCE(${alias}.${down}_amount, 0)) AS added`

  // One row per account, so an account with several entries is reversed for all of them
  const entries =
    m.linkedBy === "GL_LINES"
      ? `SELECT a.account_number, ${added("l")}
           FROM gl_batch_lines l
           JOIN ${m.accountsTable} a
             ON a.branch_id = l.branch_id AND a.account_number = l.ref_account_id::text AND a.gl_account_code = l.accountcode
          WHERE l.branch_id = $1::bigint AND l.batch_id = $2::bigint
          GROUP BY a.account_number`
      : `SELECT t.account_number, ${added("t")}
           FROM ${m.txnTable} t
          WHERE t.branch_id = $1::bigint
            AND ${m.linkedBy === "GL_BATCH_ID" ? "t.gl_batch_id = $2::bigint" : "t.reference_no = ($2::bigint)::text"}
          GROUP BY t.account_number`

  return `UPDATE ${m.accountsTable} m
             SET ${m.balanceColumn} = COALESCE(m.${m.balanceColumn}, 0) - e.added
            FROM (${entries}) e
           WHERE m.branch_id = $1::bigint AND m.account_number = e.account_number`
}

type Queryable = { query: (text: string, values?: unknown[]) => Promise<unknown> }

/** Must run inside the rejection's transaction, once, while the voucher is still being rejected. */
export async function reverseLedgerBalancesOnReject(
  client: Queryable,
  voucher: { branchId: number | string; batchId: number | string }
) {
  for (const m of REJECT_LEDGER_MODULES) {
    await client.query(reverseLedgerSql(m), [voucher.branchId, voucher.batchId])
  }
}
