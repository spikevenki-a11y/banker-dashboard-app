import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { requireAuditAccess } from "@/lib/auth/require-role"
import { parseAuditRange } from "@/lib/audit/params"

// GET ?from&to&limit — user administration events (user created, role changed,
// activated/deactivated) from user_audit_logs, for users of the session's branch.
// Audit module: Auditor and Admin only.
export async function GET(req: NextRequest) {
  const auth = await requireAuditAccess()
  if (auth instanceof NextResponse) return auth
  const { session } = auth

  const range = parseAuditRange(req.nextUrl.searchParams)
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 })

  try {
    const { rows } = await pool.query(
      `SELECT l.id, l.created_at, l.action, l.ip_address,
              a.username AS actor_username, a.full_name AS actor_name,
              t.username AS target_username, t.full_name AS target_name, t.role AS target_role
       FROM user_audit_logs l
       LEFT JOIN users a ON a.id = l.staff_id
       LEFT JOIN users t ON t.id = l.entity_id
       WHERE l.entity = 'users'
         AND (t.branch_id = $1 OR a.branch_id = $1)
         AND l.created_at >= $2::date
         AND l.created_at < $3::date + 1
       ORDER BY l.created_at DESC
       LIMIT $4`,
      [session.branch, range.from, range.to, range.limit]
    )
    return NextResponse.json({ success: true, data: rows })
  } catch (e) {
    console.error("[audit/user-admin-log]", e)
    return NextResponse.json({ error: "Failed to load the user administration log" }, { status: 500 })
  }
}
