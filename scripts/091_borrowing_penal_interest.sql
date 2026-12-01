-- Penal interest rate (% per annum) agreed for a borrowing account, entered when the
-- account is opened (Borrowing Accounts → Open Account). Stored alongside rate_of_interest
-- with the same precision. Existing accounts get 0.
-- Informational: drawal/repayment posting and interest calculations do not use it.
ALTER TABLE borrowing_master
  ADD COLUMN IF NOT EXISTS penal_interest_rate DECIMAL(5,2) DEFAULT 0;
