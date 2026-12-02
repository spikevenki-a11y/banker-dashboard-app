import type { PoolClient } from "pg"

/**
 * Savings account closure (Savings Management › Close Account).
 *
 * Posting a closure writes a PENDING `CLOSURE` row to savings_transactions (and an
 * `INTEREST` row when accrued interest is paid out) in a GL batch. The account itself
 * is only zeroed and marked CLOSED when that batch is approved
 * (see closeSavingsAccountsForApprovedBatch); a rejection needs no reversal.
 */

/** Status written to savings_accounts.account_status when a closure is approved. */
export const SAVINGS_CLOSED_STATUS = "CLOSED"

/**
 * True while the account has a closure voucher waiting for verification. No other
 * transaction may be posted to it in that window: approval would set the balance from
 * a running balance computed before the closure.
 */
export async function hasPendingSavingsClosure(
  client: PoolClient,
  accountNumber: string,
  branchId: string | number
): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT 1 FROM savings_transactions
      WHERE account_number = $1 AND branch_id = $2
        AND transaction_type = 'CLOSURE' AND status = 'PENDING'
      LIMIT 1`,
    [accountNumber, branchId]
  )
  return rows.length > 0
}

export const PENDING_CLOSURE_MESSAGE = (accountNumber: string) =>
  `Savings account ${accountNumber} has a closure pending verification. No further transactions can be posted to it.`

/**
 * Run on APPROVE, after the batch's savings_transactions are COMPLETED and balances
 * are set from their running balances: every account closed by this batch is zeroed,
 * marked CLOSED and stamped with the closure date (also as the interest-calculated
 * date); its accrued interest is cleared (paid out by the INTEREST row, or forfeited)
 * and its accrual rows marked posted.
 */
export async function closeSavingsAccountsForApprovedBatch(
  client: PoolClient,
  batchId: number | string,
  branchId: string | number
): Promise<void> {
  const { rows: closed } = await client.query(
    `UPDATE savings_accounts sa
        SET available_balance = 0, clear_balance = 0, unclear_balance = 0,
            accrued_interest_balance = 0,
            last_interest_calculated_date = st.transaction_date,
            account_status = $3,
            account_closed_date = st.transaction_date,
            updated_at = NOW()
       FROM savings_transactions st
      WHERE st.gl_batch_id = $1 AND st.branch_id = $2
        AND st.transaction_type = 'CLOSURE' AND st.status = 'COMPLETED'
        AND sa.account_number = st.account_number AND sa.branch_id = st.branch_id
      RETURNING sa.account_number`,
    [batchId, branchId, SAVINGS_CLOSED_STATUS]
  )
  if (closed.length === 0) return

  await client.query(
    `UPDATE savings_interest_accrual
        SET is_posted = true
      WHERE branch_id = $1 AND account_number = ANY($2::varchar[]) AND is_posted = false`,
    [branchId, closed.map((r) => r.account_number)]
  )
}
