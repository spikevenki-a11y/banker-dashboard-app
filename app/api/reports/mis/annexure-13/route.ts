import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { toPaise } from "@/lib/money"
import { buildAnnexure13, type A13Member, type A13ShareTxn } from "@/lib/reports/mis-annexure-13"

/**
 * GET /api/reports/mis/annexure-13?to=YYYY-MM-DD
 *
 * MIS Annexure XIII (Growth in Share Capital) of the signed-in user's branch (session.branch, as
 * every other report) for the month of the To Date. Read-only. What is counted and how: see
 * lib/reports/mis-annexure-13.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())

type MemberRow = { membership_no: string; member_type: string | null; join_date: string | null; close_date: string | null; status: string | null }
type ShareRow = { membership_no: string; date: string; credit_amount: string | null; debit_amount: string | null }

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch

  const to = req.nextUrl.searchParams.get("to") || ""
  if (!validDate(to)) return NextResponse.json({ error: "Please select a valid month end date" }, { status: 400 })

  const client = await pool.connect()
  try {
    await client.query("BEGIN READ ONLY")
    await client.query("SET LOCAL statement_timeout = '60s'")
    const [members, shares, branch, user] = await Promise.all([
      client.query<MemberRow>(
        `SELECT membership_no::text AS membership_no, member_type, TO_CHAR(join_date, 'YYYY-MM-DD') AS join_date,
                TO_CHAR(close_date, 'YYYY-MM-DD') AS close_date, status
           FROM memberships WHERE branch_id = $1::bigint`,
        [branchId]
      ),
      // Approved share transactions (posted to the share balance), as the Share Capital Ledger
      client.query<ShareRow>(
        `SELECT membership_no::text AS membership_no, TO_CHAR(business_date, 'YYYY-MM-DD') AS date, credit_amount, debit_amount
           FROM member_share_transactions
          WHERE branch_id = $1::bigint AND status = 'COMPLETED' AND business_date <= $2::date`,
        [branchId, to]
      ),
      client.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      client.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])
    await client.query("COMMIT")

    const memberRows: A13Member[] = members.rows.map((r) => ({
      membershipNo: str(r.membership_no),
      memberType: r.member_type,
      joinDate: r.join_date,
      closeDate: r.close_date,
      status: r.status,
    }))
    const shareRows: A13ShareTxn[] = shares.rows.map((r) => ({
      membershipNo: str(r.membership_no),
      date: r.date,
      credit: toPaise(r.credit_amount),
      debit: toPaise(r.debit_amount),
    }))

    return NextResponse.json({
      success: true,
      to,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      report: buildAnnexure13({ to, members: memberRows, shares: shareRows }),
    })
  } catch (error) {
    try { await client.query("ROLLBACK") } catch { /* ignore */ }
    console.error("[reports/mis/annexure-13]", error)
    return NextResponse.json({ error: "Failed to load MIS Annexure XIII" }, { status: 500 })
  } finally {
    client.release()
  }
}
