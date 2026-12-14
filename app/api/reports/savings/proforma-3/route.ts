import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { initialsOf } from "@/lib/reports/proforma-1"
import { addressText, ageOn } from "@/lib/reports/proforma-2"
import { buildLedger, operationLabel, type P3Particulars, type P3Txn } from "@/lib/reports/proforma-3"

/**
 * GET /api/reports/savings/proforma-3?account=<account no.>&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Savings Account Ledger (Proforma 3) of one savings account of the signed-in user's branch
 * (the account is looked up within session.branch only, as every other report). Read-only.
 * Balances and columns: see lib/reports/proforma-3.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)

const str = (v: unknown) => (v == null ? "" : String(v).trim())

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch

  const sp = req.nextUrl.searchParams
  const accountNo = str(sp.get("account"))
  const from = sp.get("from") || ""
  const to = sp.get("to") || ""
  if (!accountNo) return NextResponse.json({ error: "Please enter the Account Number" }, { status: 400 })
  if (!/^[0-9A-Za-z/-]{1,20}$/.test(accountNo)) return NextResponse.json({ error: "Invalid Account Number" }, { status: 400 })
  if (!validDate(from) || !validDate(to)) {
    return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
  }
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })

  try {
    const acc = await pool.query(
      `SELECT sa.account_number, sa.membership_no::text AS membership_no, sa.available_balance,
              TO_CHAR(sa.opening_date, 'YYYY-MM-DD') AS opening_date,
              TO_CHAR(sa.account_closed_date, 'YYYY-MM-DD') AS closed_date,
              sa.account_status, sa.operation_type, sa.ref_no, ss.scheme_name,
              c.full_name, c.occupation, c.mobile_no, TO_CHAR(c.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
              ca.house_no, ca.street, ca.village, ca.thaluk, ca.district, ca.state, ca.pincode, ca.phone_no,
              ck.pan_no, ph.id AS photo_id
         FROM savings_accounts sa
         LEFT JOIN LATERAL (
           SELECT scheme_name FROM savings_schemes s WHERE s.scheme_id = sa.scheme_id
            ORDER BY (s.branch_id = sa.branch_id) DESC NULLS LAST LIMIT 1
         ) ss ON true
         LEFT JOIN LATERAL (
           SELECT customer_code FROM memberships m WHERE m.membership_no = sa.membership_no
            ORDER BY (m.branch_id = sa.branch_id) DESC NULLS LAST LIMIT 1
         ) m ON true
         LEFT JOIN LATERAL (
           SELECT * FROM customers c WHERE c.customer_code = m.customer_code
            ORDER BY (c.branch_id = sa.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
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
           SELECT d.id FROM customer_documents d
            WHERE d.customer_code = m.customer_code AND d.document_type = 'PHOTO' AND d.is_active
            ORDER BY d.created_at DESC LIMIT 1
         ) ph ON true
        WHERE sa.branch_id = $1::bigint AND sa.account_number = $2
        LIMIT 1`,
      [branchId, accountNo]
    )
    const a = acc.rows[0]
    if (!a) return NextResponse.json({ error: `Savings account ${accountNo} was not found in your branch` }, { status: 404 })
    const [txns, agg, nominees, branch, user] = await Promise.all([
      // Passed (COMPLETED) transactions from the From date on — later ones are needed to bring
      // the current balance back to the period — with the officer who passed the voucher
      pool.query(
        `SELECT st.id::text AS id, TO_CHAR(st.transaction_date, 'YYYY-MM-DD') AS date, st.transaction_type, st.voucher_type,
                st.credit_amount, st.debit_amount, st.running_balance, st.instrument_type, st.instrument_no,
                u.full_name AS approver_name, u.username AS approver_username
           FROM savings_transactions st
           LEFT JOIN LATERAL (
             SELECT checker_id FROM gl_batches g WHERE g.branch_id = st.branch_id AND g.batch_id = st.gl_batch_id LIMIT 1
           ) gb ON true
           LEFT JOIN users u ON u.id::text = gb.checker_id::text
          WHERE st.branch_id = $1::bigint AND st.account_number = $2 AND st.status = 'COMPLETED'
            AND st.transaction_date >= $3::date
          ORDER BY st.transaction_date, st.created_at, st.id`,
        [branchId, accountNo, from]
      ),
      // First passed transaction, last one up to the To date, and the net of those before the From date
      pool.query(
        `SELECT TO_CHAR(MIN(transaction_date), 'YYYY-MM-DD') AS first_date,
                TO_CHAR(MAX(transaction_date) FILTER (WHERE transaction_date <= $4::date), 'YYYY-MM-DD') AS last_date,
                COALESCE(SUM(COALESCE(credit_amount, 0) - COALESCE(debit_amount, 0)) FILTER (WHERE transaction_date < $3::date), 0) AS net_before
           FROM savings_transactions
          WHERE branch_id = $1::bigint AND account_number = $2 AND status = 'COMPLETED'`,
        [branchId, accountNo, from, to]
      ),
      pool.query(
        `SELECT nominee_name, nominee_relation FROM nominee_details
          WHERE branch_id = $1::text AND account_number = $2 ORDER BY created_at, id`,
        [String(branchId), accountNo]
      ),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const firstDate: string | null = agg.rows[0]?.first_date ?? null
    const lastDate: string | null = agg.rows[0]?.last_date ?? null
    // Nothing recorded up to the To date: the account did not exist yet
    if (a.opening_date && a.opening_date > to && !lastDate) {
      return NextResponse.json(
        { error: `Account ${accountNo} was opened on ${a.opening_date.split("-").reverse().join("-")}, after the To Date` },
        { status: 400 }
      )
    }

    const list: P3Txn[] = txns.rows.map((r: any) => ({
      id: String(r.id),
      date: r.date,
      type: str(r.transaction_type),
      voucherType: str(r.voucher_type),
      credit: Number(r.credit_amount) || 0,
      debit: Number(r.debit_amount) || 0,
      instrumentType: r.instrument_type ?? null,
      instrumentNo: r.instrument_no ?? null,
      initials: r.approver_name || r.approver_username ? initialsOf(r.approver_name, r.approver_username) : "",
      storedBalance: r.running_balance == null ? null : Number(r.running_balance),
    }))

    const ledger = buildLedger({
      currentBalance: Number(a.available_balance) || 0,
      txns: list,
      from,
      to,
      openingDate: a.opening_date ?? null,
      closedDate: a.closed_date ?? null,
      netBeforeFrom: Number(agg.rows[0]?.net_before) || 0,
      firstTxnDate: firstDate,
    })

    const noms = nominees.rows.map((r: any) => ({ name: str(r.nominee_name), relation: str(r.nominee_relation) })).filter((n) => n.name)
    const particulars: P3Particulars = {
      accountNo: str(a.account_number),
      membershipNo: str(a.membership_no),
      schemeName: str(a.scheme_name),
      name: str(a.full_name),
      occupation: str(a.occupation),
      address: addressText(a),
      telephone: str(a.mobile_no) || str(a.phone_no),
      pan: str(a.pan_no),
      nomineeName: noms.map((n) => n.name).join("; "),
      nomineeRelation: noms.map((n) => n.relation).join("; "),
      dobIfMinor: a.date_of_birth && ageOn(a.date_of_birth, to) < 18 ? a.date_of_birth : null,
      // Not recorded by the application (no guardian, standing-instruction or signatory records)
      guardian: "",
      operationalInstructions: operationLabel(a.operation_type),
      standingInstructions: "",
      authorisedInitials: "",
      registerSerialNo: str(a.ref_no),
      lastOperation: lastDate,
      openingDate: a.opening_date ?? null,
      closedDate: a.closed_date ?? null,
      status: str(a.account_status),
      photoId: a.photo_id ? String(a.photo_id) : null,
    }

    return NextResponse.json({
      success: true,
      from,
      to,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      account: particulars,
      ledger,
    })
  } catch (error) {
    console.error("[reports/savings/proforma-3]", error)
    return NextResponse.json({ error: "Failed to load the Savings Account Ledger" }, { status: 500 })
  }
}
