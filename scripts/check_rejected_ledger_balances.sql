-- Bank-level ledger accounts whose balance may be wrong because of rejected vouchers.
-- READ ONLY: only SELECTs. It changes nothing.
--
-- Background: these modules add an entry to the account balance when it is saved. Until the
-- fix in lib/voucher-reject-ledgers.ts, rejecting the voucher (FAS > Verify Vouchers) did
-- not take it out correctly:
--   Other Assets                              taken out in the wrong direction
--   Income, Expenses, Sundry Creditors/Debtors  usually not taken out at all
--   any module                                only one of several entries on one account
--   Income, Expenses                          a typed reference number equal to another
--                                             voucher's batch number: wrong account changed
--
-- Expected balance = opening + every saved entry - rejected entries, where opening is the
-- balance just before the account's first entry (its running balance less its own amount).
-- Pending entries are included, as they are already in the balance.
--
-- How to run: in the Supabase SQL editor, run QUERY 1 and QUERY 2 one at a time (select the
-- query, then Run). Expected result of QUERY 1 when all is well: 0 rows.
--
-- Read the result with care: it is a list to review, not a list of corrections.
--   * "Not explained by rejected vouchers" rows have another cause (a balance edited or
--     imported by hand, or an opening that cannot be worked out).
--   * The opening relies on the first entry's running_balance. It can be wrong if that was
--     changed later, or if the account's first voucher had two entries on that account.
--   * Accounts with no entries are not listed.

