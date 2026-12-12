-- =========================================================
-- FIXED DEPOSIT INTEREST POLICY: INTEREST ROUNDING METHOD
-- Settings > Interest Policy Configuration.
-- (run after 081_fd_interest_policy.sql and 082_fd_senior_citizen_benefit.sql)
--
-- Every policy version carries the method used to round the final calculated
-- interest amount to whole rupees:
--   ROUND_DOWN  drop any fractional paise    ₹125.78 → ₹125.00
--   ROUND_UP    raise any fraction a rupee    ₹125.01 → ₹126.00, ₹125.00 stays ₹125.00
-- Only the final interest is rounded; maturity amount = principal + that interest.
--
-- Existing versions (and so existing policies) become ROUND_DOWN through the
-- column default. Deposits already opened keep the maturity amount they were
-- opened with; their interest_policy_snapshot is not changed.
-- =========================================================

ALTER TABLE fd_interest_policy_versions
    ADD COLUMN IF NOT EXISTS interest_rounding VARCHAR(20) NOT NULL DEFAULT 'ROUND_DOWN';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'fd_interest_policy_versions_interest_rounding_check'
    ) THEN
        ALTER TABLE fd_interest_policy_versions
            ADD CONSTRAINT fd_interest_policy_versions_interest_rounding_check
            CHECK (interest_rounding IN ('ROUND_DOWN', 'ROUND_UP'));
    END IF;
END $$;
