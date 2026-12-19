import "server-only"
// Report Bot access, read from the database on every request (a role change or deactivation
// applies at once — the session's copy of the role is never trusted for this), and the audit
// trail of personal data shown.
import pool from "@/lib/connection/db"
import { KYC_UNMASK, KYC_VIEW, type ReportAccess } from "./access"

const ADMIN_ROLE = "admin"

/**
 * The user's KYC permissions via role_permissions (keyed by users.role), as requirePermission
 * reads them; the administrator has every permission, as there. Null = inactive / unknown user.
 * Fails closed: an error means no access.
 */
export async function loadReportAccess(userId: string): Promise<(ReportAccess & { role: string }) | null> {
  const { rows } = await pool.query(
    `SELECT usr.role,
            EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role = usr.role AND rp.permission_code = $2) AS view,
            EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role = usr.role AND rp.permission_code = $3) AS unmask
       FROM users usr
      WHERE usr.id = $1 AND usr.is_active = true`,
    [userId, KYC_VIEW, KYC_UNMASK]
  )
  const r = rows[0]
  if (!r) return null
  const admin = r.role === ADMIN_ROLE
  // unmasking implies viewing
  const canUnmask = admin || !!r.unmask
  return { role: r.role, canViewKyc: admin || !!r.view || canUnmask, canUnmask }
}

export type KycAuditEvent = {
  userId: string
  /** REPORT_BOT_KYC_VIEW (masked) · REPORT_BOT_KYC_UNMASK (full) · REPORT_BOT_KYC_EXPORT */
  action: "REPORT_BOT_KYC_VIEW" | "REPORT_BOT_KYC_UNMASK" | "REPORT_BOT_KYC_EXPORT"
  fields: string[]
  rows: number
  purpose?: string | null
  ip?: string | null
}

/**
 * One line in user_audit_logs (the app's audit log; entity 'report_bot'). The details — which
 * columns, how many rows, the stated purpose — go in the action text, as the table has no
 * details column. Returns false when it could not be written: the caller must not show
 * unmasked data it could not record.
 */
export async function auditKycAccess(e: KycAuditEvent): Promise<boolean> {
  const action = [
    e.action,
    `fields=${e.fields.join(",")}`,
    `rows=${e.rows}`,
    ...(e.purpose ? [`purpose=${e.purpose.replace(/\s+/g, " ").slice(0, 300)}`] : []),
  ].join(" | ")
  try {
    await pool.query(
      `INSERT INTO user_audit_logs (staff_id, action, entity, entity_id, ip_address) VALUES ($1, $2, 'report_bot', NULL, $3)`,
      [e.userId, action, e.ip ?? null]
    )
    return true
  } catch (error) {
    console.error("[report-bot] KYC audit log failed:", error)
    return false
  }
}
