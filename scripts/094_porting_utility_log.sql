-- Audit log for Settings → Porting Utilities runs (e.g. Update Ledger Balances).
-- One row per update attempt: who ran it, for which branch scope and date range,
-- how long it took and what it changed (or why it failed).

CREATE TABLE IF NOT EXISTS porting_utility_log (
  id             BIGSERIAL PRIMARY KEY,
  utility        VARCHAR(50)  NOT NULL,          -- 'UPDATE_LEDGER_BALANCES'
  user_id        TEXT         NOT NULL,
  user_name      TEXT,
  user_branch_id BIGINT,
  branch_scope   VARCHAR(30)  NOT NULL,          -- 'ALL' or a branch_id
  from_date      DATE,
  to_date        DATE,
  account_code   BIGINT,                         -- NULL = all accounts
  status         VARCHAR(20)  NOT NULL,          -- 'SUCCESS' | 'FAILED' | 'REJECTED'
  rows_inserted  INT          NOT NULL DEFAULT 0,
  rows_updated   INT          NOT NULL DEFAULT 0,
  accounts_count INT          NOT NULL DEFAULT 0,
  dates_count    INT          NOT NULL DEFAULT 0,
  message        TEXT,
  started_at     TIMESTAMPTZ  NOT NULL,
  finished_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  duration_ms    INT          NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_porting_utility_log_scope
  ON porting_utility_log (utility, branch_scope, started_at DESC);
