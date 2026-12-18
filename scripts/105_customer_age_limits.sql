-- 105_customer_age_limits.sql — Customer Age Validation (Dec 2026). Safe to re-run.
-- Minimum and maximum customer age for Create Customer and Edit Member, in the
-- Configuration module (Settings → Configurations → Customer Age Validation).
-- Missing rows → the application defaults (18 and 120, lib/customer-age.ts).
-- Existing customers' dates of birth are not changed.
INSERT INTO config_sections (id, title, description, icon, color, bg_color)
VALUES ('customer_age', 'Customer Age Validation',
        'Minimum and maximum customer age accepted on Create Customer and Edit Member',
        'UserCog', 'text-amber-600', 'bg-amber-100')
ON CONFLICT (id) DO NOTHING;

INSERT INTO config_settings (setting_id, section_id, label, value, type) VALUES
  ('customer_min_age', 'customer_age', 'Minimum Customer Age', '18', 'number'),
  ('customer_max_age', 'customer_age', 'Maximum Customer Age', '120', 'number')
ON CONFLICT (setting_id) DO NOTHING;
