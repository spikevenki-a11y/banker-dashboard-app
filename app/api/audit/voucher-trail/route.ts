import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { requireAuditAccess } from "@/lib/auth/require-role"
import { parseAuditRange } from "@/lib/audit/params"

const STATUSES = new Set(["PENDING", "APPROVED", "COMPLETED", "POSTED", "REJECTED"])

// GET ?from&to&limit&status — maker/checker trail of GL vouchers at the
// session's branch, by business date: who created each voucher, who approved or
// rejected it, and when. Audit module: Auditor and Admin only.
export async function GET(req: NextRequest) {
  const auth = await requireAuditAccess()
  if (auth instanceof NextResponse) return auth
  const { session } = auth

  const params = req.nextUrl.searchParams
  const range = parseAuditRange(params)
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 })

  const statusParam = (params.get("status") || "").toUpperCase()
  if (statusParam && !STATUSES.has(statusParam)) {
    return NextResponse.json({ error: "Unknown status" }, { status: 400 })
  }

  try {
    // Makers/checkers are users.id (current login) or staff_users.id (older rows).
    const { rows } = await pool.query(
      `SELECT b.batch_id, b.voucher_id, b.business_date, b.voucher_type, b.status,
              b.created_at, b.approved_at,
              COALESCE(mu.full_name, ms.full_name) AS maker_name,
              COALESCE(mu.username, ms.employee_code) AS maker_code,
              COALESCE(cu.full_name, cs.full_name) AS checker_name,
              COALESCE(cu.username, cs.employee_code) AS checker_code,
              (b.maker_id IS NOT NULL AND b.maker_id = b.checker_id) AS self_verified,
              COALESCE(t.total_debit, 0) AS total_debit,
              COALESCE(t.total_credit, 0) AS total_credit
       FROM gl_batches b
       LEFT JOIN users mu ON mu.id = b.maker_id
       LEFT JOIN staff_users ms ON ms.id = b.maker_id
       LEFT JOIN users cu ON cu.id = b.checker_id
       LEFT JOIN staff_users cs ON cs.id = b.checker_id
       LEFT JOIN LATERAL (
         SELECT SUM(l.debit_amount) AS total_debit, SUM(l.credit_amount) AS total_credit
         FROM gl_batch_lines l
         WHERE l.branch_id = b.branch_id AND l.batch_id = b.batch_id
       ) t ON true
       WHERE b.branch_id = $1
         AND b.business_date BETWEEN $2::date AND $3::date
         AND ($4::text = '' OR b.status = $4)
       ORDER BY b.business_date DESC, b.batch_id DESC
       LIMIT $5`,
      [session.branch, range.from, range.to, statusParam, range.limit]
    )
    return NextResponse.json({
      success: true,
      data: rows.map((r: any) => ({
        ...r,
        total_debit: Number(r.total_debit),
        total_credit: Number(r.total_credit),
      })),
    })
  } catch (e) {
    console.error("[audit/voucher-trail]", e)
    return NextResponse.json({ error: "Failed to load the voucher trail" }, { status: 500 })
  }
}