-- == QUERY 1: accounts whose balance differs from the expected balance ======================
WITH rejected_vouchers AS (
  SELECT branch_id, batch_id, voucher_id, business_date FROM gl_batches WHERE UPPER(TRIM(status)) = 'REJECTED'
),
accounts AS (
  SELECT 'Other Liabilities'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(ledger_balance, 0) AS balance FROM other_liabilities_master
  UNION ALL
  SELECT 'Other Assets'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(ledger_balance, 0) AS balance FROM other_assets_master
  UNION ALL
  SELECT 'Grants & Subsidies'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(ledger_balance, 0) AS balance FROM grands_and_subsidies_master
  UNION ALL
  SELECT 'Reserve & Fund'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(ledger_balance, 0) AS balance FROM reserve_and_fund_master
  UNION ALL
  SELECT 'Provisions'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(ledger_balance, 0) AS balance FROM provisions_master
  UNION ALL
  SELECT 'Sundry Creditors'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(ledger_balance, 0) AS balance FROM sundry_creditors
  UNION ALL
  SELECT 'Sundry Debtors'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(ledger_balance, 0) AS balance FROM sundry_debitors
  UNION ALL
  SELECT 'Expenses'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(current_balance, 0) AS balance FROM expense_accounts
  UNION ALL
  SELECT 'Income'::text AS module, branch_id::bigint AS branch_id, account_number::text AS account_number, account_name::text AS account_name, COALESCE(current_balance, 0) AS balance FROM income_accounts
),
entries AS (
  SELECT 'Other Liabilities'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement, t.running_balance, NULL::text AS typed_reference
    FROM other_liabilities_transactions t
  UNION ALL
  SELECT 'Other Assets'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement, t.running_balance, NULL::text AS typed_reference
    FROM other_assets_transactions t
  UNION ALL
  SELECT 'Grants & Subsidies'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement, t.running_balance, NULL::text AS typed_reference
    FROM grands_and_subsidies_transactions t
  UNION ALL
  SELECT 'Reserve & Fund'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement, t.running_balance, NULL::text AS typed_reference
    FROM reserve_and_fund_transactions t
  UNION ALL
  SELECT 'Provisions'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement, t.running_balance, NULL::text AS typed_reference
    FROM provisions_transactions t
  UNION ALL
  SELECT 'Sundry Creditors'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement, t.running_balance, NULL::text AS typed_reference
    FROM sundry_creditor_transactions t
  UNION ALL
  SELECT 'Sundry Debtors'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement, t.running_balance, NULL::text AS typed_reference
    FROM sundry_debitors_transactions t
  UNION ALL
  SELECT 'Expenses'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement, t.running_balance, TRIM(t.reference_no) AS typed_reference
    FROM expense_transactions t
  UNION ALL
  SELECT 'Income'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, t.created_at::timestamptz AS created_at, t.id::text AS id,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement, t.running_balance, TRIM(t.reference_no) AS typed_reference
    FROM income_transactions t
),
rejected AS (
  SELECT 'Other Liabilities'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN other_liabilities_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Other Assets'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN other_assets_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Grants & Subsidies'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN grands_and_subsidies_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Reserve & Fund'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN reserve_and_fund_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Provisions'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN provisions_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Sundry Creditors'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN sundry_creditor_transactions t ON t.branch_id = g.branch_id AND t.gl_batch_id = g.batch_id
  UNION ALL
  SELECT 'Sundry Debtors'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN sundry_debitors_transactions t ON t.branch_id = g.branch_id AND t.gl_batch_id = g.batch_id
  UNION ALL
  SELECT 'Expenses'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN expense_transactions t ON t.branch_id = g.branch_id AND t.gl_batch_id = g.batch_id
  UNION ALL
  SELECT 'Income'::text AS module, a.branch_id::bigint AS branch_id, a.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(l.credit_amount, 0) - COALESCE(l.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN gl_batch_lines l ON l.branch_id = g.branch_id AND l.batch_id = g.batch_id
    JOIN income_accounts a ON a.branch_id = l.branch_id AND a.account_number = l.ref_account_id::text AND a.gl_account_code = l.accountcode
),
opening AS (
  SELECT DISTINCT ON (module, branch_id, account_number)
         module, branch_id, account_number, running_balance - movement AS opening_balance
    FROM entries
   ORDER BY module, branch_id, account_number, created_at, id
),
saved AS (
  SELECT e.module, e.branch_id, e.account_number, SUM(e.movement) AS total,
         BOOL_OR(g.batch_id IS NOT NULL) AS typed_reference_match
    FROM entries e
    LEFT JOIN rejected_vouchers g ON g.branch_id = e.branch_id AND g.batch_id::text = e.typed_reference
   GROUP BY e.module, e.branch_id, e.account_number
),
taken_out AS (
  SELECT module, branch_id, account_number, SUM(movement) AS total, COUNT(*) AS entries,
         STRING_AGG(DISTINCT batch_id::text, ', ') AS batches
    FROM rejected
   GROUP BY module, branch_id, account_number
),
compared AS (
  SELECT a.module, a.branch_id, a.account_number, a.account_name, o.opening_balance,
         s.total AS saved_total, COALESCE(r.total, 0) AS rejected_total, COALESCE(r.entries, 0) AS rejected_entries,
         r.batches, s.typed_reference_match, a.balance,
         o.opening_balance + s.total - COALESCE(r.total, 0) AS expected_balance
    FROM accounts a
    JOIN opening o USING (module, branch_id, account_number)
    JOIN saved s USING (module, branch_id, account_number)
    LEFT JOIN taken_out r USING (module, branch_id, account_number)
)
SELECT module, branch_id, account_number, account_name,
       balance                    AS current_balance,
       expected_balance,
       balance - expected_balance AS difference,
       rejected_entries,
       rejected_total,
       batches                    AS rejected_batches,
       CASE
         WHEN expected_balance IS NULL THEN 'Opening balance not known: check by hand'
         WHEN rejected_entries > 0 AND balance - expected_balance = rejected_total THEN 'Rejected entries were not taken out'
         WHEN rejected_entries > 0 AND balance - expected_balance = 2 * rejected_total THEN 'Rejected entries were taken out in the wrong direction'
         WHEN typed_reference_match THEN 'A typed reference number matches a rejected batch: check by hand'
         WHEN rejected_entries > 0 THEN 'Rejected entries were only partly taken out, or there is another cause: check by hand'
         ELSE 'Not explained by rejected vouchers: check by hand'
       END                        AS likely_cause
  FROM compared
 WHERE balance IS DISTINCT FROM expected_balance
 ORDER BY module, branch_id, account_number;

-- == QUERY 2: the rejected entries, to compare with the vouchers ===========================
-- amount: what saving the entry added to the balance (negative = reduced it)
WITH rejected_vouchers AS (
  SELECT branch_id, batch_id, voucher_id, business_date FROM gl_batches WHERE UPPER(TRIM(status)) = 'REJECTED'
),
rejected AS (
  SELECT 'Other Liabilities'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN other_liabilities_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Other Assets'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN other_assets_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Grants & Subsidies'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN grands_and_subsidies_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Reserve & Fund'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN reserve_and_fund_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Provisions'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN provisions_transactions t ON t.branch_id = g.branch_id AND t.reference_no = g.batch_id::text
  UNION ALL
  SELECT 'Sundry Creditors'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.credit_amount, 0) - COALESCE(t.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN sundry_creditor_transactions t ON t.branch_id = g.branch_id AND t.gl_batch_id = g.batch_id
  UNION ALL
  SELECT 'Sundry Debtors'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN sundry_debitors_transactions t ON t.branch_id = g.branch_id AND t.gl_batch_id = g.batch_id
  UNION ALL
  SELECT 'Expenses'::text AS module, t.branch_id::bigint AS branch_id, t.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(t.debit_amount, 0) - COALESCE(t.credit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN expense_transactions t ON t.branch_id = g.branch_id AND t.gl_batch_id = g.batch_id
  UNION ALL
  SELECT 'Income'::text AS module, a.branch_id::bigint AS branch_id, a.account_number::text AS account_number, g.batch_id::bigint AS batch_id, g.voucher_id, g.business_date,
         COALESCE(l.credit_amount, 0) - COALESCE(l.debit_amount, 0) AS movement
    FROM rejected_vouchers g
    JOIN gl_batch_lines l ON l.branch_id = g.branch_id AND l.batch_id = g.batch_id
    JOIN income_accounts a ON a.branch_id = l.branch_id AND a.account_number = l.ref_account_id::text AND a.gl_account_code = l.accountcode
)
SELECT module, branch_id, account_number, batch_id, voucher_id AS voucher_no,
       TO_CHAR(business_date, 'DD-MM-YYYY') AS business_date, movement AS amount
  FROM rejected
 ORDER BY module, branch_id, account_number, rejected.business_date, batch_id;
