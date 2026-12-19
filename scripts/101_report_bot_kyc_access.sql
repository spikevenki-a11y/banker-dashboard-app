-- 101_report_bot_kyc_access.sql — Report Bot: member KYC / address in reports (Dec 2026). Safe to re-run.
-- No existing data is changed.

-- 1. Permissions. Without them a user sees no Aadhaar, PAN or address in the Report Bot
--    (the rest of every report still works). Admin has every permission, as elsewhere.
--      REPORT_KYC_VIEW    Aadhaar XXXX-XXXX-1234, PAN XXXXXX234F, address = village … pincode
--      REPORT_KYC_UNMASK  full numbers and street address, only with a stated purpose (audit-logged)
INSERT INTO permissions (permission_code, description)
SELECT v.code, v.description FROM (VALUES
  ('REPORT_KYC_VIEW',   'Report Bot: see members'' Aadhaar / PAN (masked) and address (locality)'),
  ('REPORT_KYC_UNMASK', 'Report Bot: see full Aadhaar / PAN / address for a stated purpose')
) v(code, description)
WHERE NOT EXISTS (SELECT 1 FROM permissions p WHERE p.permission_code = v.code);

-- Grant them per role — decide with the bank; nothing is granted by this script. For example:
-- INSERT INTO role_permissions (role, permission_code) VALUES ('manager', 'REPORT_KYC_VIEW')   ON CONFLICT DO NOTHING;
-- INSERT INTO role_permissions (role, permission_code) VALUES ('manager', 'REPORT_KYC_UNMASK') ON CONFLICT DO NOTHING;

-- 2. Report log: personal data shown — access level, columns, stated purpose.
--    Questions and specs are stored with any typed Aadhaar / PAN masked.
ALTER TABLE report_bot_log ADD COLUMN IF NOT EXISTS kyc_level  VARCHAR(10);
ALTER TABLE report_bot_log ADD COLUMN IF NOT EXISTS kyc_fields TEXT[];
ALTER TABLE report_bot_log ADD COLUMN IF NOT EXISTS purpose    TEXT;
CREATE INDEX IF NOT EXISTS idx_report_bot_log_kyc ON report_bot_log (created_at DESC) WHERE kyc_level IS NOT NULL;

-- Every view / unmask / export of personal data is also one row in user_audit_logs:
--   entity = 'report_bot', action = 'REPORT_BOT_KYC_VIEW | fields=aadhaar,pan | rows=25 | purpose=…'
-- SELECT created_at, staff_id, action, ip_address FROM user_audit_logs WHERE entity = 'report_bot' ORDER BY created_at DESC;

-- 3. Indexes for the person joins (one customer / address / KYC row per member) and loan figures.
CREATE INDEX IF NOT EXISTS idx_customers_code               ON customers (customer_code);
CREATE INDEX IF NOT EXISTS idx_customer_kyc_code            ON customer_kycdetails (customer_code);
CREATE INDEX IF NOT EXISTS idx_loan_txn_acct_type           ON loan_transaction_details (loan_account_no, transaction_type);
CREATE INDEX IF NOT EXISTS idx_loan_sched_acct_inst         ON loan_repayment_schedule_details (loan_account_no, installment_no);
CREATE INDEX IF NOT EXISTS idx_loan_app_branch_member       ON loan_applications (branch_id, membership_no);
CREATE INDEX IF NOT EXISTS idx_loan_securities_app          ON loan_securities (loan_application_id, branch_id);
