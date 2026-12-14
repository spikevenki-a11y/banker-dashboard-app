import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { TYPE_FILTERS, asOnDateFor, buildRegister, typeFilterKey, type P26Loan, type P26Txn } from "@/lib/reports/proforma-26"

/**
 * GET /api/reports/loans/proforma-26?from=YYYY-MM-DD&to=YYYY-MM-DD[&scheme=ALL|T-<LT|MT|ST|GOLD|OTHER>|<scheme id>]
 * GET /api/reports/loans/proforma-26?list=schemes   — the branch's loan schemes and loan types
 *
 * Register for Acknowledgement of Debt (Proforma 26) of the signed-in user's branch (session.branch,
 * as every other report). Read-only. How the register is made: lib/reports/proforma-26.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))

type Scheme = { schemeId: number; schemeName: string; loanType: string; typeKey: string }

async function schemesOf(branchId: unknown): Promise<Scheme[]> {
  const { rows } = await pool.query(
    `SELECT scheme_id, scheme_name, loan_type FROM loan_schemes WHERE branch_id = $1::bigint ORDER BY scheme_id`,
    [branchId]
  )
  return rows.map((r: any) => ({
    schemeId: Number(r.scheme_id),
    schemeName: str(r.scheme_name),
    loanType: str(r.loan_type),
    typeKey: typeFilterKey(r.loan_type),
  }))
}

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  try {
    const schemes = await schemesOf(branchId)
    if (sp.get("list") === "schemes") {
      const types = TYPE_FILTERS.filter((t) => schemes.some((s) => s.typeKey === t.key))
      return NextResponse.json({ success: true, schemes, types })
    }

    const param = str(sp.get("scheme")).toUpperCase() || "ALL"
    let scope: Scheme[]
    let schemeName: string
    if (param === "ALL") {
      scope = schemes
      schemeName = "All Loans"
    } else if (/^T-(LT|MT|ST|GOLD|OTHER)$/.test(param)) {
      const key = param.slice(2)
      scope = schemes.filter((s) => s.typeKey === key)
      schemeName = TYPE_FILTERS.find((t) => t.key === key)!.label
      if (!scope.length) return NextResponse.json({ error: "This branch has no scheme of the selected loan type" }, { status: 400 })
    } else if (/^\d{1,9}$/.test(param)) {
      const s = schemes.find((x) => x.schemeId === Number(param))
      if (!s) return NextResponse.json({ error: "The selected scheme is not a loan scheme of this branch" }, { status: 400 })
      scope = [s]
      schemeName = s.schemeName
    } else {
      return NextResponse.json({ error: "Invalid scheme" }, { status: 400 })
    }

    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
    if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
    const asOn = asOnDateFor(to)
    const businessDate = str(session.businessDate).slice(0, 10)
    if (businessDate && asOn > businessDate) {
      return NextResponse.json({ error: `The financial year ending ${asOn.split("-").reverse().join("-")} has not closed yet` }, { status: 400 })
    }

    const info = new Map(scope.map((s) => [s.schemeId, s]))
    const [branch, user, loanRes] = await Promise.all([
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
      scope.length
        ? pool.query(
            // Loans of the schemes disbursed (any voucher status) by the As on date, with the borrower,
            // the ledger up to that date and whether anything happened after it
            `SELECT la.loan_application_id::text AS loan_no, la.membership_no, la.scheme_id, la.loan_outstanding, c.full_name,
                    (SELECT COALESCE(json_agg(x ORDER BY x.date, x.seq), '[]'::json) FROM (
                       SELECT t.transaction_type AS type, TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
                              TO_CHAR(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS seq,
                              t.voucher_no::text AS voucher_no, g.status AS voucher_status,
                              COALESCE(t.debit_amount, 0) AS debit, COALESCE(t.credit_principal_amount, 0) AS principal
                         FROM loan_transaction_details t
                         LEFT JOIN LATERAL (
                           SELECT b.status FROM gl_batches b
                            WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date AND b.voucher_id = t.voucher_no
                            ORDER BY (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
                         ) g ON true
                        WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text
                          AND t.transaction_type IN ('DISBURSEMENT', 'REPAYMENT') AND t.transaction_date <= $3::date
                    ) x) AS txns,
                    EXISTS (SELECT 1 FROM loan_transaction_details t
                             WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text
                               AND t.transaction_date > $3::date) AS later_activity
               FROM loan_applications la
               LEFT JOIN LATERAL (
                 SELECT m.customer_code FROM memberships m WHERE m.membership_no::text = TRIM(la.membership_no)
                  ORDER BY (m.branch_id = la.branch_id) DESC NULLS LAST LIMIT 1
               ) m ON true
               LEFT JOIN LATERAL (
                 SELECT c.full_name FROM customers c WHERE TRIM(c.customer_code) = TRIM(m.customer_code)
                  ORDER BY (c.branch_id = la.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
               ) c ON true
              WHERE la.branch_id = $1::bigint AND la.scheme_id = ANY($2::int[])
                AND EXISTS (SELECT 1 FROM loan_transaction_details t
                             WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text
                               AND t.transaction_type = 'DISBURSEMENT' AND t.transaction_date <= $3::date)
              ORDER BY la.loan_application_id`,
            [branchId, scope.map((s) => s.schemeId), asOn]
          )
        : Promise.resolve({ rows: [] as any[] }),
    ])

    const loans: P26Loan[] = loanRes.rows.map((r: any) => {
      const s = info.get(Number(r.scheme_id))
      return {
        loanNo: str(r.loan_no),
        membershipNo: str(r.membership_no),
        borrower: str(r.full_name),
        schemeId: Number(r.scheme_id),
        schemeName: s?.schemeName ?? "",
        loanType: s?.loanType ?? "",
        txns: (r.txns ?? []).map(
          (t: any): P26Txn => ({
            type: str(t.type) === "REPAYMENT" ? "REPAYMENT" : "DISBURSEMENT",
            date: str(t.date),
            seq: str(t.seq),
            voucherNo: t.voucher_no ?? null,
            voucherStatus: t.voucher_status ?? null,
            debit: Number(t.debit) || 0,
            principal: Number(t.principal) || 0,
          })
        ),
        currentOutstanding: num(r.loan_outstanding),
        laterActivity: !!r.later_activity,
      }
    })

    const register = buildRegister(loans, asOn)

    return NextResponse.json({
      success: true,
      from,
      to,
      asOn,
      scheme: param,
      schemeName,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      register,
    })
  } catch (error) {
    console.error("[reports/loans/proforma-26]", error)
    return NextResponse.json({ error: "Failed to load the Register for Acknowledgement of Debt" }, { status: 500 })
  }
}
