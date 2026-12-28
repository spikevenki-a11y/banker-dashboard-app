import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { duesFor, loadLoanContext } from "@/lib/loan-dues-context"
import { initialsOf } from "@/lib/reports/proforma-1"
import { membershipNoFilter } from "@/lib/reports/proforma-2"
import {
  buildLedger,
  hasActivity,
  interestDuesInPeriod,
  parseSchemeParam,
  summarise,
  termOfLoanType,
  type P9InterestDue,
  type P9LoanInput,
  type P9Particulars,
  type P9Term,
  type P9Txn,
} from "@/lib/reports/proforma-9"

/**
 * GET /api/reports/loans/proforma-9?from=YYYY-MM-DD&to=YYYY-MM-DD[&scheme=ALL|MT|LT|<scheme id>][&member=<membership no>][&loan=<loan no>]
 * GET /api/reports/loans/proforma-9?list=schemes                       — the branch's MT / LT schemes
 * GET /api/reports/loans/proforma-9?list=loans[&scheme=…][&member=…]    — the branch's MT / LT loans (of one member)
 *
 * Medium Term / Long Term Disbursement cum Loan Ledger (Proforma 9) of the signed-in user's
 * branch (session.branch, as every other report). Read-only. How each figure is found:
 * lib/reports/proforma-9.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))
const dmy = (iso: string | null | undefined) => {
  if (!iso) return ""
  const [y, m, d] = iso.split("-")
  return `${d}-${m}-${y}`
}
const acres = (v: number) => `${Number(v.toFixed(2)).toFixed(2)} Acres`

type Scheme = { schemeId: number; schemeName: string; loanType: string; term: P9Term; loanGl: string; interestGl: string }

async function mtLtSchemes(branchId: unknown): Promise<Scheme[]> {
  const { rows } = await pool.query(
    `SELECT scheme_id, scheme_name, loan_type, loan_gl_account, interest_income_gl_account FROM loan_schemes WHERE branch_id = $1::bigint ORDER BY scheme_id`,
    [branchId]
  )
  return rows
    .map((r: any) => ({
      schemeId: Number(r.scheme_id),
      schemeName: str(r.scheme_name),
      loanType: str(r.loan_type),
      term: termOfLoanType(r.loan_type),
      loanGl: str(r.loan_gl_account),
      interestGl: str(r.interest_income_gl_account),
    }))
    .filter((s): s is Scheme => s.term !== null)
}

function inScope(schemes: Scheme[], p: NonNullable<ReturnType<typeof parseSchemeParam>>): Scheme[] {
  if (p.kind === "SCHEME") return schemes.filter((s) => s.schemeId === p.schemeId)
  if (p.kind === "TERM") return schemes.filter((s) => s.term === p.term)
  return schemes
}

/** MT / LT loans of the branch (of one member, when given) that have a disbursement (any status) on or before a date. */
async function loansOf(branchId: unknown, schemeIds: number[], upTo: string | null, membershipNo: string | null = null) {
  if (!schemeIds.length) return []
  const { rows } = await pool.query(
    `SELECT la.loan_application_id::text AS loan_no, la.membership_no, la.scheme_id, c.full_name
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
        AND ($4::text IS NULL OR TRIM(la.membership_no::text) = $4::text)
        AND EXISTS (SELECT 1 FROM loan_transaction_details t
                     WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text
                       AND t.transaction_type = 'DISBURSEMENT' AND ($3::date IS NULL OR t.transaction_date <= $3::date))
      ORDER BY la.loan_application_id`,
    [branchId, schemeIds, upTo, membershipNo]
  )
  return rows.map((r: any) => ({ loanNo: str(r.loan_no), membershipNo: str(r.membership_no), name: str(r.full_name), schemeId: Number(r.scheme_id) }))
}

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  try {
    const parsed = parseSchemeParam(sp.get("scheme"))
    if (!parsed) return NextResponse.json({ error: "Invalid scheme" }, { status: 400 })
    const schemes = await mtLtSchemes(branchId)
    if (parsed.kind === "SCHEME" && !schemes.some((s) => s.schemeId === parsed.schemeId))
      return NextResponse.json({ error: "The selected scheme is not a Medium Term or Long Term loan scheme of this branch" }, { status: 400 })
    const scope = inScope(schemes, parsed)

    // Optional: only the loans of one member (blank = every member)
    const member = membershipNoFilter(sp.get("member"))
    if (member === undefined) return NextResponse.json({ error: "Invalid membership number" }, { status: 400 })

    const list = sp.get("list")
    if (list === "schemes") {
      return NextResponse.json({ success: true, schemes: schemes.map(({ schemeId, schemeName, loanType, term }) => ({ schemeId, schemeName, loanType, term })) })
    }
    if (list === "loans") {
      const loans = await loansOf(branchId, scope.map((s) => s.schemeId), null, member)
      const name = new Map(schemes.map((s) => [s.schemeId, s.schemeName]))
      return NextResponse.json({ success: true, loans: loans.map((l) => ({ ...l, schemeName: name.get(l.schemeId) ?? "" })) })
    }

    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
    if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })
    const loanParam = str(sp.get("loan"))
    if (loanParam && !/^\d{1,18}$/.test(loanParam)) return NextResponse.json({ error: "Invalid loan number" }, { status: 400 })

    let loans = await loansOf(branchId, scope.map((s) => s.schemeId), loanParam ? null : to, member)
    const inScheme = parsed.kind !== "ALL" ? " in the selected scheme" : ""
    if (loanParam) {
      loans = loans.filter((l) => l.loanNo === loanParam)
      if (!loans.length)
        return NextResponse.json(
          { error: `Loan ${loanParam} is not a disbursed Medium Term or Long Term loan of ${member ? `Membership No ${member} in ` : ""}this branch${inScheme}` },
          { status: 400 }
        )
    } else if (member && !loans.length) {
      return NextResponse.json(
        { error: `Membership No ${member} has no Medium Term or Long Term loan of this branch${inScheme} disbursed on or before ${to.split("-").reverse().join("-")}` },
        { status: 404 }
      )
    }
    const loanNos = loans.map((l) => l.loanNo)
    const schemeById = new Map(schemes.map((s) => [s.schemeId, s]))

    const [branch, user, txRes, partRes, landRes, glRes, schedRes, clashRes] = await Promise.all([
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
      // Ledger rows with the status of their voucher and the officer who passed it
      loanNos.length
        ? pool.query(
            `SELECT t.id::text AS id, t.loan_account_no, TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
                    TO_CHAR(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS seq, t.transaction_type,
                    t.debit_amount, t.credit_principal_amount, t.credit_interest_amount,
                    to_jsonb(t) ->> 'credit_penal_interest_amount' AS credit_penal,
                    t.voucher_no::text AS voucher_no, g.status AS voucher_status, u.full_name AS checker_name, u.username AS checker_username
               FROM loan_transaction_details t
               LEFT JOIN LATERAL (
                 SELECT b.status, b.checker_id FROM gl_batches b
                  WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date AND b.voucher_id = t.voucher_no
                  ORDER BY (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
               ) g ON true
               LEFT JOIN users u ON u.id::text = g.checker_id::text
              WHERE t.branch_id = $1::bigint AND t.loan_account_no = ANY($2::text[]) AND t.transaction_date <= $3::date`,
            [branchId, loanNos, to]
          )
        : Promise.resolve({ rows: [] as any[] }),
      // Loan, sanction, purpose and borrower particulars
      loanNos.length
        ? pool.query(
            `SELECT la.loan_application_id::text AS loan_no, la.membership_no, la.loan_purpose,
                    pm.purpose_name, sd.sanctioned_amount, sd.remarks AS sanction_remarks,
                    c.full_name, a.house_no, a.street, a.village, a.thaluk, a.district, a.state, a.pincode
               FROM loan_applications la
               LEFT JOIN LATERAL (
                 SELECT p.purpose_name FROM loan_purpose_master p
                  WHERE p.purpose_id::text = TRIM(COALESCE(la.loan_purpose, '')) OR LOWER(TRIM(p.purpose_name)) = LOWER(TRIM(COALESCE(la.loan_purpose, '')))
                  ORDER BY (p.purpose_id::text = TRIM(COALESCE(la.loan_purpose, ''))) DESC LIMIT 1
               ) pm ON true
               LEFT JOIN LATERAL (
                 SELECT s.sanctioned_amount, s.remarks FROM loan_sanction_details s
                  WHERE s.loan_application_id = la.loan_application_id AND (s.branch_id IS NULL OR s.branch_id = la.branch_id)
                  ORDER BY s.sanction_date DESC NULLS LAST, s.created_at DESC NULLS LAST LIMIT 1
               ) sd ON true
               LEFT JOIN LATERAL (
                 SELECT m.customer_code FROM memberships m WHERE m.membership_no::text = TRIM(la.membership_no)
                  ORDER BY (m.branch_id = la.branch_id) DESC NULLS LAST LIMIT 1
               ) m ON true
               LEFT JOIN LATERAL (
                 SELECT c.full_name FROM customers c WHERE TRIM(c.customer_code) = TRIM(m.customer_code)
                  ORDER BY (c.branch_id = la.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
               ) c ON true
               LEFT JOIN LATERAL (
                 SELECT ca.house_no, ca.street, ca.village, ca.thaluk, ca.district, ca.state, ca.pincode FROM customer_address ca
                  WHERE TRIM(ca.customer_code) = TRIM(m.customer_code)
                  ORDER BY COALESCE(ca.is_active, true) DESC, (ca.branch_id = la.branch_id) DESC NULLS LAST, ca.updated_at DESC NULLS LAST LIMIT 1
               ) a ON true
              WHERE la.branch_id = $1::bigint AND la.loan_application_id::text = ANY($2::text[])`,
            [branchId, loanNos]
          )
        : Promise.resolve({ rows: [] as any[] }),
      // Land / building offered as security (the mortgaged property)
      loanNos.length
        ? pool.query(
            `SELECT ls.loan_application_id::text AS loan_no, ls.assessed_value, p.revenue_village, p.city, p.land_area_acres,
                    p.market_value, p.guideline_value,
                    (SELECT string_agg(NULLIF(TRIM(CONCAT_WS(' / ', d.document_no, TO_CHAR(d.issue_date, 'DD-MM-YYYY'))), ''), ', ')
                       FROM security_documents d WHERE d.security_id = ls.id AND d.document_type ILIKE '%mortgage%') AS mortgage_deed
               FROM loan_securities ls
               JOIN loan_scheme_security_master sm ON sm.security_id = ls.security_type_id
               JOIN security_property_details p ON p.security_id = ls.id
              WHERE ls.branch_id = $1::bigint AND ls.loan_application_id::text = ANY($2::text[])
                AND COALESCE(ls.is_deleted, false) = false AND UPPER(sm.security_code) IN ('LAND', 'BUILDING')
              ORDER BY ls.is_primary_security DESC NULLS LAST, ls.security_rank NULLS LAST, ls.created_at`,
            [branchId, loanNos]
          )
        : Promise.resolve({ rows: [] as any[] }),
      // Passed GL postings of the period against each loan, for the reconciliation
      loanNos.length
        ? pool.query(
            `SELECT l.ref_account_id::text AS loan_no, l.accountcode::text AS accountcode,
                    COALESCE(SUM(l.debit_amount), 0) AS debit, COALESCE(SUM(l.credit_amount), 0) AS credit
               FROM gl_batch_lines l
               JOIN gl_batches b ON b.branch_id = l.branch_id AND b.batch_id = l.batch_id AND b.status = 'COMPLETED'
              WHERE l.branch_id = $1::bigint AND l.ref_account_id::text = ANY($2::text[]) AND l.business_date BETWEEN $3::date AND $4::date
              GROUP BY 1, 2`,
            [branchId, loanNos, from, to]
          )
        : Promise.resolve({ rows: [] as any[] }),
      // Repayment schedules (the interest calculation's input)
      loanNos.length
        ? pool.query(
            `SELECT s.*, TO_CHAR(s.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS created_seq FROM loan_repayment_schedule_details s
              WHERE s.loan_account_no = ANY($1::text[]) ORDER BY s.loan_account_no, s.installment_no`,
            [loanNos]
          )
        : Promise.resolve({ rows: [] as any[] }),
      // Schedules are kept by loan number only: the same number disbursed in another branch makes them ambiguous
      loanNos.length
        ? pool.query(
            `SELECT DISTINCT la.loan_application_id::text AS loan_no FROM loan_applications la
              WHERE la.branch_id <> $1::bigint AND la.loan_application_id::text = ANY($2::text[])
                AND EXISTS (SELECT 1 FROM loan_transaction_details t WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text AND t.transaction_type = 'DISBURSEMENT')`,
            [branchId, loanNos]
          )
        : Promise.resolve({ rows: [] as any[] }),
    ])

    const group = <T,>(rows: any[], key: (r: any) => string, map: (r: any) => T) => {
      const m = new Map<string, T[]>()
      for (const r of rows) {
        const k = key(r)
        if (!m.has(k)) m.set(k, [])
        m.get(k)!.push(map(r))
      }
      return m
    }
    const txByLoan = group(txRes.rows, (r) => str(r.loan_account_no), (r): P9Txn => ({
      id: str(r.id),
      date: r.date,
      seq: str(r.seq),
      type: str(r.transaction_type).toUpperCase(),
      debit: Number(r.debit_amount) || 0,
      principal: Number(r.credit_principal_amount) || 0,
      interest: Number(r.credit_interest_amount) || 0,
      penal: Number(r.credit_penal) || 0,
      voucherNo: r.voucher_no ?? null,
      voucherStatus: r.voucher_status ?? null,
      initials: r.checker_name || r.checker_username ? initialsOf(r.checker_name, r.checker_username) : "",
    }))
    const partByLoan = new Map(partRes.rows.map((r: any) => [str(r.loan_no), r]))
    const landByLoan = group(landRes.rows, (r) => str(r.loan_no), (r) => r)
    const glByLoan = group(glRes.rows, (r) => str(r.loan_no), (r) => r)
    const schedByLoan = group(schedRes.rows, (r) => str(r.loan_account_no), (r) => r)
    const clash = new Set(clashRes.rows.map((r: any) => str(r.loan_no)))

    const ledgers = []
    for (const loan of loans) {
      const scheme = schemeById.get(loan.schemeId)!
      const txns = txByLoan.get(loan.loanNo) ?? []
      const passedDisb = txns
        .filter((t) => t.type === "DISBURSEMENT" && String(t.voucherStatus ?? "").toUpperCase() === "COMPLETED")
        .sort((a, b) => a.date.localeCompare(b.date) || a.seq.localeCompare(b.seq))

      // Interest due from the existing loan interest calculation, as on the To Date
      let interestDues: P9InterestDue[] | null = null
      let interestNote: string | undefined
      // Schedules are kept by loan number only. When the number is also used in another branch,
      // the loan's own schedule is the one Loan Disbursement wrote in the same transaction as this
      // branch's disbursement (same created_at); without that link the interest is not shown.
      let sched: any[] = schedByLoan.get(loan.loanNo) ?? []
      if (clash.has(loan.loanNo)) {
        const own = new Set(txns.filter((t) => t.type === "DISBURSEMENT").map((t) => t.seq))
        const ids = new Set(sched.filter((r) => own.has(str(r.created_seq))).map((r) => str(r.schedule_id)))
        sched = ids.size === 1 ? sched.filter((r) => ids.has(str(r.schedule_id))) : []
        if (!sched.length)
          interestNote = `Interest due is not shown: loan number ${loan.loanNo} is also used in another branch and its repayment schedule cannot be told apart.`
      }
      if (!interestNote && !passedDisb.length) {
        // nothing was lent until a disbursement voucher is passed: no interest can be due
        interestDues = []
      } else if (!interestNote) {
        const ctx = await loadLoanContext(pool, loan.loanNo, String(branchId))
        if (!ctx) interestNote = "Interest due is not shown: the loan's scheme settings (loan GL) could not be found."
        else if (!sched.length) interestNote = "Interest due is not shown: the loan has no repayment schedule."
        else {
          // the loan's own first disbursement in this branch starts the first instalment period
          const first = txns.filter((t) => t.type === "DISBURSEMENT").map((t) => t.date).sort()[0] ?? ctx.disbursement_date
          interestDues = interestDuesInPeriod(duesFor(sched, { ...ctx, disbursement_date: first }, to).installments, from, to)
        }
      }

      const glRows = glByLoan.get(loan.loanNo) ?? []
      const glSum = (code: string, side: "debit" | "credit") =>
        glRows.filter((r: any) => str(r.accountcode) === code).reduce((s: number, r: any) => s + Math.round(Number(r[side]) * 100), 0) / 100
      const gl = scheme.loanGl
        ? {
            debit: glSum(scheme.loanGl, "debit"),
            credit: glSum(scheme.loanGl, "credit"),
            interest: scheme.interestGl ? glSum(scheme.interestGl, "credit") - glSum(scheme.interestGl, "debit") : 0,
          }
        : null

      const p = partByLoan.get(loan.loanNo) ?? ({} as any)
      const land = landByLoan.get(loan.loanNo) ?? []
      const acreTotal = land.reduce((s: number, r: any) => s + (Number(r.land_area_acres) || 0), 0)
      const valueOf = (r: any) => num(r.market_value) ?? num(r.assessed_value) ?? num(r.guideline_value)
      const values = land.map(valueOf).filter((v: number | null): v is number => v !== null)
      const particulars: P9Particulars = {
        loanNo: loan.loanNo,
        membershipNo: str(p.membership_no || loan.membershipNo),
        borrowerName: str(p.full_name || loan.name),
        address: [p.house_no, p.street, p.village, p.thaluk, p.district, p.state].map(str).filter(Boolean).join(", ") + (str(p.pincode) ? ` - ${str(p.pincode)}` : ""),
        village: str(p.village),
        maxBorrowingPower: null,
        sanctionedAmount: num(p.sanctioned_amount),
        purpose: str(p.purpose_name || p.loan_purpose),
        costOfInvestment: null,
        loanAmount: passedDisb.length ? passedDisb.reduce((s, t) => s + Math.round(t.debit * 100), 0) / 100 : null,
        benefitingArea: "",
        disbursementVoucherNo: passedDisb.map((t) => `${t.voucherNo ?? ""} / ${dmy(t.date)}`).join(", "),
        resolution: "",
        dccbLoanNo: "",
        landVillage: [...new Set(land.map((r: any) => str(r.revenue_village || r.city)).filter(Boolean))].join(", "),
        totalHolding: "",
        wet: "",
        dry: "",
        propertyValue: values.length ? values.reduce((s: number, v: number) => s + Math.round(v * 100), 0) / 100 : null,
        assignee: "",
        mortgageDeed: land.map((r: any) => str(r.mortgage_deed)).filter(Boolean).join(", "),
        extentMortgaged: acreTotal > 0 ? acres(acreTotal) : "",
        remarks: str(p.sanction_remarks),
      }

      const input: P9LoanInput = { loanNo: loan.loanNo, schemeName: scheme.schemeName, term: scheme.term, particulars, txns, interestDues, interestNote, gl }
      ledgers.push(buildLedger(input, from, to))
    }

    // One loan, or one member's loans: shown even without activity in the period
    const shown = loanParam || member ? ledgers : ledgers.filter(hasActivity)
    const schemeName =
      parsed.kind === "SCHEME" ? scope[0]?.schemeName ?? "" : parsed.kind === "TERM" ? (parsed.term === "MT" ? "Medium Term Loan" : "Long Term Loan") : "Medium Term / Long Term Loan"

    return NextResponse.json({
      success: true,
      from,
      to,
      scheme: parsed.kind === "SCHEME" ? String(parsed.schemeId) : parsed.kind === "TERM" ? parsed.term : "ALL",
      schemeName,
      membershipNo: member,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      ledgers: shown,
      skipped: ledgers.length - shown.length,
      summary: summarise(shown),
    })
  } catch (error) {
    console.error("[reports/loans/proforma-9]", error)
    return NextResponse.json({ error: "Failed to load the MT/LT Disbursement cum Loan Ledger" }, { status: 500 })
  }
}
