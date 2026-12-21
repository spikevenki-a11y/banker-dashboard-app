-- =========================================================
-- TERM DEPOSIT INTEREST CALCULATION CHART (stored)
-- Deposits → Create Deposit / Deposit Interest Payment / Closure.
-- (run after 099_fd_interest_rounding.sql; no other script depends on it)
--
-- 1. term_deposit_details.interest_payout_frequency
--    The Payout Frequency chosen when the deposit was opened (ON_MATURITY, MONTHLY,
--    QUARTERLY, HALF_YEARLY). Until now it was only used to decide compounding and was
--    not stored. Existing deposits stay NULL until a chart is generated for them.
--
-- 2. deposit_interest_schedule
--    One row per interest period of a term deposit: the Interest Calculation Chart shown
--    on Create Deposit, stored when the deposit is opened (or generated later from
--    Deposit Interest Payment for older deposits). Its rows add up to the deposit's stored
--    maturity amount − principal.
--      payment_status  PENDING → PAID when the payment voucher is verified (paid_date =
--                      that voucher's date); CANCELLED when the deposit is closed before the
--                      period is due, or its application is rejected.
--      payment_batch_id / payment_voucher_no  the payment voucher the period is in; set
--                      when the payment is posted, cleared again if it is rejected. A period
--                      in a voucher can't be paid again (no duplicate payments).
--      paid_amount     interest paid on the period (all of it once PAID; part of it only for
--                      older deposits paid before their chart existed).
--    Account numbers repeat across branches, so every key includes branch_id.
-- =========================================================

ALTER TABLE term_deposit_details
    ADD COLUMN IF NOT EXISTS interest_payout_frequency VARCHAR(20);

CREATE TABLE IF NOT EXISTS deposit_interest_schedule (
    id                   BIGSERIAL PRIMARY KEY,
    branch_id            BIGINT        NOT NULL,
    accountnumber        NUMERIC(16,0) NOT NULL,
    period_no            INTEGER       NOT NULL,
    interest_start_date  DATE          NOT NULL,
    interest_end_date    DATE          NOT NULL,
    interest_due_date    DATE          NOT NULL,
    principal_amount     NUMERIC(14,2) NOT NULL,
    interest_rate        NUMERIC(5,2)  NOT NULL,
    interest_amount      NUMERIC(14,2) NOT NULL,
    cumulative_interest  NUMERIC(14,2) NOT NULL,
    paid_amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
    payout_frequency     VARCHAR(20)   NOT NULL,
    calculation_kind     VARCHAR(20)   NOT NULL,
    payment_status       VARCHAR(10)   NOT NULL DEFAULT 'PENDING',
    paid_date            DATE,
    payment_batch_id     BIGINT,
    payment_voucher_no   BIGINT,
    cancelled_date       DATE,
    source               VARCHAR(20)   NOT NULL DEFAULT 'OPENING',
    created_by           UUID,
    created_at           TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMP     NOT NULL DEFAULT NOW(),
    CONSTRAINT deposit_interest_schedule_period_uq UNIQUE (branch_id, accountnumber, period_no),
    CONSTRAINT deposit_interest_schedule_period_chk CHECK (period_no > 0),
    CONSTRAINT deposit_interest_schedule_amount_chk CHECK (interest_amount >= 0 AND paid_amount >= 0 AND paid_amount <= interest_amount),
    CONSTRAINT deposit_interest_schedule_dates_chk CHECK (interest_end_date >= interest_start_date),
    CONSTRAINT deposit_interest_schedule_status_chk CHECK (payment_status IN ('PENDING', 'PAID', 'CANCELLED')),
    CONSTRAINT deposit_interest_schedule_paid_chk CHECK ((payment_status = 'PAID') = (paid_date IS NOT NULL)),
    CONSTRAINT deposit_interest_schedule_kind_chk CHECK (calculation_kind IN ('COMPOUNDED', 'PERIODIC', 'AT_MATURITY')),
    CONSTRAINT deposit_interest_schedule_source_chk CHECK (source IN ('OPENING', 'GENERATED'))
);

CREATE INDEX IF NOT EXISTS deposit_interest_schedule_account_idx
    ON deposit_interest_schedule (branch_id, accountnumber);

-- Verify / reject of a payment voucher finds its periods by batch
CREATE INDEX IF NOT EXISTS deposit_interest_schedule_batch_idx
    ON deposit_interest_schedule (branch_id, payment_batch_id)
    WHERE payment_batch_id IS NOT NULL;

-- Interest due and unpaid, by due date
CREATE INDEX IF NOT EXISTS deposit_interest_schedule_due_idx
    ON deposit_interest_schedule (branch_id, interest_due_date)
    WHERE payment_status = 'PENDING';
