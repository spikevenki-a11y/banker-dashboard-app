-- 115_report_registry_mis_annexure_1.sql — Report Registry: MIS Annexure I – Coverage of Membership (Dec 2026).
-- Needs 107_report_registry.sql and 108_report_registry_proforma_mis.sql. Seed rows only; no table changes. Safe to re-run.
--
-- Listed under Membership › MIS Reports, and also under Loans › MIS Reports next to MIS Annexure V.

-- 1. The Membership MIS category (108 normally created it already)
INSERT INTO report_categories (module_code, category_code, title, description, icon, color, sort_order)
VALUES ('MEMBERSHIP', 'MIS', 'MIS Reports', 'Statutory Proforma registers and MIS annexures', 'BarChart3', 'violet', 90)
ON CONFLICT (module_code, category_code) DO NOTHING;

-- 2. The report
INSERT INTO report_registry
  (report_code, report_name, description, module_code, category_code, report_type, route, route_params, filters, icon, sort_order)
VALUES
  ('MEM_MIS_ANNEXURE_1', 'MIS Annexure I – Coverage of Membership',
   'Members at the beginning and end of the period, admitted, ceased, borrowing members and defaulters, with SC/ST, minority and women members',
   'MEMBERSHIP', 'MIS', 'MIS', '/reports/mis/annexure-1', '{}', '{"Branch","From Date","To Date"}', 'Users', 5)
ON CONFLICT (report_code) DO NOTHING;

-- 3. Also on the Loans reports page, beside MIS Annexure V
INSERT INTO report_module_links (report_id, module_code, category_code, sort_order)
SELECT r.report_id, 'LOANS', 'MIS', 5
  FROM report_registry r
 WHERE r.report_code = 'MEM_MIS_ANNEXURE_1'
ON CONFLICT (report_id, module_code) DO NOTHING;

-- Check:
--   SELECT report_code, module_code, category_code, route, is_active FROM report_registry WHERE report_code = 'MEM_MIS_ANNEXURE_1';
--   SELECT l.module_code, l.category_code FROM report_module_links l JOIN report_registry r ON r.report_id = l.report_id
--    WHERE r.report_code = 'MEM_MIS_ANNEXURE_1';
