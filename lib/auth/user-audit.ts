import "server-only"
import pool from "@/lib/connection/db"

// Records a user-administration event (user created, role changed, account
// activated/deactivated) in user_audit_logs. Best effort: the change itself
// has already been committed, so a logging failure is reported, not thrown.
export async function logUserAdminEvent(opts: {
  actorId: string
  action: string
  targetUserId: string
  request: Request
}): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO user_audit_logs (staff_id, action, entity, entity_id, ip_address)
       VALUES ($1, $2, 'users', $3, $4)`,
      [opts.actorId, opts.action, opts.targetUserId, opts.request.headers.get("x-forwarded-for")]
    )
  } catch (error) {
    console.error("[user-audit] failed to record event:", opts.action, error)
  }
}
