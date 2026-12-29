import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildShareHistory } from "@/lib/share-history"

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const branchId = session.branch

    const { searchParams } = new URL(request.url)
    const membershipNo = searchParams.get("membership_no")
    const type = searchParams.get("type") // DEPOSIT | WITHDRAWAL
    const limit = parseInt(searchParams.get("limit") || "10")

    if (!membershipNo) {
      return NextResponse.json({ error: "Membership number is required" }, { status: 400 })
    }

    // Rejected entries were never posted: not listed
    const conditions = ["mst.membership_no = $1", "mst.branch_id = $2", "UPPER(COALESCE(mst.status, '')) <> 'REJECTED'"]
    const params: any[] = [membershipNo, branchId]

    if (type === "DEPOSIT") {
      conditions.push("mst.credit_amount > 0")
    } else if (type === "WITHDRAWAL") {
      conditions.push("mst.debit_amount > 0")
    }

    params.push(limit)

    const [{ rows }, { rows: all }] = await Promise.all([
      pool.query(
        `SELECT mst.*
         FROM member_share_transactions mst
         WHERE ${conditions.join(" AND ")}
         ORDER BY mst.business_date DESC, mst.created_at DESC
         LIMIT $${params.length}`,
        params
      ),
      // The member's whole history in posting order, for the balance after each row
      pool.query(
        `SELECT mst.id, TO_CHAR(mst.business_date, 'YYYY-MM-DD') AS date, mst.voucher_no, mst.voucher_type,
                mst.credit_amount, mst.debit_amount, mst.status, mst.narration
         FROM member_share_transactions mst
         WHERE mst.membership_no = $1 AND mst.branch_id = $2
         ORDER BY mst.business_date ASC, mst.created_at ASC, mst.id ASC`,
        [membershipNo, branchId]
      ),
    ])

    // Approved share balance after each row (lib/share-history.ts): null while it awaits
    // verification; rejected rows were never posted and have none.
    const history = buildShareHistory(
      all.map((r: any) => ({
        id: r.id,
        date: r.date,
        voucherNo: r.voucher_no,
        voucherType: r.voucher_type,
        credit: r.credit_amount,
        debit: r.debit_amount,
        status: r.status,
        narration: r.narration,
      })),
      null
    )
    const balanceById = new Map(history.rows.map((h) => [h.id, h.runningBalance]))
    const transactions = rows.map((r: any) => ({ ...r, running_balance: balanceById.get(String(r.id)) ?? null }))

    return NextResponse.json({ transactions })
  } catch (error) {
    console.error("Failed to fetch share transactions:", error)
    return NextResponse.json({ error: "Failed to fetch share transactions" }, { status: 500 })
  }
}
