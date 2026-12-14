import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import {
  A5_PURPOSE_MAP,
  A5_ROW_LABEL,
  buildAnnexure5,
  parseSchemeParam,
  periodText,
  schemeText,
  termOfLoanType,
  type A5Disbursement,
  type A5SchemeFilter,
} from "@/lib/reports/mis-annexure-5"

/**
 * GET /api/reports/mis/annexure-5?from=YYYY-MM-DD&to=YYYY-MM-DD[&scheme=ALL|MT|LT|<scheme id>]
 * GET /api/reports/mis/annexure-5?list=schemes   — the branch's MT / LT schemes, for the filter
 *
 * MIS Annexure V (MT and LT loans issued by category of borrowers) of the signed-in user's branch
 * (session.branch, as every other report). Read-only. What is counted and how: see
 * lib/reports/mis-annexure-5.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const intOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))

type Scheme = { schemeId: number; schemeName: string; loanType: string; term: "MT" | "LT" }

async function mtLtSchemes(branchId: unknown): Promise<Scheme[]> {
  const { rows } = await pool.query(
    `SELECT scheme_id, scheme_name, loan_type FROM loan_schemes WHERE branch_id = $1::bigint ORDER BY scheme_id`,
    [branchId]
  )
  return rows
    .map((r: any) => ({ schemeId: Number(r.scheme_id), schemeName: str(r.scheme_name), loanType: str(r.loan_type), term: termOfLoanType(r.loan_type) }))
    .filter((s): s is Scheme => s.term !== null)
}

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  try {
    if (sp.get("list") === "schemes") {
      return NextResponse.json({ success: true, schemes: await mtLtSchemes(branchId) })
    }

    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
    if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
    const parsed = parseSchemeParam(sp.get("scheme"))
    if (!parsed) return NextResponse.json({ error: "Invalid scheme" }, { status: 400 })

    const schemes = await mtLtSchemes(branchId)
    let filter: A5SchemeFilter
    let scope: Scheme[]
    if (parsed.kind === "SCHEME") {
      const s = schemes.find((x) => x.schemeId === parsed.schemeId)
      if (!s) return NextResponse.json({ error: "The selected scheme is not a Medium Term or Long Term loan scheme of this branch" }, { status: 400 })
      filter = { kind: "SCHEME", schemeId: s.schemeId, schemeName: s.schemeName }
      scope = [s]
    } else if (parsed.kind === "TERM") {
      filter = parsed
      scope = schemes.filter((s) => s.term === parsed.term)
    } else {
      filter = parsed
      scope = schemes
    }

    const [disb, branch, user] = await Promise.all([
      scope.length
        ? pool.query(
            // Disbursements of the branch's MT / LT loans in the period, each with the status of its
            // voucher (Loan Disbursement opens it in gl_batches: same branch, business date and
            // voucher number) and the loan's first passed disbursement date; the purpose from the
            // loan purpose master; the borrower's recorded gender, caste category and religion
            `WITH tx AS (
               SELECT t.id, t.branch_id, t.loan_account_no, t.transaction_date, t.debit_amount, t.voucher_no, g.status AS voucher_status
                 FROM loan_transaction_details t
                 LEFT JOIN LATERAL (
                   SELECT b.status FROM gl_batches b
                    WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date AND b.voucher_id = t.voucher_no
                    ORDER BY (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
                 ) g ON true
                WHERE t.branch_id = $1::bigint AND t.transaction_type = 'DISBURSEMENT'
             )
             SELECT tx.id::text AS id, tx.loan_account_no::text AS loan_no, TO_CHAR(tx.transaction_date, 'YYYY-MM-DD') AS date,
                    tx.debit_amount, tx.voucher_status, tx.voucher_no::text AS voucher_no,
                    (SELECT TO_CHAR(MIN(f.transaction_date), 'YYYY-MM-DD') FROM tx f
                      WHERE f.loan_account_no = tx.loan_account_no AND f.voucher_status = 'COMPLETED') AS first_passed,
                    la.scheme_id, la.loan_purpose, la.membership_no,
                    pm.purpose_id, pm.purpose_name,
                    c.full_name, c.customer_type, c.gender, c.caste_category, c.religion
               FROM tx
               JOIN loan_applications la ON la.branch_id = tx.branch_id AND la.loan_application_id::text = tx.loan_account_no
               LEFT JOIN LATERAL (
                 SELECT p.purpose_id, p.purpose_name FROM loan_purpose_master p
                  WHERE p.purpose_id::text = TRIM(COALESCE(la.loan_purpose, ''))
                     OR LOWER(TRIM(p.purpose_name)) = LOWER(TRIM(COALESCE(la.loan_purpose, '')))
                  ORDER BY (p.purpose_id::text = TRIM(COALESCE(la.loan_purpose, ''))) DESC LIMIT 1
               ) pm ON true
               LEFT JOIN LATERAL (
                 SELECT m.customer_code FROM memberships m WHERE m.membership_no::text = TRIM(la.membership_no)
                  ORDER BY (m.branch_id = la.branch_id) DESC NULLS LAST LIMIT 1
               ) m ON true
               LEFT JOIN LATERAL (
                 SELECT c.full_name, c.customer_type, c.gender, c.caste_category, c.religion FROM customers c
                  WHERE TRIM(c.customer_code) = TRIM(m.customer_code)
                  ORDER BY (c.branch_id = la.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
               ) c ON true
              WHERE tx.transaction_date BETWEEN $2::date AND $3::date
                AND la.scheme_id = ANY($4::int[])
              ORDER BY tx.transaction_date, tx.loan_account_no, tx.id`,
            [branchId, from, to, scope.map((s) => s.schemeId)]
          )
        : Promise.resolve({ rows: [] as any[] }),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const bySchemeId = new Map(scope.map((s) => [s.schemeId, s]))
    const input: A5Disbursement[] = disb.rows.map((r: any) => {
      const s = bySchemeId.get(Number(r.scheme_id))!
      return {
        id: str(r.id),
        loanNo: str(r.loan_no),
        date: r.date,
        amount: Number(r.debit_amount) || 0,
        voucherStatus: r.voucher_status ?? null,
        voucherNo: r.voucher_no ?? null,
        firstPassedDate: r.first_passed ?? null,
        schemeId: s.schemeId,
        schemeName: s.schemeName,
        loanType: s.loanType,
        purposeRecorded: r.loan_purpose ?? null,
        purposeId: intOrNull(r.purpose_id),
        purposeName: r.purpose_name ?? null,
        membershipNo: r.membership_no ?? null,
        borrowerName: r.full_name ?? null,
        customerType: r.customer_type ?? null,
        gender: r.gender ?? null,
        casteCategory: r.caste_category ?? null,
        religion: r.religion ?? null,
      }
    })

    // The purpose master with the Annexure row each purpose is reported under (shown on screen)
    const purposes = await pool.query(`SELECT purpose_id, purpose_name, is_active FROM loan_purpose_master ORDER BY purpose_id`)
    const purposeMapping = purposes.rows.map((p: any) => {
      const key = A5_PURPOSE_MAP[str(p.purpose_name).toLowerCase().replace(/\s+/g, " ")]
      return { purposeId: Number(p.purpose_id), purposeName: str(p.purpose_name), active: p.is_active !== false, row: key ? A5_ROW_LABEL[key] : null }
    })

    return NextResponse.json({
      success: true,
      from,
      to,
      scheme: parsed.kind === "SCHEME" ? String(parsed.schemeId) : parsed.kind === "TERM" ? parsed.term : "ALL",
      schemeName: schemeText(filter),
      schemes: scope.map((s) => ({ schemeId: s.schemeId, schemeName: s.schemeName, loanType: s.loanType })),
      periodText: periodText(from, to),
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      purposeMapping,
      report: buildAnnexure5(input, from, to),
    })
  } catch (error) {
    console.error("[reports/mis/annexure-5]", error)
    return NextResponse.json({ error: "Failed to load MIS Annexure V" }, { status: 500 })
  }
}
