-- 103_pan_mandatory_income_limit.sql — Customer / member KYC (Dec 2026). Safe to re-run.
-- Annual income (₹) at or above which PAN Card is mandatory on Create Customer
-- and Edit Member. Per branch, in branchparameters.
--   NULL → the application default (₹2,50,000, DEFAULT_PAN_INCOME_LIMIT in lib/customer-required-fields.ts)
--   0    → PAN is never mandatory because of income
ALTER TABLE branchparameters ADD COLUMN IF NOT EXISTS pan_mandatory_income_limit NUMERIC(15,2);

-- Set it for your branch, e.g.:
-- UPDATE branchparameters SET pan_mandatory_income_limit = 500000 WHERE branch_id = <your branch_id>;
