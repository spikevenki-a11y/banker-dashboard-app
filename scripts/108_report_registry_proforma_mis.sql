-- 108_report_registry_proforma_mis.sql — Report Registry: every Proforma report in the MIS category (Dec 2026).
-- Needs 107_report_registry.sql. Safe to re-run.
--
-- Categories belong to a module (report_categories is keyed by module_code + category_code), so
-- each module that has a Proforma report gets its own MIS category; on the main Reports page
-- they all show as one "MIS Reports" group (grouped by category_code). A report is a Proforma
-- report when its name says so ("... (Proforma 9)"). Categories left without reports are
-- simply not shown.

-- 1. An MIS category in every module that has a Proforma report (listed there or linked to it)
INSERT INTO report_categories (module_code, category_code, title, description, icon, color, sort_order)
SELECT DISTINCT x.module_code, 'MIS', 'MIS Reports', 'Statutory Proforma registers and MIS annexures', 'BarChart3', 'violet', 90
FROM (
  SELECT r.module_code FROM report_registry r WHERE r.report_name ILIKE '%proforma%'
  UNION
  SELECT l.module_code FROM report_module_links l
    JOIN report_registry r ON r.report_id = l.report_id
   WHERE r.report_name ILIKE '%proforma%'
) x
ON CONFLICT (module_code, category_code) DO NOTHING;

-- Loans already had an MIS category for the annexures: widen its description (only if unchanged)
UPDATE report_categories
   SET description = 'Statutory Proforma registers and MIS annexures'
 WHERE module_code = 'LOANS' AND category_code = 'MIS'
   AND description = 'Statutory MIS annexures on loans';

-- 2. Move the Proforma reports, where they are listed under their own module ...
UPDATE report_registry
   SET category_code = 'MIS', updated_at = now()
 WHERE report_name ILIKE '%proforma%'
   AND category_code <> 'MIS';

-- 3. ... and where they are listed on another module's page (e.g. Bank Level)
UPDATE report_module_links l
   SET category_code = 'MIS'
  FROM report_registry r
 WHERE r.report_id = l.report_id
   AND r.report_name ILIKE '%proforma%'
   AND l.category_code <> 'MIS';

-- Check:
--   SELECT module_code, category_code, report_code, report_name FROM report_registry
--    WHERE report_name ILIKE '%proforma%' ORDER BY module_code, sort_order;
