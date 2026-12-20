-- 110_report_registry_proforma_8.sql — Report Registry: Short Term Loan Ledger (Proforma 8) (Dec 2026).
-- Needs 107_report_registry.sql and 108_report_registry_proforma_mis.sql. Safe to re-run.
--
-- Listed with the other loan Proformas in Loans › MIS Reports, just before the MT/LT ledger
-- (Proforma 9, sort order 60). Report screen: app/reports/loans/proforma-8.

INSERT INTO report_registry
  (report_code, report_name, description, module_code, category_code, report_type, route, route_params, filters, icon, sort_order)
VALUES
  ('LN_LEDGER_P8', 'Short Term Loan Ledger (Proforma 8)',
   'Ledger of short term and jewel loans: particulars, deposit and gold security, gold bags, disbursements, recoveries, balances, products and interest due / received',
   'LOANS', 'MIS', 'LEDGER', '/reports/loans/proforma-8', '{}', '{"Scheme","Loan","From Date","To Date"}', 'NotebookText', 55)
ON CONFLICT (report_code) DO NOTHING;

-- Check:
--   SELECT report_code, report_name, category_code, sort_order FROM report_registry WHERE module_code = 'LOANS' ORDER BY category_code, sort_order;
