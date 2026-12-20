-- 109_report_registry_cas.sql — Report Registry: ACCOUNTS and TRANSACTIONS reports in a new CAS category (Dec 2026).
-- Needs 107_report_registry.sql; run after 108_report_registry_proforma_mis.sql. Safe to re-run.
--
-- Categories belong to a module (report_categories is keyed by module_code + category_code), so
-- each module with ACCOUNTS / TRANSACTIONS reports gets its own CAS category; on the main
-- Reports page they show as one "CAS Reports" group (grouped by category_code). Proforma
-- reports stay in MIS (108). The emptied ACCOUNTS / TRANSACTIONS categories are kept but no
-- longer shown, since a category without reports is not listed.

-- 1. A CAS category in every module that has an ACCOUNTS / TRANSACTIONS report (own or linked)
INSERT INTO report_categories (module_code, category_code, title, description, icon, color, sort_order)
SELECT DISTINCT x.module_code, 'CAS', 'CAS Reports', 'Account statements, balances and transaction reports', 'Wallet', 'teal', 80
FROM (
  SELECT module_code FROM report_registry
   WHERE category_code IN ('ACCOUNTS', 'TRANSACTIONS') AND report_name NOT ILIKE '%proforma%'
  UNION
  SELECT l.module_code FROM report_module_links l
    JOIN report_registry r ON r.report_id = l.report_id
   WHERE l.category_code IN ('ACCOUNTS', 'TRANSACTIONS') AND r.report_name NOT ILIKE '%proforma%'
) x
ON CONFLICT (module_code, category_code) DO NOTHING;

-- 2. Move the reports listed under their own module ...
--    (former TRANSACTIONS reports keep their order but come after the former ACCOUNTS ones;
--    only rows not yet moved match, so a re-run never shifts them twice)
UPDATE report_registry
   SET category_code = 'CAS',
       sort_order = sort_order + CASE WHEN category_code = 'TRANSACTIONS' THEN 100 ELSE 0 END,
       updated_at = now()
 WHERE category_code IN ('ACCOUNTS', 'TRANSACTIONS')
   AND report_name NOT ILIKE '%proforma%';

-- 3. ... and where they are listed on another module's page
UPDATE report_module_links l
   SET category_code = 'CAS'
  FROM report_registry r
 WHERE r.report_id = l.report_id
   AND l.category_code IN ('ACCOUNTS', 'TRANSACTIONS')
   AND r.report_name NOT ILIKE '%proforma%';

-- Check:
--   SELECT module_code, report_code, report_name FROM report_registry WHERE category_code = 'CAS' ORDER BY module_code, sort_order;
