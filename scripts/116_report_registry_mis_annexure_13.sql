-- 116_report_registry_mis_annexure_13.sql — Report Registry: MIS Annexure XIII – Growth in Share Capital (Dec 2026).
-- Needs 107_report_registry.sql and 108_report_registry_proforma_mis.sql. Seed rows only; no table changes. Safe to re-run.
--
-- Listed under Membership › MIS Reports.

-- 1. The Membership MIS category (108 normally created it already)
INSERT INTO report_categories (module_code, category_code, title, description, icon, color, sort_order)
VALUES ('MEMBERSHIP', 'MIS', 'MIS Reports', 'Statutory Proforma registers and MIS annexures', 'BarChart3', 'violet', 90)
ON CONFLICT (module_code, category_code) DO NOTHING;

-- 2. The report
INSERT INTO report_registry
  (report_code, report_name, description, module_code, category_code, report_type, route, route_params, filters, icon, sort_order)
VALUES
  ('MEM_MIS_ANNEXURE_13', 'MIS Annexure XIII – Growth in Share Capital',
   'Members and share capital up to the previous month, additions and reductions during the month, and totals at its end',
   'MEMBERSHIP', 'MIS', 'MIS', '/reports/mis/annexure-13', '{}', '{"Branch","Month Ended"}', 'Coins', 6)
ON CONFLICT (report_code) DO NOTHING;

-- Check:
--   SELECT report_code, module_code, category_code, route, is_active FROM report_registry WHERE report_code = 'MEM_MIS_ANNEXURE_13';
