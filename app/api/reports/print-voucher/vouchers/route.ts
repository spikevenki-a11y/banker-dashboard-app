import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"

// GET ?date=YYYY-MM-DD — the vouchers that can be printed for that business date in the
// user's branch, for the Print Voucher dropdown. Same rules as /api/reports/print-voucher:
// a GL batch (voucher) of this branch with that business date that has at least one
// transaction line. Status is not restricted, as the print API does not restrict it.
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const date = new URL(request.url).searchParams.get("date")?.trim() || ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    return NextResponse.json({ error: "A valid date (YYYY-MM-DD) is required" }, { status: 400 })
  }

  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (gb.voucher_id)
              gb.voucher_id   AS voucher_no,
              gb.voucher_type,
              gb.status,
              (SELECT COALESCE(SUM(gbl.debit_amount), 0)::float8
                 FROM gl_batch_lines gbl
                WHERE gbl.batch_id = gb.batch_id AND gbl.business_date = gb.business_date
                  AND gbl.branch_id = gb.branch_id) AS amount
         FROM gl_batches gb
        WHERE gb.business_date = $1
          AND gb.branch_id = $2
          AND gb.voucher_id IS NOT NULL
          AND EXISTS (
                SELECT 1 FROM gl_batch_lines gbl
                 WHERE gbl.batch_id = gb.batch_id AND gbl.business_date = gb.business_date
                   AND gbl.branch_id = gb.branch_id)
        ORDER BY gb.voucher_id, gb.created_at`,
      [date, session.branch]
    )

    return NextResponse.json({
      success: true,
      date,
      vouchers: rows.map((r) => ({
        voucherNo: Number(r.voucher_no),
        voucherType: r.voucher_type ?? null,
        status: r.status ?? null,
        amount: r.amount == null ? null : Number(r.amount),
      })),
    })
  } catch (error) {
    console.error("Print voucher list error:", error)
    return NextResponse.json({ error: "Failed to load vouchers for the selected date" }, { status: 500 })
  }
}
