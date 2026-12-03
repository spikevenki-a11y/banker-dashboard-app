-- Savings Management → Interest Calculation
--
-- Saved (reviewed) savings interest calculations, account by account.
-- Saving now also posts the interest voucher: see 097_savings_interest_posting.sql,
-- which must be run after this script.
--
-- One run = one Save for a branch, interest frequency and period.
-- One line = one savings account in that run (calculated or excluded, with reason).
--
-- Duplicate protection: a savings account can have at most one live (CALCULATED or
-- POSTED) line ending on a given date; overlapping periods are additionally refused
-- by the Save API under a per-branch lock. A saved run can be cancelled (with a reason,
-- kept for audit) only while none of its lines is POSTED; cancelled lines no longer
-- count, so the period can be recalculated and saved again.

CREATE TABLE IF NOT EXISTS savings_interest_calc_runs (
  run_id             BIGSERIAL     PRIMARY KEY,
  branch_id          BIGINT        NOT NULL,
  interest_frequency VARCHAR(20)   NOT NULL,          -- from savings_schemes.interest_frequency
  scheme_id          INTEGER,                         -- NULL = every scheme with that frequency
  period_from        DATE          NOT NULL,
  period_to          DATE          NOT NULL,
  business_date      DATE          NOT NULL,          -- business date the run was saved on
  status             VARCHAR(20)   NOT NULL DEFAULT 'CALCULATED'
                       CHECK (status IN ('CALCULATED', 'POSTED', 'CANCELLED')),
  accounts_processed INT           NOT NULL DEFAULT 0,
  accounts_calculated INT          NOT NULL DEFAULT 0,
  accounts_excluded  INT           NOT NULL DEFAULT 0,
  total_interest     NUMERIC(14,2) NOT NULL DEFAULT 0,
  fingerprint        TEXT          NOT NULL,          -- identifies the reviewed calculation
  created_by         UUID          NOT NULL,
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
  cancelled_by       UUID,
  cancelled_by_name  TEXT,
  cancelled_at       TIMESTAMPTZ,
  cancel_reason      TEXT,
  CHECK (period_to >= period_from)
);

CREATE INDEX IF NOT EXISTS idx_sav_int_runs_branch_period
  ON savings_interest_calc_runs (branch_id, period_to DESC);

CREATE TABLE IF NOT EXISTS savings_interest_calc_lines (
  id                 BIGSERIAL     PRIMARY KEY,
  run_id             BIGINT        NOT NULL REFERENCES savings_interest_calc_runs(run_id),
  branch_id          BIGINT        NOT NULL,
  account_number     VARCHAR(20)   NOT NULL,
  membership_no      BIGINT,
  scheme_id          INTEGER       NOT NULL,
  interest_code      VARCHAR(20),
  calculation_method VARCHAR(20)   NOT NULL,
  interest_rate      NUMERIC(5,2)  NOT NULL DEFAULT 0,
  interest_rounding  VARCHAR(20),
  min_balance_for_interest NUMERIC(12,2) NOT NULL DEFAULT 0,
  min_interest_payable     NUMERIC(12,2) NOT NULL DEFAULT 0,
  from_date          DATE,                            -- first day that earned interest
  to_date            DATE,                            -- last day that earned interest
  days               INT           NOT NULL DEFAULT 0,
  eligible_balance   NUMERIC(14,2) NOT NULL DEFAULT 0, -- average eligible balance over the days
  raw_interest       NUMERIC(14,2) NOT NULL DEFAULT 0, -- before rounding / minimum payable
  interest_amount    NUMERIC(14,2) NOT NULL DEFAULT 0, -- payable amount
  month_breakup      JSONB,                           -- per-month basis and interest
  status             VARCHAR(20)   NOT NULL
                       CHECK (status IN ('CALCULATED', 'EXCLUDED', 'POSTED', 'CANCELLED')),
  reason             TEXT,                            -- why excluded / note from the calculation
  posted_txn_id      UUID,                            -- savings_transactions.id once credited
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sav_int_lines_run ON savings_interest_calc_lines (run_id);
CREATE INDEX IF NOT EXISTS idx_sav_int_lines_account
  ON savings_interest_calc_lines (branch_id, account_number, to_date);

-- At most one live calculation per account and period end
CREATE UNIQUE INDEX IF NOT EXISTS uq_sav_int_lines_live_period
  ON savings_interest_calc_lines (branch_id, account_number, to_date)
  WHERE status IN ('CALCULATED', 'POSTED');
