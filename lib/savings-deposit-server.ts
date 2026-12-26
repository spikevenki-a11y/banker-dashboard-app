import "server-only"
import type { Pool, PoolClient } from "pg"
import { toPaise, type Paise } from "@/lib/money"

type Queryable = Pool | PoolClient

/** Transaction / voucher statuses that mean the deposit did not happen. */
const UNDONE_STATUSES = ["REJECTED", "CANCELLED", "REVERSED"]

/**
 * A member's CASH deposits on one business date in one branch: savings accounts
 * (savings_transactions) and FD/RD accounts (deposit_transactions), credits with
 * transaction_type DEPOSIT and voucher_type CASH. Pending (not yet verified) deposits
 * count; rejected, cancelled or reversed ones — on the row or on its GL voucher — do not.
 * membership_no is BIGINT / NUMERIC / TEXT across these tables, so it is compared as text.
 */
export async function memberCashDepositsOn(
  db: Queryable,
  opts: { branchId: string; membershipNo: string; businessDate: string }
): Promise<Paise> {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(x.amount), 0)::text AS total FROM (
       SELECT st.credit_amount AS amount
         FROM savings_transactions st
         JOIN savings_accounts sa
           ON sa.account_number::text = st.account_number::text AND sa.branch_id = st.branch_id
         LEFT JOIN gl_batches gb ON gb.branch_id = st.branch_id AND gb.batch_id = st.gl_batch_id
        WHERE st.branch_id = $1
          AND sa.membership_no::text = $2
          AND st.transaction_date = $3::date
          AND UPPER(TRIM(st.transaction_type)) = 'DEPOSIT'
          AND UPPER(TRIM(st.voucher_type)) = 'CASH'
          AND UPPER(TRIM(COALESCE(st.status, ''))) <> ALL($4::text[])
          AND UPPER(TRIM(COALESCE(gb.status, ''))) <> ALL($4::text[])
       UNION ALL
       SELECT dt.credit_amount
         FROM deposit_transactions dt
         JOIN deposit_account da
           ON da.accountnumber::text = dt.accountnumber::text AND da.branch_id = dt.branch_id
         LEFT JOIN gl_batches gb ON gb.branch_id = dt.branch_id AND gb.batch_id = dt.gl_batch_id
        WHERE dt.branch_id = $1
          AND da.membership_no::text = $2
          AND dt.transaction_date = $3::date
          AND UPPER(TRIM(dt.transaction_type)) = 'DEPOSIT'
          AND UPPER(TRIM(dt.voucher_type)) = 'CASH'
          AND UPPER(TRIM(COALESCE(dt.status, ''))) <> ALL($4::text[])
          AND UPPER(TRIM(COALESCE(gb.status, ''))) <> ALL($4::text[])
     ) x`,
    [opts.branchId, String(opts.membershipNo).trim(), opts.businessDate, UNDONE_STATUSES]
  )
  return toPaise(rows[0]?.total ?? "0")
}

/** The member's PAN on file (active KYC row first), upper case, or "" when none. */
export async function memberPanOnFile(db: Queryable, customerCode: string): Promise<string> {
  const { rows } = await db.query(
    `SELECT UPPER(TRIM(pan_no)) AS pan_no
       FROM customer_kycdetails
      WHERE customer_code = $1 AND NULLIF(TRIM(pan_no), '') IS NOT NULL
      ORDER BY is_active DESC NULLS LAST, updated_at DESC NULLS LAST
      LIMIT 1`,
    [customerCode]
  )
  return rows[0]?.pan_no ?? ""
}
