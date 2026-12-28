import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { initialsOf } from "@/lib/reports/proforma-1"
import {
  addressText,
  buildHistory,
  genderText,
  membershipNoFilter,
  nomineeItems,
  sortRegister,
  type P2Entry,
  type P2Member,
  type P2Nominee,
} from "@/lib/reports/proforma-2"

/**
 * GET /api/reports/members/proforma-2?from=YYYY-MM-DD&to=YYYY-MM-DD[&membership_no=…]
 *
 * With membership_no the register is for that one member of the branch, whatever its join
 * date (From is then not needed); its history is still up to the To date.
 *
 * Membership Register (Proforma 2) for the signed-in user's branch (the same branch rule as
 * every other report): every membership registered (join_date) in the period, whatever its
 * status now, with the member's particulars, nominee, photo reference and the history of share
 * capital, borrowings and deposits up to the To date. Read-only; see lib/reports/proforma-2.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)

// Which memberships are in the register ($1 branch, $2 from, $3 to, $4 membership no or null):
// one member when $4 is given, else every membership registered in the period
const SELECTED = (m: string) =>
  `(CASE WHEN $4::text IS NULL THEN ${m}join_date BETWEEN $2::date AND $3::date ELSE ${m}membership_no::text = $4::text END)`
const IN_PERIOD = `SELECT membership_no FROM memberships WHERE branch_id = $1::bigint AND ${SELECTED("")}`

// The officer who approved a voucher (gl_batches.checker_id), for the Initial column
const APPROVER = `LEFT JOIN users u ON u.id::text = gb.checker_id::text`

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch

  const sp = req.nextUrl.searchParams
  const membershipNo = membershipNoFilter(sp.get("membership_no"))
  if (membershipNo === undefined) {
    return NextResponse.json({ error: "Please enter a valid Membership No" }, { status: 400 })
  }
  const to = sp.get("to") || ""
  // A single member's register has no period: From is not used (reported as the To date)
  const from = membershipNo ? to : sp.get("from") || ""
  if (!validDate(from) || !validDate(to)) {
    return NextResponse.json(
      { error: membershipNo ? "Please select a valid To Date" : "Please select a valid From Date and To Date" },
      { status: 400 }
    )
  }
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
  const p = [branchId, from, to, membershipNo]

  try {
    const [members, nominees, shares, loans, deposits, count, branch, user] = await Promise.all([
      // One row per membership: each related table contributes at most one row (LATERAL … LIMIT 1)
      pool.query(
        `SELECT m.membership_no::text AS membership_no, TO_CHAR(m.join_date, 'YYYY-MM-DD') AS join_date, m.status,
                TRIM(m.customer_code) AS customer_code, m.board_resolution_number,
                TO_CHAR(m.board_resolution_date, 'YYYY-MM-DD') AS board_resolution_date,
                c.full_name, c.gender, TO_CHAR(c.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, c.father_name, c.spouse_name,
                c.qualification, c.qualification_details, c.caste_category, c.occupation, c.mobile_no,
                ca.house_no, ca.street, ca.village, ca.thaluk, ca.district, ca.state, ca.pincode, ca.phone_no,
                ck.ration_no, ck.pan_no, to_jsonb(ck) ->> 'voter_id' AS voter_id,
                sb.accounts AS sb_accounts, ph.id AS photo_id
           FROM memberships m
           LEFT JOIN LATERAL (
             SELECT * FROM customers c WHERE c.customer_code = m.customer_code
              ORDER BY (c.branch_id = m.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
           ) c ON true
           LEFT JOIN LATERAL (
             SELECT * FROM customer_address a WHERE a.customer_code = m.customer_code
              ORDER BY a.is_active DESC NULLS LAST, a.updated_at DESC NULLS LAST LIMIT 1
           ) ca ON true
           LEFT JOIN LATERAL (
             SELECT * FROM customer_kycdetails k WHERE k.customer_code = m.customer_code
              ORDER BY k.is_active DESC NULLS LAST, k.updated_at DESC NULLS LAST LIMIT 1
           ) ck ON true
           LEFT JOIN LATERAL (
             SELECT string_agg(sa.account_number, ', ' ORDER BY sa.opening_date, sa.account_number) AS accounts
               FROM savings_accounts sa
              WHERE sa.membership_no = m.membership_no AND sa.branch_id = m.branch_id
                AND UPPER(COALESCE(sa.account_status, '')) <> 'CLOSED'
           ) sb ON true
           LEFT JOIN LATERAL (
             SELECT d.id FROM customer_documents d
              WHERE d.customer_code = m.customer_code AND d.document_type = 'PHOTO' AND d.is_active
              ORDER BY d.created_at DESC LIMIT 1
           ) ph ON true
          WHERE m.branch_id = $1 AND ${SELECTED("m.")}`,
        p
      ),
      // Nominees of the membership itself (nominee_details keyed by membership no.)
      pool.query(
        `SELECT nd.account_number AS membership_no, nd.nominee_name, nd.nominee_address, nd.nominee_relation,
                TO_CHAR(nd.nominee_dob, 'YYYY-MM-DD') AS nominee_dob, nd.nominee_age,
                TO_CHAR(nd.created_at, 'YYYY-MM-DD') AS created_on
           FROM nominee_details nd
          WHERE nd.branch_id = $1::text AND nd.account_number IN (SELECT membership_no::text FROM (${IN_PERIOD}) x)
          ORDER BY nd.created_at, nd.id`,
        p
      ),
      // Share capital: approved share deposits (+) and withdrawals (−) up to the To date
      pool.query(
        `SELECT t.membership_no::text AS membership_no, TO_CHAR(t.business_date, 'YYYY-MM-DD') AS date,
                t.credit_amount - t.debit_amount AS amount, t.debit_amount > 0 AS withdrawal,
                u.full_name AS approver_name, u.username AS approver_username
           FROM member_share_transactions t
           LEFT JOIN LATERAL (SELECT checker_id FROM gl_batches g WHERE g.branch_id = t.branch_id AND g.batch_id = t.gl_batch_id LIMIT 1) gb ON true
           ${APPROVER}
          WHERE t.branch_id = $1 AND t.status = 'COMPLETED' AND t.business_date <= $3::date
            AND t.membership_no IN (${IN_PERIOD})`,
        p
      ),
      // Borrowings: loan disbursements up to the To date, with the loan scheme
      pool.query(
        `SELECT la.membership_no::text AS membership_no, TO_CHAR(ltd.transaction_date, 'YYYY-MM-DD') AS date,
                ltd.debit_amount AS amount, ls.scheme_name, u.full_name AS approver_name, u.username AS approver_username
           FROM loan_transaction_details ltd
           JOIN loan_applications la ON CAST(la.loan_application_id AS TEXT) = CAST(ltd.loan_account_no AS TEXT) AND la.branch_id = ltd.branch_id
           LEFT JOIN LATERAL (
             SELECT scheme_name FROM loan_schemes s WHERE s.scheme_id = la.scheme_id ORDER BY (s.branch_id = la.branch_id) DESC LIMIT 1
           ) ls ON true
           LEFT JOIN LATERAL (
             SELECT checker_id FROM gl_batches g
              WHERE g.branch_id = ltd.branch_id AND g.business_date = ltd.transaction_date AND g.voucher_id = ltd.voucher_no LIMIT 1
           ) gb ON true
           ${APPROVER}
          WHERE ltd.branch_id = $1 AND ltd.transaction_type = 'DISBURSEMENT' AND ltd.transaction_date <= $3::date
            AND la.membership_no::text IN (SELECT membership_no::text FROM (${IN_PERIOD}) x)`,
        p
      ),
      // Deposits kept: completed deposits into the member's term / recurring deposit accounts
      pool.query(
        `SELECT da.membership_no::text AS membership_no, TO_CHAR(dt.transaction_date, 'YYYY-MM-DD') AS date,
                dt.credit_amount AS amount, da.deposittype, u.full_name AS approver_name, u.username AS approver_username
           FROM deposit_transactions dt
           JOIN deposit_account da ON da.accountnumber = dt.accountnumber AND da.branch_id = dt.branch_id
           LEFT JOIN LATERAL (SELECT checker_id FROM gl_batches g WHERE g.branch_id = dt.branch_id AND g.batch_id = dt.gl_batch_id LIMIT 1) gb ON true
           ${APPROVER}
          WHERE dt.branch_id = $1 AND dt.transaction_type = 'DEPOSIT' AND dt.status = 'COMPLETED' AND dt.transaction_date <= $3::date
            AND da.membership_no IN (${IN_PERIOD})`,
        p
      ),
      pool.query(`SELECT COUNT(*)::int AS n FROM memberships WHERE branch_id = $1 AND ${SELECTED("")}`, p),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    if (membershipNo && members.rows.length === 0) {
      return NextResponse.json({ error: `Membership No ${membershipNo} was not found in this branch.` }, { status: 404 })
    }

    const nomineesOf = new Map<string, P2Nominee[]>()
    for (const r of nominees.rows as any[]) {
      const list = nomineesOf.get(String(r.membership_no)) ?? nomineesOf.set(String(r.membership_no), []).get(String(r.membership_no))!
      list.push({
        name: r.nominee_name ?? "",
        address: r.nominee_address ?? "",
        relation: r.nominee_relation ?? "",
        dob: r.nominee_dob ?? null,
        age: r.nominee_age == null ? null : Number(r.nominee_age),
        createdOn: r.created_on ?? null,
      })
    }

    const ini = (r: any) => initialsOf(r.approver_name, r.approver_username)
    const entries: P2Entry[] = [
      ...shares.rows.map((r: any): P2Entry => ({
        membershipNo: String(r.membership_no), date: r.date, kind: "share", amount: Number(r.amount),
        remark: r.withdrawal ? "Share Withdrawal" : "", initials: ini(r),
      })),
      ...loans.rows.map((r: any): P2Entry => ({
        membershipNo: String(r.membership_no), date: r.date, kind: "loan", amount: Number(r.amount),
        remark: r.scheme_name ?? "Loan", initials: ini(r),
      })),
      ...deposits.rows.map((r: any): P2Entry => ({
        membershipNo: String(r.membership_no), date: r.date, kind: "deposit", amount: Number(r.amount),
        remark: String(r.deposittype).toUpperCase() === "RECURRING" ? "RD" : "FD", initials: ini(r),
      })),
    ]
    const history = buildHistory(entries)

    const str = (v: unknown) => (v == null ? "" : String(v).trim())
    const list: P2Member[] = members.rows.map((r: any) => {
      const no = String(r.membership_no)
      return {
        membershipNo: no,
        joinDate: r.join_date,
        status: str(r.status),
        customerCode: str(r.customer_code),
        boardResolution: [str(r.board_resolution_number), r.board_resolution_date ? r.board_resolution_date.split("-").reverse().join("-") : ""]
          .filter(Boolean).join(" / "),
        name: str(r.full_name),
        gender: genderText(r.gender),
        dateOfBirth: r.date_of_birth ?? null,
        fatherOrHusbandName: str(r.father_name) || str(r.spouse_name),
        qualification: str(r.qualification) || str(r.qualification_details),
        community: str(r.caste_category),
        occupation: str(r.occupation),
        address: addressText(r),
        rationCardNo: str(r.ration_no),
        voterId: str(r.voter_id),
        pan: str(r.pan_no),
        sbAccountNos: str(r.sb_accounts),
        telephone: str(r.mobile_no) || str(r.phone_no),
        ...nomineeItems(nomineesOf.get(no) ?? [], to),
        photoId: r.photo_id ? String(r.photo_id) : null,
        history: history.get(no) ?? [],
      }
    })

    return NextResponse.json({
      success: true,
      from,
      to,
      membershipNo,
      // The society the register is for: the branch master's name (as on every printed register)
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      members: sortRegister(list),
      registeredCount: count.rows[0]?.n ?? 0,
    })
  } catch (error) {
    console.error("[reports/members/proforma-2]", error)
    return NextResponse.json({ error: "Failed to load the Membership Register" }, { status: 500 })
  }
}
