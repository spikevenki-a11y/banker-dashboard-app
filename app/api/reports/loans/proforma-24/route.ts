import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildRegister, isGoldLoanType, type P24Event, type P24Loan } from "@/lib/reports/proforma-24"

/**
 * GET /api/reports/loans/proforma-24?from=YYYY-MM-DD&to=YYYY-MM-DD[&scheme=ALL|<scheme id>]
 * GET /api/reports/loans/proforma-24?list=schemes   — the branch's jewel (gold) loan schemes
 *
 * Gold Stock Register (Proforma 24) of the signed-in user's branch (session.branch, as every
 * other report). Read-only. How each movement is found: lib/reports/proforma-24.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))

/** A gold security: security type GOLD with its packet details, not deleted. */
const GOLD_SECURITY = `FROM loan_securities ls
  JOIN loan_scheme_security_master sm ON sm.security_id = ls.security_type_id AND UPPER(TRIM(sm.security_code)) = 'GOLD'
  JOIN security_gold_details gd ON gd.security_id = ls.id
 WHERE ls.branch_id = la.branch_id AND ls.loan_application_id = la.loan_application_id AND COALESCE(ls.is_deleted, false) = false`

type Scheme = { schemeId: number; schemeName: string; loanType: string }

/** Jewel loan schemes of the branch: loan type Gold Loan, or any scheme with gold-secured loans. */
async function goldSchemes(branchId: unknown): Promise<Scheme[]> {
  const { rows } = await pool.query(
    `SELECT s.scheme_id, s.scheme_name, s.loan_type,
            EXISTS (SELECT 1 FROM loan_applications la WHERE la.branch_id = s.branch_id AND la.scheme_id = s.scheme_id
                       AND EXISTS (SELECT 1 ${GOLD_SECURITY})) AS has_gold
       FROM loan_schemes s WHERE s.branch_id = $1::bigint ORDER BY s.scheme_id`,
    [branchId]
  )
  return rows
    .filter((r: any) => isGoldLoanType(r.loan_type) || r.has_gold)
    .map((r: any) => ({ schemeId: Number(r.scheme_id), schemeName: str(r.scheme_name), loanType: str(r.loan_type) }))
}

const EVENT = (type: string, order: string) => `
  SELECT TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date, TO_CHAR(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS seq,
         t.voucher_no::text AS voucher_no, g.status AS voucher_status
    FROM loan_transaction_details t
    LEFT JOIN LATERAL (
      SELECT b.status FROM gl_batches b
       WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date AND b.voucher_id = t.voucher_no
       ORDER BY (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
    ) g ON true
   WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text AND t.transaction_type = '${type}'
   ${order}`

const ev = (r: any): P24Event | null => (r && r.date ? { date: r.date, seq: str(r.seq), voucherNo: r.voucher_no ?? null, voucherStatus: r.voucher_status ?? null } : null)

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  try {
    const schemes = await goldSchemes(branchId)
    if (sp.get("list") === "schemes") return NextResponse.json({ success: true, schemes })

    const schemeParam = str(sp.get("scheme")).toUpperCase() || "ALL"
    if (schemeParam !== "ALL" && !/^\d{1,9}$/.test(schemeParam)) return NextResponse.json({ error: "Invalid scheme" }, { status: 400 })
    const scheme = schemeParam === "ALL" ? null : schemes.find((s) => s.schemeId === Number(schemeParam))
    if (schemeParam !== "ALL" && !scheme) return NextResponse.json({ error: "The selected scheme is not a jewel loan scheme of this branch" }, { status: 400 })

    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
    if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })

    const schemeIds = scheme ? [scheme.schemeId] : schemes.map((s) => s.schemeId)
    const name = new Map(schemes.map((s) => [s.schemeId, s.schemeName]))

    const [branch, user, loanRes] = await Promise.all([
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
      schemeIds.length
        ? pool.query(
            // Loans of the schemes that were disbursed by the To Date, with their gold packets,
            // disbursements and latest collection
            `SELECT la.loan_application_id::text AS loan_no, la.scheme_id, la.application_status,
                    pk.bags, pk.packets, pk.items, pk.net_weight,
                    (SELECT COALESCE(json_agg(d), '[]'::json) FROM (${EVENT("DISBURSEMENT", "")}) d) AS disbursements,
                    (SELECT row_to_json(r) FROM (${EVENT("REPAYMENT", "ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT 1")}) r) AS last_repayment
               FROM loan_applications la
               LEFT JOIN LATERAL (
                 SELECT COUNT(*)::int AS bags, ARRAY_REMOVE(ARRAY_AGG(NULLIF(TRIM(gd.packet_no), '') ORDER BY ls.security_rank, ls.created_at), NULL) AS packets,
                        SUM(gd.number_of_items)::int AS items, SUM(gd.net_weight_grams) AS net_weight
                 ${GOLD_SECURITY}
               ) pk ON true
              WHERE la.branch_id = $1::bigint AND la.scheme_id = ANY($2::int[])
                AND EXISTS (SELECT 1 FROM loan_transaction_details t
                             WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text
                               AND t.transaction_type = 'DISBURSEMENT' AND t.transaction_date <= $3::date)
              ORDER BY la.loan_application_id`,
            [branchId, schemeIds, to]
          )
        : Promise.resolve({ rows: [] as any[] }),
    ])

    const loans: P24Loan[] = loanRes.rows.map((r: any) => ({
      loanNo: str(r.loan_no),
      schemeName: name.get(Number(r.scheme_id)) ?? "",
      bags: Number(r.bags) || 0,
      packets: (r.packets ?? []).map(str),
      items: num(r.items),
      netWeight: num(r.net_weight),
      disbursements: (r.disbursements ?? []).map(ev).filter(Boolean) as P24Event[],
      status: str(r.application_status),
      lastRepayment: ev(r.last_repayment),
    }))

    // The loan status only tells the gold now in the safe, so check against it only for a register
    // that runs to the business date or later
    const businessDate = str(session.businessDate).slice(0, 10)
    const register = buildRegister(loans, from, to, { custodyCheck: !!businessDate && to >= businessDate })

    return NextResponse.json({
      success: true,
      from,
      to,
      scheme: scheme ? String(scheme.schemeId) : "ALL",
      schemeName: scheme ? scheme.schemeName : "Jewel Loan",
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      register,
    })
  } catch (error) {
    console.error("[reports/loans/proforma-24]", error)
    return NextResponse.json({ error: "Failed to load the Gold Stock Register" }, { status: 500 })
  }
}
