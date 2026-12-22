import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildShareHistory, type ShareTxnInput } from "@/lib/share-history"
import { toPaise, toRupees } from "@/lib/money"

// Share Capital transaction history of one member, for Members → View Member →
// Liabilities → Share Capital → View. Read-only; the session's branch only.
// Posting rules and transaction names: lib/share-history.ts.

const querySchema = z.object({
  membership_no: z.string().trim().min(1, "Membership number is required").max(30, "Invalid membership number"),
})

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const parsed = querySchema.safeParse({
    membership_no: new URL(req.url).searchParams.get("membership_no") ?? "",
  })
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request" }, { status: 400 })
  }
  const membershipNo = parsed.data.membership_no
  const branchId = session.branch

  try {
    const [memberResult, txnResult, shareResult, cfgResult] = await Promise.all([
      pool.query(
        `SELECT 1 FROM memberships
          WHERE CAST(membership_no AS TEXT) = $1 AND branch_id = $2
          LIMIT 1`,
        [membershipNo, branchId]
      ),
      // posting order: business date, then entry time
      pool.query(
        `SELECT t.id,
                TO_CHAR(t.business_date, 'YYYY-MM-DD') AS date,
                t.voucher_no, t.voucher_type,
                t.credit_amount, t.debit_amount,
                t.status, t.narration
           FROM member_share_transactions t
          WHERE CAST(t.membership_no AS TEXT) = $1 AND t.branch_id = $2
          ORDER BY t.business_date ASC, t.created_at ASC, t.id ASC`,
        [membershipNo, branchId]
      ),
      // approved balance the Liabilities row shows
      pool.query(
        `SELECT share_balance FROM member_shares
          WHERE CAST(membership_no AS TEXT) = $1 AND branch_id = $2
          LIMIT 1`,
        [membershipNo, branchId]
      ),
      // value of one share in force on the business date (else the latest) — as the Share Capital Ledger
      pool.query(
        `SELECT share_face_value FROM config_share
          WHERE branch_id = $1 AND COALESCE(is_active, true)
          ORDER BY (effective_from IS NULL OR effective_from <= $2::date) DESC, effective_from DESC NULLS LAST
          LIMIT 1`,
        [branchId, session.businessDate]
      ),
    ])

    if (memberResult.rows.length === 0) {
      return NextResponse.json({ error: "Member not found in this branch" }, { status: 404 })
    }

    const txns: ShareTxnInput[] = txnResult.rows.map((r) => ({
      id: r.id,
      date: String(r.date),
      voucherNo: r.voucher_no ?? null,
      voucherType: r.voucher_type ?? null,
      credit: r.credit_amount,
      debit: r.debit_amount,
      status: r.status,
      narration: r.narration ?? null,
    }))
    const faceRaw = cfgResult.rows[0]?.share_face_value
    const faceValue = faceRaw == null ? null : toRupees(toPaise(faceRaw))
    const history = buildShareHistory(txns, faceValue)
    const shareRow = shareResult.rows[0]

    return NextResponse.json({
      success: true,
      membership_no: membershipNo,
      face_value: faceValue,
      // member_shares.share_balance, to flag any difference from the approved transactions
      share_balance: shareRow ? toRupees(toPaise(shareRow.share_balance)) : null,
      ...history,
    })
  } catch (error) {
    console.error("Failed to load share capital history:", error)
    return NextResponse.json({ error: "Failed to load share capital history" }, { status: 500 })
  }
}
