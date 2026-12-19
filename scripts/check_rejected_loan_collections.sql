-- Read-only check: loan collections whose voucher was REJECTED but which were applied to the
-- loan anyway — collections saved before scripts/106_loan_collection_on_verify.sql updated the
-- repayment schedule and loan_applications.loan_outstanding when they were saved, and
-- rejecting the voucher did not undo that.
--
-- Since scripts/106 a collection is applied only when its voucher is verified, so new
-- rejections never need this. Rows listed here need their schedule / outstanding corrected
-- by hand (nothing is changed by this script).

SELECT t.branch_id,
       t.loan_account_no,
       t.transaction_date,
       t.voucher_no,
       t.credit_principal_amount,
       t.credit_interest_amount,
       to_jsonb(t) ->> 'credit_penal_interest_amount' AS credit_penal_interest_amount,
       to_jsonb(t) ->> 'posting_status'               AS posting_status,
       la.loan_outstanding,
       la.application_status
  FROM loan_transaction_details t
  LEFT JOIN loan_applications la
         ON la.loan_application_id::text = t.loan_account_no AND la.branch_id = t.branch_id
 WHERE t.transaction_type = 'REPAYMENT'
   AND COALESCE(to_jsonb(t) ->> 'posting_status', 'POSTED') = 'POSTED'
   AND EXISTS (SELECT 1 FROM gl_batches b
                WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date
                  AND b.voucher_id = t.voucher_no AND UPPER(TRIM(b.status)) = 'REJECTED')
   AND NOT EXISTS (SELECT 1 FROM gl_batches b
                    WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date
                      AND b.voucher_id = t.voucher_no AND UPPER(TRIM(b.status)) <> 'REJECTED')
 ORDER BY t.branch_id, t.loan_account_no, t.transaction_date;
