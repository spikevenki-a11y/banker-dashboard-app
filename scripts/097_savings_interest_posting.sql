-- Savings Management → Interest Calculation → Save and Post Interest
-- (run after 096_savings_interest_calculations.sql)
--
-- Save now posts the reviewed calculation: one PENDING TRANSFER voucher per run
--   Dr  scheme's Interest Paid GL (savings_schemes.interest_paid_gl_account)  total interest
--   Cr  scheme's Savings GL, one line per account (ref_account_id = account)  each account's interest
-- plus one PENDING 'INTEREST' savings transaction per account (value_date = period end).
-- Balances and GL balances are updated by the existing voucher verification
-- (FAS → Verify Vouchers), exactly as for every other savings transaction.
--
-- This script records the voucher on the run, the GL accounts on each line, and
-- protects posted calculations from modification or deletion.

ALTER TABLE savings_interest_calc_runs
  ADD COLUMN IF NOT EXISTS gl_batch_id   BIGINT,
  ADD COLUMN IF NOT EXISTS voucher_no    INT,
  ADD COLUMN IF NOT EXISTS voucher_type  VARCHAR(20),
  ADD COLUMN IF NOT EXISTS posted_by     UUID,
  ADD COLUMN IF NOT EXISTS posted_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS total_debit   NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS total_credit  NUMERIC(14,2);

-- One run per voucher: a voucher can never be generated twice for a run
CREATE UNIQUE INDEX IF NOT EXISTS uq_sav_int_runs_batch
  ON savings_interest_calc_runs (branch_id, gl_batch_id)
  WHERE gl_batch_id IS NOT NULL;

ALTER TABLE savings_interest_calc_lines
  ADD COLUMN IF NOT EXISTS savings_gl_account        BIGINT,
  ADD COLUMN IF NOT EXISTS interest_paid_gl_account  BIGINT;

-- Posted interest is part of the books: lines and runs are never deleted, and a POSTED
-- line's amounts, account, period and transaction link cannot change. (Its status may
-- still move to CANCELLED, which the API allows only when the voucher was rejected.)
-- One function per table: PL/pgSQL resolves every OLD.<column> it evaluates.
CREATE OR REPLACE FUNCTION protect_savings_interest_calc_lines() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Savings interest calculations are kept for audit and cannot be deleted';
  END IF;
  IF OLD.status = 'POSTED' AND (
       NEW.account_number  IS DISTINCT FROM OLD.account_number
    OR NEW.interest_amount IS DISTINCT FROM OLD.interest_amount
    OR NEW.raw_interest    IS DISTINCT FROM OLD.raw_interest
    OR NEW.from_date       IS DISTINCT FROM OLD.from_date
    OR NEW.to_date         IS DISTINCT FROM OLD.to_date
    OR NEW.posted_txn_id   IS DISTINCT FROM OLD.posted_txn_id
    OR NEW.run_id          IS DISTINCT FROM OLD.run_id
    OR NEW.status NOT IN ('POSTED', 'CANCELLED')
  ) THEN
    RAISE EXCEPTION 'Posted savings interest (line %) cannot be modified', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION protect_savings_interest_calc_runs() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Savings interest calculations are kept for audit and cannot be deleted';
  END IF;
  IF OLD.gl_batch_id IS NOT NULL AND (
       NEW.gl_batch_id    IS DISTINCT FROM OLD.gl_batch_id
    OR NEW.voucher_no     IS DISTINCT FROM OLD.voucher_no
    OR NEW.total_interest IS DISTINCT FROM OLD.total_interest
    OR NEW.period_from    IS DISTINCT FROM OLD.period_from
    OR NEW.period_to      IS DISTINCT FROM OLD.period_to
  ) THEN
    RAISE EXCEPTION 'Posted savings interest run % cannot be modified', OLD.run_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_sav_int_lines ON savings_interest_calc_lines;
CREATE TRIGGER trg_protect_sav_int_lines
  BEFORE UPDATE OR DELETE ON savings_interest_calc_lines
  FOR EACH ROW EXECUTE FUNCTION protect_savings_interest_calc_lines();

DROP TRIGGER IF EXISTS trg_protect_sav_int_runs ON savings_interest_calc_runs;
CREATE TRIGGER trg_protect_sav_int_runs
  BEFORE UPDATE OR DELETE ON savings_interest_calc_runs
  FOR EACH ROW EXECUTE FUNCTION protect_savings_interest_calc_runs();
