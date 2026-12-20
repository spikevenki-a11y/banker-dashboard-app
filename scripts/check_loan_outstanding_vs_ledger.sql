-- Read-only: active / overdue loans whose loan_applications.loan_outstanding differs from the
-- principal balance on their ledger (loan_transaction_details.balance_after_transaction of the
-- latest transaction that is applied — not pending verification — and not rejected).
--
-- Since the fix to Verify Vouchers, every verified collection sets loan_outstanding to this
-- ledger balance, so a loan listed here is put right by its next verified collection. Causes:
-- collections verified through bulk verify before it applied loan collections, collections
-- deducted when saved (before scripts/106) and later rejected, an outstanding never recorded.
-- Run after scripts/106_loan_collection_on_verify.sql. Changes nothing.

WITH ledger AS (
  SELECT DISTINCT ON (t.loan_account_no)
         t.loan_account_no, t.balance_after_transaction AS ledger_balance,
         t.transaction_date AS last_txn_date, t.voucher_no AS last_voucher_no
  FROM loan_transaction_details t
  WHERE COALESCE(t.posting_status, 'POSTED') = 'POSTED'
    AND NOT (
      EXISTS (SELECT 1 FROM gl_batches b
              WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date
                AND b.voucher_id = t.voucher_no AND UPPER(TRIM(b.status)) = 'REJECTED')
      AND NOT EXISTS (SELECT 1 FROM gl_batches b
              WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date
                AND b.voucher_id = t.voucher_no AND UPPER(TRIM(b.status)) <> 'REJECTED')
    )
  ORDER BY t.loan_account_no, t.created_at DESC
)
SELECT la.branch_id,
       la.loan_application_id AS loan_account_no,
       la.membership_no,
       la.application_status,
       la.loan_outstanding,
       l.ledger_balance,
       COALESCE(la.loan_outstanding, 0) - COALESCE(l.ledger_balance, 0) AS difference,
       l.last_txn_date,
       l.last_voucher_no,
       EXISTS (SELECT 1 FROM loan_transaction_details p
               WHERE p.loan_account_no = l.loan_account_no AND p.posting_status = 'PENDING') AS has_pending_collection
FROM loan_applications la
JOIN ledger l ON l.loan_account_no = la.loan_application_id::text
WHERE UPPER(la.application_status) IN ('ACTIVE', 'OVERDUE')
  AND la.loan_outstanding IS DISTINCT FROM l.ledger_balance
ORDER BY la.branch_id, la.loan_application_id;
