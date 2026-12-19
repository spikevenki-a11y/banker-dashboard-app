-- Loans → Loan Collection: a collection updates the repayment schedule and the loan
-- application only when its voucher is verified (FAS → Verify Vouchers).
--
--   Saving a collection   → loan_transaction_details row with posting_status = 'PENDING'
--                           (GL voucher PENDING); schedule and loan application untouched.
--   Voucher verified      → the collection is applied to loan_repayment_schedule_details and
--                           loan_applications in the verification's DB transaction, and
--                           posting_status = 'POSTED' (applied exactly once).
--   Voucher rejected      → posting_status = 'REJECTED'; schedule and loan untouched.
--
-- Existing rows (disbursements, and collections saved before this change, which were
-- applied when they were saved) are 'POSTED' so they are never applied again.

ALTER TABLE public.loan_transaction_details
  ADD COLUMN IF NOT EXISTS posting_status VARCHAR(15) NOT NULL DEFAULT 'POSTED',
  -- the GL batch (gl_batches.batch_id) of the collection's voucher
  ADD COLUMN IF NOT EXISTS gl_batch_id BIGINT,
  -- the instalments the collection was taken against (NULL = all open instalments)
  ADD COLUMN IF NOT EXISTS collection_installments INTEGER[];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_loan_txn_posting_status'
  ) THEN
    ALTER TABLE public.loan_transaction_details
      ADD CONSTRAINT chk_loan_txn_posting_status CHECK (posting_status IN ('PENDING', 'POSTED', 'REJECTED'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_loan_txn_batch
  ON public.loan_transaction_details (branch_id, gl_batch_id);

-- at most one collection awaiting verification per loan
CREATE UNIQUE INDEX IF NOT EXISTS uq_loan_txn_one_pending
  ON public.loan_transaction_details (loan_account_no)
  WHERE posting_status = 'PENDING';
