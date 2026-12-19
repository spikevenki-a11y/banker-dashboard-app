-- Auditor role (read-only access to audit-related modules).
--
-- The role is the string 'auditor' in users.role. What an auditor can reach is
-- defined in code (lib/auth/role-access.ts) and enforced by the proxy on every
-- page and API request, default-deny. No role_permissions rows are granted on
-- purpose: requirePermission() checks (e.g. MEMBER_VIEW) must keep refusing it.
--
-- Safe to run more than once.

-- Audit trail for user administration (user created, role changed,
-- activated/deactivated). Same shape as in 009_user_and_roles.sql.
CREATE TABLE IF NOT EXISTS user_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID,
    action TEXT,
    entity TEXT,
    entity_id UUID,
    ip_address TEXT,
    created_at TIMESTAMP DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_audit_logs_entity ON user_audit_logs (entity, entity_id, created_at DESC);

-- Register the role in the role master (hierarchy level 5 – Auditor, as planned
-- in 009). role_code is UNIQUE, so this never creates a duplicate.
DO $$
BEGIN
  IF to_regclass('public.staff_roles') IS NOT NULL THEN
    INSERT INTO staff_roles (role_code, role_name, hierarchy_level)
    VALUES ('AUDITOR', 'Auditor', 5)
    ON CONFLICT (role_code) DO NOTHING;
  END IF;
END $$;
