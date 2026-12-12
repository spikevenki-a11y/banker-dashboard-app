-- =========================================================
-- DEPOSIT SCHEME CATEGORIES
-- Settings > Scheme Maintenance > Deposit Schemes.
--
-- deposit_scheme_categories   fixed master of the four permitted categories
-- deposit_schemes.category_id every branch scheme belongs to exactly one category
-- deposit_scheme_master.category_id  templates carry it, so an imported scheme gets it
--
-- account_deposit_type is the account workflow a category's schemes use when an
-- account is opened (deposit_account.deposittype): TERM or RECURRING. A category
-- never changes interest, maturity, closure or accounting logic; those still follow
-- the scheme and the account exactly as before.
--
-- Existing schemes are mapped by their configuration, most specific first:
--   1. Recurring Deposit   deposit_type RECURRING / R
--   2. Locker Deposit      deposit_type LOCKER, a locker deposit GL (12203000,
--                          12401000) or "LOCKER" in the scheme name
--   3. Term deposits       by GL: 12202000 Term Deposit Cumulative → Cumulative,
--                                 12201000 Term Deposit Non Cumulative → Non-Cumulative;
--                          otherwise by interest: paid ON_MATURITY and COMPOUND →
--                          Cumulative, paid periodically → Non-Cumulative
-- Anything else (e.g. PIGMY, or a TERM scheme paying SIMPLE interest at maturity on
-- another GL) is ambiguous: the script stops and lists it, so it can be reviewed and
-- given a category_id by hand before running the script again.
--
-- Scheme rows, scheme IDs and every account link are kept as they are; only the
-- category column is added.
-- =========================================================

BEGIN;

CREATE TABLE IF NOT EXISTS deposit_scheme_categories (
    category_id           SMALLINT     PRIMARY KEY CHECK (category_id BETWEEN 1 AND 4),
    category_code         VARCHAR(30)  NOT NULL UNIQUE
        CHECK (category_code IN ('LOCKER', 'TD_NON_CUMULATIVE', 'TD_CUMULATIVE', 'RECURRING')),
    category_name         VARCHAR(100) NOT NULL UNIQUE,
    account_deposit_type  VARCHAR(20)  NOT NULL CHECK (account_deposit_type IN ('TERM', 'RECURRING')),
    display_order         SMALLINT     NOT NULL,
    created_at            TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT now()
);

INSERT INTO deposit_scheme_categories (category_id, category_code, category_name, account_deposit_type, display_order) VALUES
    (1, 'LOCKER',            'Locker Deposit',                'TERM',      1),
    (2, 'TD_NON_CUMULATIVE', 'Term Deposit – Non-Cumulative', 'TERM',      2),
    (3, 'TD_CUMULATIVE',     'Term Deposit – Cumulative',     'TERM',      3),
    (4, 'RECURRING',         'Recurring Deposit',             'RECURRING', 4)
ON CONFLICT (category_id) DO UPDATE
    SET category_code = EXCLUDED.category_code,
        category_name = EXCLUDED.category_name,
        account_deposit_type = EXCLUDED.account_deposit_type,
        display_order = EXCLUDED.display_order;

-- Mapping rule for existing rows (dropped again at the end of this script)
CREATE OR REPLACE FUNCTION pg_temp.deposit_scheme_category_for(
    p_deposit_type TEXT, p_gl TEXT, p_name TEXT, p_frequency TEXT, p_method TEXT
) RETURNS SMALLINT LANGUAGE sql IMMUTABLE AS $$
    SELECT (CASE
        WHEN UPPER(TRIM(p_deposit_type)) IN ('RECURRING', 'R') THEN 4
        WHEN UPPER(TRIM(p_deposit_type)) = 'LOCKER'
          OR TRIM(p_gl) IN ('12203000', '12401000')
          OR p_name ILIKE '%LOCKER%' THEN 1
        WHEN UPPER(TRIM(p_deposit_type)) IN ('TERM', 'T', 'FIXED') THEN
            CASE
                WHEN TRIM(p_gl) = '12202000' THEN 3
                WHEN TRIM(p_gl) = '12201000' THEN 2
                WHEN UPPER(TRIM(p_frequency)) = 'ON_MATURITY' AND UPPER(TRIM(p_method)) = 'COMPOUND' THEN 3
                WHEN COALESCE(UPPER(TRIM(p_frequency)), 'ON_MATURITY') <> 'ON_MATURITY' THEN 2
            END
    END)::SMALLINT
$$;

-- ── Branch schemes ───────────────────────────────────────────────────────────
ALTER TABLE deposit_schemes
    ADD COLUMN IF NOT EXISTS category_id SMALLINT REFERENCES deposit_scheme_categories(category_id);

UPDATE deposit_schemes
   SET category_id = pg_temp.deposit_scheme_category_for(
         deposit_type, deposit_gl_account, scheme_name, interest_frequency, interest_calculation_method)
 WHERE category_id IS NULL;

DO $$
DECLARE
    unmapped TEXT;
BEGIN
    SELECT string_agg(format('branch %s scheme %s "%s" (type %s, GL %s, interest %s %s)',
                             branch_id, scheme_id, scheme_name, deposit_type, deposit_gl_account,
                             interest_frequency, interest_calculation_method), E'\n  ' ORDER BY branch_id, scheme_id)
      INTO unmapped
      FROM deposit_schemes
     WHERE category_id IS NULL;
    IF unmapped IS NOT NULL THEN
        RAISE EXCEPTION E'These deposit schemes could not be mapped to a category and need review:\n  %\nSet deposit_schemes.category_id for them (1 Locker, 2 TD Non-Cumulative, 3 TD Cumulative, 4 Recurring) and run this script again.', unmapped;
    END IF;
END $$;

ALTER TABLE deposit_schemes ALTER COLUMN category_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_deposit_schemes_branch_category
    ON deposit_schemes (branch_id, category_id, scheme_status);

-- ── Scheme templates (Admin Console > Add Scheme imports from these) ─────────
DO $$
DECLARE
    unmapped TEXT;
BEGIN
    IF to_regclass('public.deposit_scheme_master') IS NULL THEN
        RETURN;
    END IF;

    ALTER TABLE deposit_scheme_master
        ADD COLUMN IF NOT EXISTS category_id SMALLINT REFERENCES deposit_scheme_categories(category_id);

    UPDATE deposit_scheme_master
       SET category_id = pg_temp.deposit_scheme_category_for(
             deposit_type, deposit_gl_account, scheme_name, interest_frequency, interest_calculation_method)
     WHERE category_id IS NULL;

    SELECT string_agg(format('master scheme %s "%s"', scheme_id, scheme_name), E'\n  ' ORDER BY scheme_id)
      INTO unmapped
      FROM deposit_scheme_master
     WHERE category_id IS NULL;
    IF unmapped IS NOT NULL THEN
        RAISE EXCEPTION E'These deposit scheme templates could not be mapped to a category and need review:\n  %\nSet deposit_scheme_master.category_id for them and run this script again.', unmapped;
    END IF;

    ALTER TABLE deposit_scheme_master ALTER COLUMN category_id SET NOT NULL;
END $$;

DROP FUNCTION IF EXISTS pg_temp.deposit_scheme_category_for(TEXT, TEXT, TEXT, TEXT, TEXT);

COMMIT;
