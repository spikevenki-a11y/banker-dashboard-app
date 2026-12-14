import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { P25_TYPES, buildRegister, isP25Type, periodLabel, schemeText, type P25AccountRow, type P25Closure, type P25TypeKey } from "@/lib/reports/proforma-25"

/**
 * GET /api/reports/deposits/proforma-25?from=YYYY-MM-DD&to=YYYY-MM-DD[&type=TERM|RECURRING|REINVESTMENT]
 *
 * Maturity Register for Term, Recurring and Reinvestment Deposits (Proforma 25) of the signed-in
 * user's branch (session.branch, as every other report). Read-only. What is included and how
 * each amount is found: lib/reports/proforma-25.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))

// The scheme of a deposit (scheme ids are per branch; the deposit's own branch first)
const SCHEME = `LEFT JOIN LATERAL (
    SELECT s.scheme_name, s.category_id, s.deposit_gl_account, s.interest_expense_gl_account FROM deposit_schemes s
     WHERE s.scheme_id = da.schemeid ORDER BY (s.branch_id = da.branch_id) DESC NULLS LAST LIMIT 1
  ) ds ON true`

// The contractual maturity of a deposit: its term or recurring details, by the account's own type
const DETAILS = `LEFT JOIN LATERAL (
    SELECT td.maturitydate, td.maturityamount FROM term_deposit_details td
     WHERE td.accountnumber = da.accountnumber AND UPPER(COALESCE(da.deposittype, '')) <> 'RECURRING' LIMIT 1
  ) td ON true
  LEFT JOIN LATERAL (
    SELECT rd.maturitydate, rd.maturityamount FROM recurring_deposit_details rd
     WHERE rd.accountnumber = da.accountnumber AND UPPER(COALESCE(da.deposittype, '')) = 'RECURRING' LIMIT 1
  ) rd ON true`

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  const from = sp.get("from") || ""
  const to = sp.get("to") || ""
  const type = str(sp.get("type")).toUpperCase()
  if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
  if (type && type !== "ALL" && !isP25Type(type)) return NextResponse.json({ error: "Invalid deposit type" }, { status: 400 })
  const types: P25TypeKey[] = isP25Type(type) ? [type] : P25_TYPES.map((t) => t.key)

  try {
    // Deposits of the branch whose contractual maturity date falls in the period
    const accounts = await pool.query(
      `SELECT da.accountnumber::text AS account_no, da.membership_no::text AS membership_no, da.accountstatus,
              TO_CHAR(da.accountopendate, 'YYYY-MM-DD') AS open_date, TO_CHAR(da.accountclosedate, 'YYYY-MM-DD') AS close_date,
              da.clearbalance, da.interestdueforpayment,
              ds.scheme_name, cat.category_code, ds.deposit_gl_account, ds.interest_expense_gl_account,
              TO_CHAR(COALESCE(td.maturitydate, rd.maturitydate), 'YYYY-MM-DD') AS maturity_date,
              CASE WHEN td.maturitydate IS NOT NULL THEN td.maturityamount ELSE rd.maturityamount END AS maturity_amount,
              c.full_name,
              (SELECT COALESCE(SUM(x.debit_amount), 0) FROM deposit_transactions x
                WHERE x.branch_id = da.branch_id AND x.accountnumber = da.accountnumber
                  AND x.transaction_type = 'INTEREST_PAYOUT' AND x.status = 'COMPLETED'
                  AND x.transaction_date <= COALESCE(td.maturitydate, rd.maturitydate)) AS interest_paid_before
         FROM deposit_account da
         ${SCHEME}
         LEFT JOIN deposit_scheme_categories cat ON cat.category_id = ds.category_id
         ${DETAILS}
         LEFT JOIN LATERAL (
           SELECT customer_code FROM memberships m WHERE m.membership_no = da.membership_no
            ORDER BY (m.branch_id = da.branch_id) DESC NULLS LAST LIMIT 1
         ) m ON true
         LEFT JOIN LATERAL (
           SELECT full_name FROM customers c WHERE c.customer_code = m.customer_code
            ORDER BY (c.branch_id = da.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
         ) c ON true
        WHERE da.branch_id = $1::bigint
          AND COALESCE(da.accountstatus, -1) NOT IN (0, 11)
          AND COALESCE(td.maturitydate, rd.maturitydate) BETWEEN $2::date AND $3::date
        ORDER BY COALESCE(td.maturitydate, rd.maturitydate), da.accountopendate, da.accountnumber`,
      [branchId, from, to]
    )

    const accountNos = accounts.rows.map((r: any) => str(r.account_no))
    // Closure vouchers of those deposits, with each voucher's net payout for the deposit from its
    // GL lines: deposit GL debit + interest-due debit − premature penalty credit (as posted by
    // Deposit Closure); the savings / cash side is the same amount
    const [closures, branch, user] = await Promise.all([
      accountNos.length
        ? pool.query(
            `SELECT dt.id::text AS id, dt.accountnumber::text AS account_no, dt.status,
                    TO_CHAR(dt.transaction_date, 'YYYY-MM-DD') AS date, dt.gl_batch_id::text AS batch_id,
                    dt.voucher_no::text AS voucher_no, dt.debit_amount,
                    (SELECT SUM(l.debit_amount - l.credit_amount) FROM gl_batch_lines l
                      WHERE l.branch_id = dt.branch_id AND l.batch_id = dt.gl_batch_id AND l.ref_account_id = dt.accountnumber
                        AND l.accountcode::text IN (TRIM(ds.deposit_gl_account::text), TRIM(ds.interest_expense_gl_account::text))) AS gl_paid
               FROM deposit_transactions dt
               JOIN deposit_account da ON da.branch_id = dt.branch_id AND da.accountnumber = dt.accountnumber
               ${SCHEME}
              WHERE dt.branch_id = $1::bigint AND dt.transaction_type = 'CLOSURE'
                AND dt.accountnumber::text = ANY($2::text[])
              ORDER BY dt.transaction_date, dt.created_at, dt.id`,
            [branchId, accountNos]
          )
        : Promise.resolve({ rows: [] as any[] }),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const byAccount = new Map<string, P25Closure[]>()
    for (const r of closures.rows as any[]) {
      const list = byAccount.get(str(r.account_no)) ?? []
      list.push({
        id: str(r.id),
        status: str(r.status).toUpperCase(),
        date: r.date,
        batchId: str(r.batch_id),
        voucherNo: str(r.voucher_no),
        glPaid: numOrNull(r.gl_paid),
        debitAmount: Number(r.debit_amount) || 0,
      })
      byAccount.set(str(r.account_no), list)
    }

    const rows: P25AccountRow[] = accounts.rows.map((r: any) => ({
      accountNo: str(r.account_no),
      membershipNo: str(r.membership_no),
      depositorName: str(r.full_name),
      schemeName: str(r.scheme_name),
      categoryCode: r.category_code ?? null,
      accountStatus: Number(r.accountstatus),
      openDate: r.open_date ?? null,
      maturityDate: r.maturity_date,
      maturityAmount: numOrNull(r.maturity_amount),
      clearBalance: Number(r.clearbalance) || 0,
      interestDue: Number(r.interestdueforpayment) || 0,
      interestPaidBeforeMaturity: Number(r.interest_paid_before) || 0,
      closeDate: r.close_date ?? null,
      closures: byAccount.get(str(r.account_no)) ?? [],
    }))

    return NextResponse.json({
      success: true,
      from,
      to,
      types,
      schemeName: schemeText(types),
      periodLabel: periodLabel(from, to),
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      register: buildRegister(rows, types),
    })
  } catch (error) {
    console.error("[reports/deposits/proforma-25]", error)
    return NextResponse.json({ error: "Failed to load the Maturity Register" }, { status: 500 })
  }
}
