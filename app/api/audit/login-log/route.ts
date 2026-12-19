import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { requireAuditAccess } from "@/lib/auth/require-role"
import { parseAuditRange } from "@/lib/audit/params"

// GET ?from&to&limit&result=all|success|failed — login attempts at the
// session's branch, from staff_login_audit. Audit module: Auditor and Admin only.
export async function GET(req: NextRequest) {
  const auth = await requireAuditAccess()
  if (auth instanceof NextResponse) return auth
  const { session } = auth

  const params = req.nextUrl.searchParams
  const range = parseAuditRange(params)
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 })

  const result = params.get("result") || "all"
  if (!["all", "success", "failed"].includes(result)) {
    return NextResponse.json({ error: "result must be all, success or failed" }, { status: 400 })
  }
  const success = result === "all" ? null : result === "success"

  try {
    const { rows } = await pool.query(
      `SELECT s.id, s.login_time, s.success, s.failure_reason, s.ip_address,
              u.username, u.full_name, u.role
       FROM staff_login_audit s
       LEFT JOIN users u ON u.id = s.staff_id
       WHERE s.branch_id = $1
         AND s.login_time >= $2::date
         AND s.login_time < $3::date + 1
         AND ($4::boolean IS NULL OR s.success = $4)
       ORDER BY s.login_time DESC
       LIMIT $5`,
      [session.branch, range.from, range.to, success, range.limit]
    )
    return NextResponse.json({ success: true, data: rows })
  } catch (e) {
    console.error("[audit/login-log]", e)
    return NextResponse.json({ error: "Failed to load the login log" }, { status: 500 })
  }
}
