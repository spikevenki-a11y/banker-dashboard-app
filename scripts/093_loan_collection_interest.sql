-- Loans → Loan Collection: interest and penal interest worked out from the repayment
-- schedule (lib/loan-collection-dues.ts).
--
-- Each instalment now records what has been collected against it, so a partly paid
-- instalment is not charged again in full, and interest / penal interest already
-- charged up to a date is never charged twice.
--
-- Existing rows start at 0 / NULL: PAID instalments stay fully settled; PENDING and
-- OVERDUE instalments are treated as unpaid (any part-payment collected before this
-- migration was not recorded per instalment).

ALTER TABLE public.loan_repayment_schedule_details
  -- amounts collected against this instalment
  ADD COLUMN IF NOT EXISTS principal_paid           NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS interest_paid            NUMERIC(15,2) NOT NULL DEFAULT 0,
  -- interest charged on the instalment up to interest_calculated_upto (set when a
  -- collection is made during or after the instalment's period). NULL = untouched:
  -- the scheduled interest applies once the instalment falls due.
  ADD COLUMN IF NOT EXISTS interest_charged         NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS interest_calculated_upto DATE,
  -- penal interest charged on the overdue principal up to penal_calculated_upto
  ADD COLUMN IF NOT EXISTS penal_interest_charged   NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS penal_interest_paid      NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS penal_calculated_upto    DATE,
  ADD COLUMN IF NOT EXISTS last_payment_date        DATE;

-- Penal interest collected in a repayment (credited to the scheme's penal interest GL)
ALTER TABLE public.loan_transaction_details
  ADD COLUMN IF NOT EXISTS credit_penal_interest_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00;

CREATE INDEX IF NOT EXISTS idx_loan_schedule_account
  ON public.loan_repayment_schedule_details (loan_account_no, installment_no);
