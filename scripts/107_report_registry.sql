-- 107_report_registry.sql — Report Registry: one central, module-wise list of every report (Dec 2026).
-- Safe to re-run: tables are created IF NOT EXISTS and the seed never overwrites rows that
-- already exist, so changes made in the database (e.g. a report set inactive) are kept.
--
-- Before this, the list of reports was written out twice in code: on the main Reports page
-- (app/reports/page.tsx) and again on each module's Reports page (app/<module>/reports).
-- Both now read this registry through GET /api/reports/registry.
--
--   report_modules       a module that has a Reports page (Loans, Savings, Membership, ...)
--   report_categories    the groups shown on a module's Reports page
--   report_registry      one row per report (unique report_code, unique screen + parameters),
--                        owned by exactly one module
--   report_module_links  a report that is also listed on another module's page (e.g. the
--                        Bank Book on Bank Level), without a second registry row
--
-- Access (lib/reports/registry.ts), all applied together, fail closed:
--   * is_active on the report, its module and its category
--   * the role policy in lib/auth/role-access.ts for the report's screen — the same rule the
--     proxy enforces (e.g. an Auditor only sees /reports/** screens)
--   * permission_code, when set: the user's role must hold it in role_permissions (admin has all)
--   * allowed_hierarchy_levels, when set: the session branch's branchparameters.hierarchy_level
--     must be one of them
-- Report data itself stays scoped to the session branch by each report's API, as before.

-- ── 1. Modules ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS report_modules (
  module_code  VARCHAR(30) PRIMARY KEY CHECK (module_code ~ '^[A-Z][A-Z_]*$'),
  module_name  TEXT        NOT NULL,              -- e.g. 'Loan Management' (Back button label)
  title        TEXT        NOT NULL,              -- e.g. 'Loan Reports'
  subtitle     TEXT        NOT NULL DEFAULT '',
  page_route   TEXT        NOT NULL UNIQUE,       -- the module's Reports page, e.g. '/loans/reports'
  back_route   TEXT        NOT NULL,              -- the module's main page, e.g. '/loans'
  origin_key   VARCHAR(30),                       -- `from=` key (app/reports/_components/report-origin.ts)
  icon         VARCHAR(40) NOT NULL DEFAULT 'FileText',  -- lucide icon name
  color        VARCHAR(20) NOT NULL DEFAULT 'slate',     -- colour token (components/module-reports/report-icons.ts)
  sort_order   INT         NOT NULL DEFAULT 0,
  is_active    BOOLEAN     NOT NULL DEFAULT true,
  created_at   TIMESTAMP   NOT NULL DEFAULT now(),
  updated_at   TIMESTAMP   NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_report_modules_name ON report_modules (lower(module_name));

-- ── 2. Categories (groups within a module) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS report_categories (
  module_code    VARCHAR(30) NOT NULL REFERENCES report_modules(module_code),
  category_code  VARCHAR(30) NOT NULL CHECK (category_code ~ '^[A-Z][A-Z_]*$'),
  title          TEXT        NOT NULL,
  description    TEXT        NOT NULL DEFAULT '',
  icon           VARCHAR(40) NOT NULL DEFAULT 'FileText',
  color          VARCHAR(20) NOT NULL DEFAULT 'slate',
  sort_order     INT         NOT NULL DEFAULT 0,
  is_active      BOOLEAN     NOT NULL DEFAULT true,
  PRIMARY KEY (module_code, category_code)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_report_categories_title ON report_categories (module_code, lower(title));

-- ── 3. Reports ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS report_registry (
  report_id                BIGSERIAL   PRIMARY KEY,
  report_code              VARCHAR(40) NOT NULL UNIQUE CHECK (report_code ~ '^[A-Z][A-Z0-9_]*$'),
  report_name              TEXT        NOT NULL,
  description              TEXT        NOT NULL DEFAULT '',
  module_code              VARCHAR(30) NOT NULL,
  category_code            VARCHAR(30) NOT NULL,
  report_type              VARCHAR(20) NOT NULL CHECK (report_type IN
                             ('LIST', 'SUMMARY', 'STATEMENT', 'LEDGER', 'REGISTER', 'BOOK',
                              'FINANCIAL_STATEMENT', 'MIS', 'DOCUMENT', 'VOUCHER')),
  route                    TEXT        NOT NULL CHECK (route ~ '^/[a-z0-9/_-]*$'),  -- the report screen
  route_params             JSONB       NOT NULL DEFAULT '{}'::jsonb
                             CHECK (jsonb_typeof(route_params) = 'object'),        -- e.g. {"type": "outstanding"}
  filters                  TEXT[]      NOT NULL DEFAULT '{}',                       -- hints shown on the card
  icon                     VARCHAR(40) NOT NULL DEFAULT 'FileText',
  permission_code          TEXT        REFERENCES permissions(permission_code),     -- NULL = no extra permission
  allowed_hierarchy_levels SMALLINT[],                                              -- NULL = every branch
  sort_order               INT         NOT NULL DEFAULT 0,
  is_active                BOOLEAN     NOT NULL DEFAULT true,
  created_at               TIMESTAMP   NOT NULL DEFAULT now(),
  updated_at               TIMESTAMP   NOT NULL DEFAULT now(),
  updated_by               UUID,
  FOREIGN KEY (module_code, category_code) REFERENCES report_categories(module_code, category_code)
);
-- No duplicates: the same screen with the same parameters is one report, and a name is used
-- once per module.
CREATE UNIQUE INDEX IF NOT EXISTS uq_report_registry_screen ON report_registry (route, route_params);
CREATE UNIQUE INDEX IF NOT EXISTS uq_report_registry_name   ON report_registry (module_code, lower(report_name));
CREATE INDEX        IF NOT EXISTS idx_report_registry_module ON report_registry (module_code, category_code, sort_order) WHERE is_active;

-- ── 4. A report listed on another module's page ─────────────────────────────
CREATE TABLE IF NOT EXISTS report_module_links (
  report_id      BIGINT      NOT NULL REFERENCES report_registry(report_id) ON DELETE CASCADE,
  module_code    VARCHAR(30) NOT NULL,
  category_code  VARCHAR(30) NOT NULL,
  sort_order     INT         NOT NULL DEFAULT 0,
  is_active      BOOLEAN     NOT NULL DEFAULT true,
  PRIMARY KEY (report_id, module_code),
  FOREIGN KEY (module_code, category_code) REFERENCES report_categories(module_code, category_code)
);

-- ── 5. Seed: modules ────────────────────────────────────────────────────────
INSERT INTO report_modules (module_code, module_name, title, subtitle, page_route, back_route, origin_key, icon, color, sort_order) VALUES
  ('MEMBERSHIP',   'Member Management',   'Membership Reports',    'View, print and download membership and share reports',          '/members/reports',                 '/members',                 'members',      'Users',      'blue',    10),
  ('SAVINGS',      'Savings Management',  'Savings Reports',       'View, print and download savings account reports',               '/savings/reports',                 '/savings',                 'savings',      'Wallet',     'teal',    20),
  ('DEPOSITS',     'Fixed Deposits',      'Term Deposit Reports',  'View, print and download term deposit reports',                  '/fixed-deposits/reports',          '/fixed-deposits',          'deposits',     'PiggyBank',  'purple',  30),
  ('LOANS',        'Loan Management',     'Loan Reports',          'View, print and download loan reports',                          '/loans/reports',                   '/loans',                   'loans',        'CreditCard', 'orange',  40),
  ('LOCKERS',      'Lockers',             'Locker Reports',        'View, print and download locker reports',                        '/lockers/reports',                 '/lockers',                 'lockers',      'KeyRound',   'slate',   50),
  ('BORROWINGS',   'Borrowing Accounts',  'Borrowing Reports',     'View, print and download borrowing reports',                     '/bank-level/borrowings/reports',   '/bank-level/borrowings',   'borrowings',   'Landmark',   'amber',   60),
  ('INVESTMENTS',  'Investment Accounts', 'Investment Reports',    'View, print and download investment reports',                    '/bank-level/investments/reports',  '/bank-level/investments',  NULL,           'PiggyBank',  'sky',     70),
  ('FIXED_ASSETS', 'Fixed Assets',        'Fixed Asset Reports',   'View, print and download fixed asset reports',                   '/bank-level/fixed-assets/reports', '/bank-level/fixed-assets', 'fixed-assets', 'Armchair',   'amber',   80),
  ('BANK_LEVEL',   'Bank Level',          'Bank Level Reports',    'View, print and download Bank Level reports',                    '/bank-level/reports',              '/bank-level',              'bank-level',   'Building2',  'sky',     90),
  ('ACCOUNTS',     'FAS',                 'FAS Reports',           'View, print and download Financial Accounting System reports',   '/fas/reports',                     '/fas',                     'fas',          'BookOpen',   'emerald', 100)
ON CONFLICT (module_code) DO NOTHING;

-- ── 6. Seed: categories ─────────────────────────────────────────────────────
INSERT INTO report_categories (module_code, category_code, title, description, icon, color, sort_order) VALUES
  ('MEMBERSHIP',   'MEMBERS',          'Member Reports',             'Members, their status, KYC and registers',                          'Users',      'blue',    10),
  ('MEMBERSHIP',   'SHARES',           'Share Reports',              'Member shareholding, share transactions and share capital',         'Coins',      'amber',   20),
  ('SAVINGS',      'ACCOUNTS',         'Account Reports',            'Balances and status of savings accounts',                           'Wallet',     'teal',    10),
  ('SAVINGS',      'TRANSACTIONS',     'Transaction Reports',        'Deposits and withdrawals over a period',                            'Repeat',     'indigo',  20),
  ('SAVINGS',      'INTEREST',         'Interest Reports',           'Savings interest worked out account by account',                    'Percent',    'amber',   30),
  ('DEPOSITS',     'DEPOSITS',         'Deposit Reports',            'Maturities, outstanding balances and closures of term deposits',    'PiggyBank',  'purple',  10),
  ('LOANS',        'PORTFOLIO',        'Loan Portfolio Reports',     'Disbursements, outstanding balances, overdues and closures',        'CreditCard', 'orange',  10),
  ('LOANS',        'MIS',              'MIS Reports',                'Statutory MIS annexures on loans',                                  'BarChart3',  'violet',  20),
  ('LOANS',        'DOCUMENTS',        'Loan Documents',             'Printable loan forms',                                              'FileText',   'sky',     30),
  ('LOCKERS',      'ACCOUNTS',         'Locker Account Reports',     'Locker accounts opened and closed',                                 'KeyRound',   'slate',   10),
  ('BORROWINGS',   'LEDGERS',          'Borrowing Reports',          'Ledgers of the society''s borrowings',                              'Landmark',   'amber',   10),
  ('FIXED_ASSETS', 'REGISTERS',        'Asset Registers',            'Statutory registers and charts of the branch''s fixed assets',      'Armchair',   'amber',   10),
  ('BANK_LEVEL',   'OTHER_BANKS',      'Other Bank Accounts',        'Accounts the branch holds with other banks',                        'Building2',  'sky',     10),
  ('BANK_LEVEL',   'FIXED_ASSETS',     'Fixed Assets',               'Statutory registers and charts of the branch''s fixed assets',      'Armchair',   'amber',   20),
  ('ACCOUNTS',     'BOOKS',            'Books of Account',           'Day book, cash book, bank book, ledger and journal',                'BookOpen',   'emerald', 10),
  ('ACCOUNTS',     'FINAL_ACCOUNTS',   'Final Accounts',             'Trial balance, profit & loss and balance sheet',                    'Scale',      'indigo',  20),
  ('ACCOUNTS',     'INCOME_EXPENSES',  'Income & Expenses',          'Transactions posted to income and expense heads',                   'Banknote',   'orange',  30),
  ('ACCOUNTS',     'FINANCIAL',        'Financial Reports',          'Approved-batch trial balance, daily cash and transaction summary',  'Layers',     'green',   40),
  ('ACCOUNTS',     'TRANSACTIONS',     'Transaction Reports',        'Transactions of the day and voucher printing',                      'FileText',   'indigo',  50)
ON CONFLICT (module_code, category_code) DO NOTHING;

-- ── 7. Seed: reports (each existing report once) ────────────────────────────
INSERT INTO report_registry
  (report_code, report_name, description, module_code, category_code, report_type, route, route_params, filters, icon, sort_order)
VALUES
  -- Membership › Member Reports
  ('MEM_LIST',              'Member List Report',             'All members with membership number, join date, contact details and status', 'MEMBERSHIP', 'MEMBERS', 'LIST',     '/reports/members',            '{"type":"all"}',        '{"Joined From","Joined To"}', 'List',          10),
  ('MEM_INACTIVE',          'Inactive Members Report',        'Closed and inactive memberships with their close date',                     'MEMBERSHIP', 'MEMBERS', 'LIST',     '/reports/members',            '{"type":"inactive"}',   '{}',                          'UserX',         20),
  ('MEM_KYC_STATUS',        'Member KYC Status',              'KYC verification status of every member',                                   'MEMBERSHIP', 'MEMBERS', 'LIST',     '/reports/members',            '{"type":"kyc"}',        '{}',                          'BadgeCheck',    30),
  ('MEM_REGISTER_P2',       'Membership Register (Proforma 2)', 'Particulars, nominee, share capital, borrowings and deposits of members registered in the period', 'MEMBERSHIP', 'MEMBERS', 'REGISTER', '/reports/members/proforma-2', '{}', '{"Branch","From Date","To Date"}', 'NotebookText', 40),
  ('MEM_OPEN_CLOSE_P23',    'Accounts Opened and Closed Register (Proforma 23)', 'Memberships admitted and closed in a period, class-wise, with members subsisting and totals', 'MEMBERSHIP', 'MEMBERS', 'REGISTER', '/reports/accounts-register', '{"module":"membership"}', '{"From Date","To Date"}', 'BookOpenCheck', 50),
  -- Membership › Share Reports
  ('SHR_REGISTER',          'Share Register',                 'Shareholding of every member',                                              'MEMBERSHIP', 'SHARES',  'LIST',     '/reports/shares',             '{"type":"register"}',     '{}',                         'IdCard',        10),
  ('SHR_TRANSACTIONS',      'Share Transaction Report',       'Share deposits and withdrawals over a period',                              'MEMBERSHIP', 'SHARES',  'SUMMARY',  '/reports/shares',             '{"type":"transactions"}', '{"From Date","To Date"}',    'Repeat',        20),
  ('SHR_CAPITAL_LEDGER_P1', 'Share Capital Ledger (Proforma 1)', 'Member-wise shares allotted, redeemed and balance, with grand totals for all members', 'MEMBERSHIP', 'SHARES', 'LEDGER', '/reports/shares/proforma-1', '{}', '{"Branch","From Date","To Date"}', 'NotebookText', 30),

  -- Savings
  ('SB_STATEMENT',          'Savings Account Statement',      'Transactions of one savings account with debit, credit and running balance', 'SAVINGS', 'ACCOUNTS', 'STATEMENT', '/reports/savings',           '{"type":"statement"}',   '{"Account Number","From Date","To Date"}', 'BookOpen',  10),
  ('SB_LEDGER_P3',          'Savings Account Ledger (Proforma 3)', 'Ledger of one savings account: passed transactions, balances, monthly minimum balance and interest', 'SAVINGS', 'ACCOUNTS', 'LEDGER', '/reports/savings/proforma-3', '{}', '{"Account Number","From Date","To Date"}', 'NotebookText', 20),
  ('SB_BALANCE',            'Savings Balance Report',         'Outstanding balance of every active savings account, with member and scheme', 'SAVINGS', 'ACCOUNTS', 'LIST',     '/reports/savings',           '{"type":"outstanding"}', '{"As of Date","Savings Scheme"}', 'Scale',     30),
  ('SB_DORMANT',            'Dormant Accounts',               'Active accounts with no transactions in the last 180 days',                  'SAVINGS', 'ACCOUNTS', 'LIST',     '/reports/savings',           '{"type":"dormant"}',     '{}',                                'Moon',      40),
  ('SB_OPEN_CLOSE_P23',     'Accounts Opened and Closed Register (Proforma 23)', 'Savings accounts opened and closed in a period, scheme-wise, with accounts subsisting and totals', 'SAVINGS', 'ACCOUNTS', 'REGISTER', '/reports/accounts-register', '{"module":"savings"}', '{"From Date","To Date"}', 'BookOpenCheck', 50),
  ('SB_DEPOSITS',           'Savings Deposit Report',         'Savings deposits per day: number of transactions and total amount',          'SAVINGS', 'TRANSACTIONS', 'SUMMARY', '/reports/savings',        '{"type":"deposits"}',    '{"From Date","To Date"}',           'ArrowDownLeft', 10),
  ('SB_WITHDRAWALS',        'Savings Withdrawal Report',      'Savings withdrawals per day: number of transactions and total amount',       'SAVINGS', 'TRANSACTIONS', 'SUMMARY', '/reports/savings',        '{"type":"withdrawals"}', '{"From Date","To Date"}',           'ArrowUpRight',  20),
  ('SB_INTEREST_CALC',      'Savings Interest Calculations',  'Saved account-wise interest calculations by period, with totals and excluded accounts', 'SAVINGS', 'INTEREST', 'SUMMARY', '/savings/interest_calculation', '{}', '{"Saved calculation","Member / Account search"}', 'Calculator', 10),

  -- Term deposits
  ('TD_MATURITY',           'FD Maturity Report',             'Deposits maturing in a period (next 90 days when no dates are chosen)',      'DEPOSITS', 'DEPOSITS', 'LIST',    '/reports/deposits',          '{"type":"maturity"}',    '{"Maturity From","Maturity To","Scheme"}', 'CalendarClock', 10),
  ('TD_OUTSTANDING',        'Outstanding FD Report',          'All currently active term deposits as of a date',                            'DEPOSITS', 'DEPOSITS', 'LIST',    '/reports/deposits',          '{"type":"outstanding"}', '{"Report Date","Scheme"}',           'Scale',         20),
  ('TD_CLOSURE',            'FD Closure Report',              'Closed and prematurely closed deposits',                                     'DEPOSITS', 'DEPOSITS', 'LIST',    '/reports/deposits',          '{"type":"closure"}',     '{"Closure From","Closure To"}',      'XCircle',       30),
  ('TD_OPEN_CLOSE_P23',     'Accounts Opened and Closed Register (Proforma 23)', 'Term and recurring deposit accounts opened and closed in a period, scheme-wise, with accounts subsisting and totals', 'DEPOSITS', 'DEPOSITS', 'REGISTER', '/reports/accounts-register', '{"module":"term-deposit"}', '{"From Date","To Date"}', 'BookOpenCheck', 40),
  ('TD_LEDGER_P4',          'Deposit Ledger (Proforma 4)',    'Ledger of one term or recurring deposit: particulars, lien, nominee, passed transactions with balances and progressive interest', 'DEPOSITS', 'DEPOSITS', 'LEDGER', '/reports/deposits/proforma-4', '{}', '{"Account Number","From Date","To Date"}', 'NotebookText', 50),
  ('TD_LEDGER_REINV_P4',    'Deposit Ledger – Reinvestment Deposit (Proforma 4)', 'Ledger of one reinvestment (cumulative) deposit: particulars, lien, nominee, passed transactions with balances and progressive interest', 'DEPOSITS', 'DEPOSITS', 'LEDGER', '/reports/deposits/proforma-4', '{"kind":"reinvestment"}', '{"Account Number","From Date","To Date"}', 'NotebookText', 60),
  ('TD_MONTHLY_INT_P22',    'Monthly Interest Payment Register (Proforma 22)', 'Interest paid on monthly-interest fixed deposits in a period, deposit by deposit, with the Total Interest Paid', 'DEPOSITS', 'DEPOSITS', 'REGISTER', '/reports/deposits/proforma-22', '{}', '{"Scheme","F.D. No.","From Date","To Date"}', 'HandCoins', 70),
  ('TD_MATURITY_REG_P25',   'Maturity Register (Proforma 25)', 'Term, recurring and reinvestment deposits maturing in a period: amount payable on maturity, amount paid and balance, with type-wise subtotals', 'DEPOSITS', 'DEPOSITS', 'REGISTER', '/reports/deposits/proforma-25', '{}', '{"Deposit Type","From Date","To Date"}', 'CalendarCheck', 80),

  -- Loans
  ('LN_OUTSTANDING',        'Loan Outstanding Report',        'Current outstanding balance of every loan',                                  'LOANS', 'PORTFOLIO', 'LIST',    '/reports/loans',             '{"type":"outstanding"}',  '{"Report Date","Scheme"}',       'Scale',         10),
  ('LN_DISBURSEMENT',       'Loan Disbursement Report',       'Loans sanctioned in a period',                                               'LOANS', 'PORTFOLIO', 'LIST',    '/reports/loans',             '{"type":"disbursement"}', '{"Sanction From","Sanction To"}', 'HandCoins',     20),
  ('LN_OVERDUE',            'Overdue Loans Report',           'Loans with overdue payments',                                                'LOANS', 'PORTFOLIO', 'LIST',    '/reports/loans',             '{"type":"overdue"}',      '{}',                             'AlertTriangle', 30),
  ('LN_CLOSURE',            'Loan Closure Report',            'Fully repaid and closed loans',                                              'LOANS', 'PORTFOLIO', 'LIST',    '/reports/loans',             '{"type":"closure"}',      '{"From Date","To Date"}',        'CheckCircle2',  40),
  ('LN_OPEN_CLOSE_P23',     'Accounts Opened and Closed Register (Proforma 23)', 'Loan accounts opened (disbursed) and closed in a period, scheme-wise, with accounts subsisting and totals', 'LOANS', 'PORTFOLIO', 'REGISTER', '/reports/accounts-register', '{"module":"loans"}', '{"From Date","To Date"}', 'BookOpenCheck', 50),
  ('LN_LEDGER_P9',          'MT/LT Disbursement cum Loan Ledger (Proforma 9)', 'Ledger of medium and long term loans: particulars, disbursements, recoveries, balances, products and interest due / received', 'LOANS', 'PORTFOLIO', 'LEDGER', '/reports/loans/proforma-9', '{}', '{"Scheme","Loan","From Date","To Date"}', 'NotebookText', 60),
  ('LN_GOLD_STOCK_P24',     'Gold Stock Register (Proforma 24)', 'Gold bags lodged in and withdrawn from the safe against jewel loans, with the bags in the safe', 'LOANS', 'PORTFOLIO', 'REGISTER', '/reports/loans/proforma-24', '{}', '{"Scheme","From Date","To Date"}', 'Vault', 70),
  ('LN_DEBT_ACK_P26',       'Register for Acknowledgement of Debt (Proforma 26)', 'Loans outstanding at the end of the financial year, for the borrowers'' and sureties'' acknowledgement', 'LOANS', 'PORTFOLIO', 'REGISTER', '/reports/loans/proforma-26', '{}', '{"Scheme","From Date","To Date"}', 'Signature', 80),
  ('LN_MIS_ANNEXURE_5',     'MIS Annexure V – MT and LT Loans Issued by Category of Borrowers', 'Medium and long term loans disbursed in the year, purpose-wise, with SC/ST, minority and women borrowers', 'LOANS', 'MIS', 'MIS', '/reports/mis/annexure-5', '{}', '{"Scheme","From Date","To Date"}', 'Users', 10),
  ('LN_APPLICATION',        'Loan Application',               'Print or download a member''s loan application form',                        'LOANS', 'DOCUMENTS', 'DOCUMENT', '/reports/loans/application',   '{}', '{"Membership Number"}',                           'FileSignature', 10),
  ('LN_DEMAND_NOTICE',      'Loan Demand Notice',             'First, second or auction notice with the dues of a member''s loans',         'LOANS', 'DOCUMENTS', 'DOCUMENT', '/reports/loans/demand-notice', '{}', '{"Notice Type","Notice Date","Membership Number"}', 'BellRing',  20),

  -- Lockers
  ('LK_OPEN_CLOSE_P23',     'Accounts Opened and Closed Register (Proforma 23)', 'Locker accounts opened and closed in a period, locker type-wise, with accounts subsisting and totals', 'LOCKERS', 'ACCOUNTS', 'REGISTER', '/reports/accounts-register', '{"module":"locker"}', '{"From Date","To Date"}', 'BookOpenCheck', 10),

  -- Borrowings
  ('BR_LEDGER_P5',          'Borrowings Ledger (Proforma 5)', 'Drawals, repayments, balances, products and interest due / paid, borrowing type-wise', 'BORROWINGS', 'LEDGERS', 'LEDGER', '/reports/borrowings/proforma-5', '{}', '{"Borrowing Type","From Date","To Date"}', 'BookOpen', 10),

  -- Fixed assets
  ('FA_REGISTER_P10',       'Furniture, Fittings and Moveable Assets Register (Proforma 10)', 'Opening balance, purchases, items sold/reduced/damaged and closing balance (undepreciated cost) of each stock item', 'FIXED_ASSETS', 'REGISTERS', 'REGISTER', '/reports/fixed-assets/proforma-10', '{}', '{"Branch","Category","From Date","To Date"}', 'Armchair', 10),
  ('FA_DEPRECIATION_P11',   'Depreciation Chart (Proforma 11)', 'Opening cost and WDV, additions, assets sold or written off, depreciation and closing WDV of each asset group, with subtotals and grand total', 'FIXED_ASSETS', 'REGISTERS', 'REGISTER', '/reports/fixed-assets/proforma-11', '{}', '{"Branch","From Date","To Date"}', 'TrendingDown', 20),

  -- Accounts (FAS) › Books of Account
  ('AC_DAY_BOOK',           'Day Book',                       'Passed GL transactions for the selected date, by parent head',               'ACCOUNTS', 'BOOKS', 'BOOK', '/reports/accounting', '{"type":"day-book"}',       '{"Date"}',                'CalendarDays',  10),
  ('AC_CASH_BOOK',          'Cash Book',                      'All cash account transactions with running balance',                         'ACCOUNTS', 'BOOKS', 'BOOK', '/reports/accounting', '{"type":"cash-book"}',      '{"From Date","To Date"}', 'Wallet',        20),
  ('AC_BANK_BOOK',          'Bank Book',                      'Deposits, withdrawals and other entries of the accounts held with other banks, with total debits, credits and balance for the period', 'ACCOUNTS', 'BOOKS', 'BOOK', '/reports/accounting', '{"type":"bank-book"}', '{"From Date","To Date"}', 'Landmark', 30),
  ('AC_GENERAL_LEDGER',     'General Ledger Report',          'All GL entries grouped by account code for the period',                      'ACCOUNTS', 'BOOKS', 'LEDGER', '/reports/accounting', '{"type":"general-ledger"}', '{"From Date","To Date"}', 'BookText',    40),
  ('AC_JOURNAL',            'Journal Register',               'Voucher-level summary of all GL batches',                                    'ACCOUNTS', 'BOOKS', 'REGISTER', '/reports/accounting', '{"type":"journal"}',      '{"From Date","To Date"}', 'ClipboardList', 50),
  -- Accounts › Final Accounts
  ('AC_TRIAL_BALANCE',      'Trial Balance',                  'Net debit/credit balance per account',                                       'ACCOUNTS', 'FINAL_ACCOUNTS', 'FINANCIAL_STATEMENT', '/reports/accounting', '{"type":"trial-balance"}', '{"From Date","To Date"}', 'Scale',          10),
  ('AC_PROFIT_LOSS',        'Profit & Loss Statement',        'Income and expense accounts for the period',                                 'ACCOUNTS', 'FINAL_ACCOUNTS', 'FINANCIAL_STATEMENT', '/reports/accounting', '{"type":"profit-loss"}',   '{"From Date","To Date"}', 'TrendingUp',     20),
  ('AC_BALANCE_SHEET',      'Balance Sheet',                  'Assets and liabilities as of a date',                                        'ACCOUNTS', 'FINAL_ACCOUNTS', 'FINANCIAL_STATEMENT', '/reports/accounting', '{"type":"balance-sheet"}', '{"As of Date"}',          'FileSpreadsheet', 30),
  -- Accounts › Income & Expenses
  ('AC_INCOME',             'Income Report',                  'Transactions posted to income accounts',                                     'ACCOUNTS', 'INCOME_EXPENSES', 'LIST', '/reports/accounting', '{"type":"income"}',  '{"From Date","To Date"}', 'ArrowDownCircle', 10),
  ('AC_EXPENSE',            'Expense Report',                 'Transactions posted to expense accounts',                                    'ACCOUNTS', 'INCOME_EXPENSES', 'LIST', '/reports/accounting', '{"type":"expense"}', '{"From Date","To Date"}', 'ArrowUpCircle',   20),
  -- Accounts › Financial Reports
  ('FN_TRIAL_BALANCE',      'Trial Balance (Approved Batches)', 'Debit and credit balance verification (approved batches)',                 'ACCOUNTS', 'FINANCIAL', 'FINANCIAL_STATEMENT', '/reports/financial', '{"type":"trial-balance"}', '{"From Date","To Date"}', 'Scale',  10),
  ('FN_DAILY_CASH',         'Daily Cash Report',              'Cash account transactions by date range',                                    'ACCOUNTS', 'FINANCIAL', 'SUMMARY', '/reports/financial', '{"type":"cash"}',          '{"From Date","To Date"}', 'Wallet', 20),
  ('FN_TXN_SUMMARY',        'Transaction Summary',            'GL batches grouped by voucher type',                                         'ACCOUNTS', 'FINANCIAL', 'SUMMARY', '/reports/financial', '{"type":"summary"}',       '{"From Date","To Date"}', 'Layers', 30),
  -- Accounts › Transaction Reports
  ('TX_DAILY',              'Daily Transaction Report',       'All transactions for the day',                                               'ACCOUNTS', 'TRANSACTIONS', 'LIST',    '/reports/daily-transactions', '{}', '{"From Date","To Date","Transaction Type","Payment Method"}', 'FileText', 10),
  ('TX_PRINT_VOUCHER',      'Print Voucher',                  'Print voucher by date and voucher number',                                   'ACCOUNTS', 'TRANSACTIONS', 'VOUCHER', '/reports/print-voucher',      '{}', '{"Date","Voucher Number"}', 'Printer', 20)
ON CONFLICT (report_code) DO NOTHING;

-- ── 8. Seed: reports also listed on the Bank Level page ─────────────────────
INSERT INTO report_module_links (report_id, module_code, category_code, sort_order)
SELECT r.report_id, v.module_code, v.category_code, v.sort_order
FROM (VALUES
  ('AC_BANK_BOOK',        'BANK_LEVEL', 'OTHER_BANKS',  10),
  ('FA_REGISTER_P10',     'BANK_LEVEL', 'FIXED_ASSETS', 10),
  ('FA_DEPRECIATION_P11', 'BANK_LEVEL', 'FIXED_ASSETS', 20)
) v(report_code, module_code, category_code, sort_order)
JOIN report_registry r ON r.report_code = v.report_code
ON CONFLICT (report_id, module_code) DO NOTHING;

-- ── Examples (nothing below is run) ─────────────────────────────────────────
-- Hide a report everywhere:
--   UPDATE report_registry SET is_active = false, updated_at = now() WHERE report_code = 'LN_DEMAND_NOTICE';
-- Only roles holding a permission may see it (admin always can):
--   UPDATE report_registry SET permission_code = 'REPORT_VIEW' WHERE report_code = 'AC_BALANCE_SHEET';
-- Only branches at hierarchy level 1 (see 003_1_branch_table.sql) may see it:
--   UPDATE report_registry SET allowed_hierarchy_levels = '{1}' WHERE report_code = 'BR_LEDGER_P5';
-- A module's reports:
--   SELECT report_code, report_name, report_type, is_active FROM report_registry WHERE module_code = 'LOANS' ORDER BY category_code, sort_order;
