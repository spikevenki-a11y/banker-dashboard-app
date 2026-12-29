import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildProforma1, initialsOf, type P1Member, type P1Txn } from "@/lib/reports/proforma-1"
import { membershipNoFilter } from "@/lib/reports/proforma-2"

/**
 * GET /api/reports/shares/proforma-1?from=YYYY-MM-DD&to=YYYY-MM-DD[&member=<membership no>]
 *
 * Share Capital Ledger (Proforma 1) for the signed-in user's branch (the same branch rule as
 * every other report). Read-only: built by lib/reports/proforma-1.ts from the approved
 * (COMPLETED) share transactions — the ones posted to member_shares.share_balance — with the
 * members' names and board resolutions and the branch's share face value.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch

  const sp = req.nextUrl.searchParams
  const from = sp.get("from") || ""
  const to = sp.get("to") || ""
  if (!validDate(from) || !validDate(to)) {
    return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
  }
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
  // Optional: the ledger of one member (blank = every member)
  const member = membershipNoFilter(sp.get("member"))
  if (member === undefined) return NextResponse.json({ error: "Invalid membership number" }, { status: 400 })

  try {
    if (member) {
      const { rows } = await pool.query(`SELECT 1 FROM memberships WHERE branch_id = $1 AND membership_no::text = $2 LIMIT 1`, [branchId, member])
      if (!rows.length) return NextResponse.json({ error: `Membership No ${member} was not found in this branch.` }, { status: 404 })
    }
    const [{ rows: txnRows }, { rows: memberRows }, { rows: [cfg] }, { rows: [branch] }, { rows: [user] }] = await Promise.all([
      // Approved share transactions up to the To date, in posting order, with the officer who
      // approved the voucher (for the Initials column)
      pool.query(
        `SELECT t.id, t.membership_no::text AS membership_no, TO_CHAR(t.business_date, 'YYYY-MM-DD') AS date,
                t.voucher_no, t.credit_amount, t.debit_amount, u.full_name AS approver_name, u.username AS approver_username
           FROM member_share_transactions t
           LEFT JOIN LATERAL (
             SELECT gb.checker_id FROM gl_batches gb
              WHERE gb.branch_id = t.branch_id AND gb.batch_id = t.gl_batch_id
              LIMIT 1
           ) gb ON true
           LEFT JOIN users u ON u.id::text = gb.checker_id::text
          WHERE t.branch_id = $1 AND t.status = 'COMPLETED' AND t.business_date <= $2::date
            AND ($3::text IS NULL OR t.membership_no::text = $3::text)
          ORDER BY t.membership_no, t.business_date, t.created_at, t.id`,
        [branchId, to, member]
      ),
      // The members concerned: name and the board resolution that admitted them
      pool.query(
        `SELECT m.membership_no::text AS membership_no, c.full_name, m.board_resolution_number,
                TO_CHAR(m.board_resolution_date, 'YYYY-MM-DD') AS board_resolution_date
           FROM memberships m
           LEFT JOIN customers c ON c.customer_code = m.customer_code
          WHERE m.branch_id = $1
            AND m.membership_no IN (
              SELECT DISTINCT membership_no FROM member_share_transactions
               WHERE branch_id = $1 AND status = 'COMPLETED' AND business_date <= $2::date
                 AND ($3::text IS NULL OR membership_no::text = $3::text)
            )`,
        [branchId, to, member]
      ),
      // Value of one share: the active configuration in force at the To date (else the latest)
      pool.query(
        `SELECT share_face_value FROM config_share
          WHERE branch_id = $1 AND COALESCE(is_active, true)
          ORDER BY (effective_from IS NULL OR effective_from <= $2::date) DESC, effective_from DESC NULLS LAST
          LIMIT 1`,
        [branchId, to]
      ),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const members: P1Member[] = memberRows.map((r: any) => ({
      membershipNo: String(r.membership_no),
      name: String(r.full_name ?? "").trim(),
      boardResolutionNo: r.board_resolution_number ?? null,
      boardResolutionDate: r.board_resolution_date ?? null,
    }))
    const txns: P1Txn[] = txnRows.map((r: any) => ({
      id: String(r.id),
      membershipNo: String(r.membership_no),
      date: String(r.date),
      voucherNo: r.voucher_no == null ? null : String(r.voucher_no),
      credit: Number(r.credit_amount ?? 0),
      debit: Number(r.debit_amount ?? 0),
      initials: initialsOf(r.approver_name, r.approver_username),
    }))
    const faceValue = cfg?.share_face_value == null ? null : Number(cfg.share_face_value)

    const report = buildProforma1(members, txns, from, to, faceValue)

    return NextResponse.json({
      success: true,
      from,
      to,
      membershipNo: member,
      // The society the ledger is for: the branch master's name (as on every printed register)
      societyName: String(branch?.branch_name || branch?.bank_name || "").trim(),
      generatedBy: String(user?.username || user?.full_name || "").trim(),
      ...report,
    })
  } catch (error) {
    console.error("[reports/shares/proforma-1]", error)
    return NextResponse.json({ error: "Failed to load the Share Capital Ledger" }, { status: 500 })
  }
}
