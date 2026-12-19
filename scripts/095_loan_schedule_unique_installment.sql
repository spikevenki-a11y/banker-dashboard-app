-- Loans → Loan Collection → Generate Repayment Schedule.
--
-- One repayment schedule row per loan account and instalment number, so a schedule can
-- never be saved twice. The generate API already locks the loan and plans changes per
-- instalment; this index is the database-level guarantee.
--
-- Skipped (with a notice) when duplicates already exist: list them with the query below,
-- open each loan in Loan Collection and click Generate Repayment — it removes duplicate
-- copies that have no collections — then run this script again.
--
--   SELECT loan_account_no, installment_no, COUNT(*)
--   FROM public.loan_repayment_schedule_details
--   GROUP BY loan_account_no, installment_no HAVING COUNT(*) > 1;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.loan_repayment_schedule_details
    GROUP BY loan_account_no, installment_no
    HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'Duplicate repayment schedule rows exist; unique index not created (see the comment in this script).';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_loan_schedule_account_installment
      ON public.loan_repayment_schedule_details (loan_account_no, installment_no);
  END IF;
END $$;
