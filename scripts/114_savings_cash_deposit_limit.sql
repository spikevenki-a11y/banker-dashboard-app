-- =========================================================
-- SAVINGS DEPOSIT — CASH LIMIT PER TRANSACTION (KAN-260)
-- Savings → Deposit checks one cash deposit against the account's scheme.
-- (run BEFORE deploying the code that uses it)
--
-- savings_schemes.max_cash_deposit_per_txn: the largest amount one CASH deposit into
-- an account of this scheme may be. NULL or 0 = no cash limit (the default, so
-- nothing changes until a limit is set). Transfer deposits are not affected; they
-- stay under the existing maximum_deposit.
--
-- Indexes: the Savings Deposit PAN check sums a member's cash deposits for one
-- business date (savings + FD/RD, one branch).
--
-- Safe to run more than once.
-- =========================================================

BEGIN;

ALTER TABLE savings_schemes
  ADD COLUMN IF NOT EXISTS max_cash_deposit_per_txn NUMERIC(14, 2) NULL;

COMMENT ON COLUMN savings_schemes.max_cash_deposit_per_txn IS
  'Largest single CASH deposit allowed into an account of this scheme; NULL or 0 = no limit';

CREATE INDEX IF NOT EXISTS idx_savings_txn_branch_acc_date
  ON savings_transactions (branch_id, account_number, transaction_date);

CREATE INDEX IF NOT EXISTS idx_deposit_txn_branch_acc_date
  ON deposit_transactions (branch_id, accountnumber, transaction_date);

COMMIT;

-- Set a limit for one scheme, e.g. (replace the scheme and amount):
-- UPDATE savings_schemes SET max_cash_deposit_per_txn = 200000.00
--  WHERE branch_id = '<branch>' AND scheme_id = '<scheme>';
