import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { initialsOf } from "@/lib/reports/proforma-1"
import { MONTHLY_FREQUENCIES, buildRegister, type P22AccountInfo, type P22PaymentRow } from "@/lib/reports/proforma-22"

/**
 * GET /api/reports/deposits/proforma-22?from=YYYY-MM-DD&to=YYYY-MM-DD[&scheme=<scheme id>][&account=<F.D. No.>]
 * GET /api/reports/deposits/proforma-22?schemes=1   → the branch's monthly-interest deposit schemes
 *
 * Monthly Interest Payment Register – Fixed Deposits (Proforma 22) of the signed-in user's branch
 * (session.branch, as every other report). Read-only. What is included: lib/reports/proforma-22.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const MONTHLY = [...MONTHLY_FREQUENCIES]

// The scheme of a deposit (scheme ids are per branch; the deposit's own branch first)
const SCHEME = `LEFT JOIN LATERAL (
    SELECT s.scheme_id, s.scheme_name, s.interest_frequency, s.interest_payable_gl_account FROM deposit_schemes s
     WHERE s.scheme_id = da.schemeid ORDER BY (s.branch_id = da.branch_id) DESC NULLS LAST LIMIT 1
  ) ds ON true`
const IS_MONTHLY = `UPPER(TRIM(COALESCE(ds.interest_frequency, ''))) = ANY($MONTHLY::text[])`

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  try {
    const schemesQuery = () =>
      pool.query(
        `SELECT scheme_id::text AS id, scheme_name AS name FROM deposit_schemes
          WHERE branch_id = $1::bigint AND UPPER(TRIM(COALESCE(interest_frequency, ''))) = ANY($2::text[])
          ORDER BY scheme_name`,
        [branchId, MONTHLY]
      )
    if (sp.get("schemes")) return NextResponse.json({ success: true, schemes: (await schemesQuery()).rows })

    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    const scheme = str(sp.get("scheme"))
    const account = str(sp.get("account"))
    if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
    if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
    if (scheme && !/^\d{1,9}$/.test(scheme)) return NextResponse.json({ error: "Invalid scheme" }, { status: 400 })
    if (account && !/^\d{1,16}$/.test(account)) return NextResponse.json({ error: "Invalid F.D. No." }, { status: 400 })

    // $1 branch, $2 from, $3 to, $4 monthly codes, $5 scheme ('' = all), $6 account ('' = all)
    const params = [branchId, from, to, MONTHLY, scheme, account]
    const filters = `AND ($5 = '' OR da.schemeid = NULLIF($5, '')::numeric) AND ($6 = '' OR da.accountnumber = NULLIF($6, '')::numeric)`
    const monthly = IS_MONTHLY.replace("$MONTHLY", "$4")

    const [payments, excluded, schemes, branch, user] = await Promise.all([
      // Passed monthly interest payments in the period, with the passing officer, the savings
      // account(s) the same voucher credited and the Interest Payable GL debit of that voucher
      pool.query(
        `SELECT dt.id::text AS id, dt.accountnumber::text AS account_no, TO_CHAR(dt.transaction_date, 'YYYY-MM-DD') AS date,
                dt.debit_amount AS amount, dt.voucher_type, dt.voucher_no::text AS voucher_no,
                u.full_name AS approver_name, u.username AS approver_username,
                ROW_NUMBER() OVER (ORDER BY dt.transaction_date, dt.created_at, dt.id) AS seq,
                COALESCE((
                  SELECT array_agg(DISTINCT s.account_number::text) FROM savings_transactions s
                   WHERE s.branch_id = dt.branch_id AND s.gl_batch_id = dt.gl_batch_id AND s.status <> 'REJECTED'
                     AND s.narration = 'Interest Payment credit from Deposit A/c ' || dt.accountnumber::text
                ), '{}') AS savings_accounts,
                -- The voucher's Interest Payable debit for this deposit; when one voucher carries
                -- several payouts of the deposit, each is matched only if the totals agree
                (SELECT CASE WHEN g.gl = p.paid THEN dt.debit_amount ELSE g.gl END
                   FROM (SELECT SUM(l.debit_amount) AS gl FROM gl_batch_lines l
                          WHERE l.branch_id = dt.branch_id AND l.batch_id = dt.gl_batch_id
                            AND l.ref_account_id = dt.accountnumber AND l.accountcode::text = TRIM(ds.interest_payable_gl_account::text)
                            AND l.debit_amount > 0) g,
                        (SELECT SUM(x.debit_amount) AS paid FROM deposit_transactions x
                          WHERE x.branch_id = dt.branch_id AND x.gl_batch_id = dt.gl_batch_id AND x.accountnumber = dt.accountnumber
                            AND x.transaction_type = 'INTEREST_PAYOUT' AND x.status = 'COMPLETED') p) AS gl_amount
           FROM deposit_transactions dt
           JOIN deposit_account da ON da.branch_id = dt.branch_id AND da.accountnumber = dt.accountnumber
           ${SCHEME}
           LEFT JOIN LATERAL (
             SELECT checker_id FROM gl_batches g WHERE g.branch_id = dt.branch_id AND g.batch_id = dt.gl_batch_id LIMIT 1
           ) gb ON true
           LEFT JOIN users u ON u.id::text = gb.checker_id::text
          WHERE dt.branch_id = $1::bigint AND dt.transaction_type = 'INTEREST_PAYOUT' AND dt.status = 'COMPLETED'
            AND dt.transaction_date BETWEEN $2::date AND $3::date AND ${monthly} ${filters}
          ORDER BY dt.transaction_date, dt.created_at, dt.id`,
        params
      ),
      // Left out, so the screen can say so: unverified / rejected monthly payments, and passed
      // payments on schemes that do not pay monthly
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE ${monthly} AND dt.status = 'PENDING') AS pending,
                COUNT(*) FILTER (WHERE ${monthly} AND dt.status = 'REJECTED') AS rejected,
                COUNT(*) FILTER (WHERE NOT (${monthly}) AND dt.status = 'COMPLETED') AS other,
                COALESCE(SUM(dt.debit_amount) FILTER (WHERE NOT (${monthly}) AND dt.status = 'COMPLETED'), 0) AS other_amount
           FROM deposit_transactions dt
           JOIN deposit_account da ON da.branch_id = dt.branch_id AND da.accountnumber = dt.accountnumber
           ${SCHEME}
          WHERE dt.branch_id = $1::bigint AND dt.transaction_type = 'INTEREST_PAYOUT'
            AND dt.transaction_date BETWEEN $2::date AND $3::date ${filters}`,
        params
      ),
      schemesQuery(),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const rows: P22PaymentRow[] = payments.rows.map((r: any) => ({
      id: String(r.id),
      accountNo: str(r.account_no),
      date: r.date,
      amount: Number(r.amount) || 0,
      voucherType: str(r.voucher_type),
      voucherNo: str(r.voucher_no),
      initials: r.approver_name || r.approver_username ? initialsOf(r.approver_name, r.approver_username) : "",
      savingsAccounts: Array.isArray(r.savings_accounts) ? r.savings_accounts.map(String) : [],
      glAmount: r.gl_amount == null ? null : Number(r.gl_amount),
      seq: Number(r.seq) || 0,
    }))

    // Particulars of the deposits that were paid
    const accounts = [...new Set(rows.map((r) => r.accountNo))]
    const info = accounts.length
      ? await pool.query(
          `SELECT da.accountnumber::text AS account_no, da.membership_no::text AS membership_no,
                  ds.scheme_id::text AS scheme_id, ds.scheme_name, TO_CHAR(td.maturitydate, 'YYYY-MM-DD') AS maturity_date, c.full_name,
                  (SELECT TO_CHAR(MIN(x.transaction_date), 'YYYY-MM-DD') FROM deposit_transactions x
                    WHERE x.branch_id = da.branch_id AND x.accountnumber = da.accountnumber AND x.transaction_type = 'INTEREST_PAYOUT'
                      AND x.status = 'COMPLETED' AND x.transaction_date <= $3::date
                      AND EXISTS (SELECT 1 FROM savings_transactions s
                                   WHERE s.branch_id = x.branch_id AND s.gl_batch_id = x.gl_batch_id AND s.status <> 'REJECTED'
                                     AND s.narration = 'Interest Payment credit from Deposit A/c ' || x.accountnumber::text)) AS first_transfer
             FROM deposit_account da
             ${SCHEME}
             LEFT JOIN term_deposit_details td ON td.accountnumber = da.accountnumber
             LEFT JOIN LATERAL (
               SELECT customer_code FROM memberships m WHERE m.membership_no = da.membership_no
                ORDER BY (m.branch_id = da.branch_id) DESC NULLS LAST LIMIT 1
             ) m ON true
             LEFT JOIN LATERAL (
               SELECT full_name FROM customers c WHERE c.customer_code = m.customer_code
                ORDER BY (c.branch_id = da.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
             ) c ON true
            WHERE da.branch_id = $1::bigint AND da.accountnumber::text = ANY($2::text[])`,
          [branchId, accounts, to]
        )
      : { rows: [] }
    const infoList: P22AccountInfo[] = info.rows.map((r: any) => ({
      accountNo: str(r.account_no),
      depositorName: str(r.full_name),
      membershipNo: str(r.membership_no),
      schemeId: str(r.scheme_id),
      schemeName: str(r.scheme_name),
      maturityDate: r.maturity_date ?? null,
      firstTransferDate: r.first_transfer ?? null,
    }))

    const e = excluded.rows[0] ?? {}
    const register = buildRegister(rows, infoList, {
      pending: Number(e.pending) || 0,
      rejected: Number(e.rejected) || 0,
      otherFrequency: Number(e.other) || 0,
      otherFrequencyAmount: Number(e.other_amount) || 0,
    })
    const schemeName = scheme ? str(schemes.rows.find((s: any) => s.id === scheme)?.name) : ""

    return NextResponse.json({
      success: true,
      from,
      to,
      scheme: scheme || null,
      // The reference prints the scheme in the header; all monthly schemes when none is chosen
      schemeName: schemeName || "Fixed Deposit (Monthly Interest)",
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      schemes: schemes.rows,
      register,
    })
  } catch (error) {
    console.error("[reports/deposits/proforma-22]", error)
    return NextResponse.json({ error: "Failed to load the Monthly Interest Payment Register" }, { status: 500 })
  }
}
