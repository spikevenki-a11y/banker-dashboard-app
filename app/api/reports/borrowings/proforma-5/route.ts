import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { initialsOf } from "@/lib/reports/proforma-1"
import { buildReport, type P5Account, type P5GlCheck, type P5Txn } from "@/lib/reports/proforma-5"

/**
 * GET /api/reports/borrowings/proforma-5?from=YYYY-MM-DD&to=YYYY-MM-DD[&scheme=ALL|<borrowing head>]
 * GET /api/reports/borrowings/proforma-5?list=schemes   — the branch's borrowing heads
 *
 * Borrowings Ledger (Proforma 5) of the signed-in user's branch (session.branch, as every other
 * report). Read-only. How the ledger is made: lib/reports/proforma-5.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const num = (v: unknown) => Number(v) || 0

const INTEREST_PAID_GL = "41000000"
const OTHER_EXPENSES_GL = "43000000"

/** Borrowing heads of the branch: the Borrowings ledgers (under 13000000) and any head an account uses. */
async function headsOf(branchId: unknown): Promise<{ code: string; name: string }[]> {
  const { rows } = await pool.query(
    `SELECT h.code, COALESCE(c.accountname, 'Borrowing head ' || h.code) AS name
       FROM (SELECT accountcode::text AS code FROM chart_of_accounts
              WHERE parentaccountcode = 13000000 AND isledger = '1' AND branch_id = $1::bigint
             UNION
             SELECT TRIM(borrowing_head) FROM borrowing_master
              WHERE branch_id = $1::int AND COALESCE(TRIM(borrowing_head), '') <> '') h
       LEFT JOIN chart_of_accounts c ON c.branch_id = $1::bigint AND c.accountcode::text = h.code
      ORDER BY h.code`,
    [branchId]
  )
  return rows.map((r: any) => ({ code: str(r.code), name: str(r.name) }))
}

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  try {
    const heads = await headsOf(branchId)
    if (sp.get("list") === "schemes") return NextResponse.json({ success: true, schemes: heads })

    const param = str(sp.get("scheme")) || "ALL"
    const scope = param.toUpperCase() === "ALL" ? heads : heads.filter((h) => h.code === param)
    if (param.toUpperCase() !== "ALL" && !scope.length) {
      return NextResponse.json({ error: /^\d{1,12}$/.test(param) ? "The selected borrowing type is not a borrowing head of this branch" : "Invalid scheme" }, { status: 400 })
    }

    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
    if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })

    const [branch, user, accRes, txnRes, glRes] = await Promise.all([
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
      pool.query(
        `SELECT account_number, TRIM(borrowing_head) AS head, type_of_borrowing, description, purpose, reference_number,
                amount_sanctioned, rate_of_interest, TO_CHAR(date_of_sanction, 'YYYY-MM-DD') AS date_of_sanction,
                repayment_type, number_of_installments, moratorium_months, moratorium_interest,
                TO_CHAR(repayment_start_date, 'YYYY-MM-DD') AS repayment_start_date,
                TO_CHAR(installment_start_date, 'YYYY-MM-DD') AS installment_start_date
           FROM borrowing_master WHERE branch_id = $1::int ORDER BY created_date, id`,
        [branchId]
      ),
      // Every borrowing transaction of the branch up to the To Date, with its GL voucher: the batch
      // whose lines carry this account and this kind of entry on that date (the voucher number
      // stored on the transaction may be one typed in), else the batch of that voucher number
      pool.query(
        `SELECT t.id::text AS id, t.account_number, TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
                TO_CHAR(t.created_date, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS seq, LOWER(TRIM(t.transaction_type)) AS type,
                t.drawal_amount, t.repayment_amount, t.interest_amount, t.charge_amount, t.iod_amount, t.penal_interest_amount,
                t.voucher_no, t.voucher_type, t.status, COALESCE(g1.status, g2.status) AS voucher_status,
                u.full_name AS checker_name, u.username AS checker_username
           FROM borrowing_transactions t
           LEFT JOIN LATERAL (
             SELECT b.status, b.checker_id FROM gl_batches b
              WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date
                AND EXISTS (SELECT 1 FROM gl_batch_lines l
                             WHERE l.branch_id = b.branch_id AND l.batch_id = b.batch_id AND l.ref_account_id::text = t.account_number
                               AND l.narration LIKE (CASE WHEN LOWER(t.transaction_type) = 'drawal' THEN 'Borrowing Drawal - ' ELSE 'Borrowing Repayment - ' END) || t.account_number || '%')
              ORDER BY (b.voucher_id::text = t.voucher_no) DESC, (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
           ) g1 ON true
           LEFT JOIN LATERAL (
             SELECT b.status, b.checker_id FROM gl_batches b
              WHERE g1.status IS NULL AND b.branch_id = t.branch_id AND b.business_date = t.transaction_date AND b.voucher_id::text = t.voucher_no
              ORDER BY (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
           ) g2 ON true
           LEFT JOIN users u ON u.id::text = COALESCE(g1.checker_id, g2.checker_id)::text
          WHERE t.branch_id = $1::int AND t.transaction_date <= $2::date`,
        [branchId, to]
      ),
      // Passed GL postings of the period on the borrowing accounts, by the account's head
      pool.query(
        `SELECT TRIM(bm.borrowing_head) AS head,
                SUM(CASE WHEN l.accountcode::text = TRIM(bm.borrowing_head) THEN l.debit_amount ELSE 0 END) AS debit,
                SUM(CASE WHEN l.accountcode::text = TRIM(bm.borrowing_head) THEN l.credit_amount ELSE 0 END) AS credit,
                SUM(CASE WHEN l.accountcode::text = $4 THEN l.debit_amount - l.credit_amount ELSE 0 END) AS interest,
                SUM(CASE WHEN l.accountcode::text = $5 THEN l.debit_amount - l.credit_amount ELSE 0 END) AS other
           FROM gl_batch_lines l
           JOIN gl_batches b ON b.branch_id = l.branch_id AND b.batch_id = l.batch_id AND b.status = 'COMPLETED'
           JOIN (SELECT DISTINCT ON (account_number) account_number, borrowing_head FROM borrowing_master
                  WHERE branch_id = $1::int ORDER BY account_number, created_date, id) bm ON bm.account_number = l.ref_account_id::text
          WHERE l.branch_id = $1::bigint AND l.business_date BETWEEN $2::date AND $3::date
            AND (l.narration LIKE 'Borrowing Drawal - %' OR l.narration LIKE 'Borrowing Repayment - %')
          GROUP BY 1`,
        [branchId, from, to, INTEREST_PAID_GL, OTHER_EXPENSES_GL]
      ),
    ])

    const accounts: P5Account[] = accRes.rows.map((r: any) => ({
      accountNumber: str(r.account_number),
      head: str(r.head),
      typeOfBorrowing: str(r.type_of_borrowing),
      purpose: str(r.purpose),
      referenceNumber: str(r.reference_number),
      description: str(r.description),
      amount_sanctioned: r.amount_sanctioned,
      rate_of_interest: r.rate_of_interest,
      date_of_sanction: r.date_of_sanction,
      repayment_type: r.repayment_type,
      number_of_installments: r.number_of_installments,
      moratorium_months: r.moratorium_months,
      moratorium_interest: r.moratorium_interest,
      repayment_start_date: r.repayment_start_date,
      installment_start_date: r.installment_start_date,
    }))
    const txns: P5Txn[] = txnRes.rows.map((r: any) => ({
      id: str(r.id),
      accountNumber: str(r.account_number),
      date: str(r.date),
      seq: str(r.seq),
      type: str(r.type),
      drawal: num(r.drawal_amount),
      repayment: num(r.repayment_amount),
      interest: num(r.interest_amount),
      charge: num(r.charge_amount),
      iod: num(r.iod_amount),
      penal: num(r.penal_interest_amount),
      voucherNo: r.voucher_no == null ? null : str(r.voucher_no),
      voucherType: r.voucher_type == null ? null : str(r.voucher_type),
      status: r.status == null ? null : str(r.status),
      voucherStatus: r.voucher_status ?? null,
      initials: r.checker_name || r.checker_username ? initialsOf(r.checker_name, r.checker_username) : "",
    }))
    const gl: P5GlCheck[] = glRes.rows.map((r: any) => ({ head: str(r.head), debit: num(r.debit), credit: num(r.credit), interest: num(r.interest), other: num(r.other) }))

    const report = buildReport(accounts, txns, scope, from, to, { gl })

    return NextResponse.json({
      success: true,
      from,
      to,
      scheme: scope.length === 1 && param.toUpperCase() !== "ALL" ? scope[0].code : "ALL",
      schemeName: param.toUpperCase() === "ALL" ? "All Borrowings" : scope[0].name,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      report,
    })
  } catch (error) {
    console.error("[reports/borrowings/proforma-5]", error)
    return NextResponse.json({ error: "Failed to load the Borrowings Ledger" }, { status: 500 })
  }
}
