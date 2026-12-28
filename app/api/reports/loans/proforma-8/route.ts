import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { duesFor, loadLoanContext } from "@/lib/loan-dues-context"
import { initialsOf } from "@/lib/reports/proforma-1"
import { membershipNoFilter } from "@/lib/reports/proforma-2"
import { interestDuesInPeriod, type P9InterestDue, type P9Txn } from "@/lib/reports/proforma-9"
import type { P24Event } from "@/lib/reports/proforma-24"
import {
  buildLoan,
  hasActivity,
  parseSchemeParam,
  scopeOfLoanType,
  summariseLoans,
  type P8Deposit,
  type P8GoldBagInput,
  type P8LoanInput,
  type P8Particulars,
  type P8Scope,
} from "@/lib/reports/proforma-8"

/**
 * GET /api/reports/loans/proforma-8?from=YYYY-MM-DD&to=YYYY-MM-DD[&scheme=ALL|ST|GOLD|<scheme id>][&member=<membership no>][&loan=<loan no>]
 * GET /api/reports/loans/proforma-8?list=schemes                       — the branch's short term and jewel loan schemes
 * GET /api/reports/loans/proforma-8?list=loans[&scheme=…][&member=…]    — their disbursed loans (of one member)
 *
 * Short Term Loan Ledger (Proforma 8) of the signed-in user's branch (session.branch, as every
 * other report; role access to /api/reports/** is enforced by the proxy). Read-only. How each
 * figure is found: lib/reports/proforma-8.ts. The ledger and interest due are worked out exactly
 * as for the MT/LT ledger (app/api/reports/loans/proforma-9), which is left unchanged.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))
const EMPTY = Promise.resolve({ rows: [] as any[] })

type Scheme = { schemeId: number; schemeName: string; loanType: string; scope: P8Scope; loanGl: string; interestGl: string }

async function stSchemes(branchId: unknown): Promise<Scheme[]> {
  const { rows } = await pool.query(
    `SELECT scheme_id, scheme_name, loan_type, loan_gl_account, interest_income_gl_account FROM loan_schemes WHERE branch_id = $1::bigint ORDER BY scheme_id`,
    [branchId]
  )
  return rows
    .map((r: any) => ({
      schemeId: Number(r.scheme_id),
      schemeName: str(r.scheme_name),
      loanType: str(r.loan_type),
      scope: scopeOfLoanType(r.loan_type),
      loanGl: str(r.loan_gl_account),
      interestGl: str(r.interest_income_gl_account),
    }))
    .filter((s): s is Scheme => s.scope !== null)
}

/** Loans of the schemes (of one member, when given) with a disbursement (any status) on or before a date. */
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

/** A loan security that is not deleted, of the loan (alias la). */
const SECURITY_OF_LOAN = `ls.branch_id = la.branch_id AND ls.loan_application_id = la.loan_application_id AND COALESCE(ls.is_deleted, false) = false`

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  try {
    const parsed = parseSchemeParam(sp.get("scheme"))
    if (!parsed) return NextResponse.json({ error: "Invalid scheme" }, { status: 400 })
    const schemes = await stSchemes(branchId)
    if (parsed.kind === "SCHEME" && !schemes.some((s) => s.schemeId === parsed.schemeId))
      return NextResponse.json({ error: "The selected scheme is not a Short Term or Jewel loan scheme of this branch" }, { status: 400 })
    const scope = parsed.kind === "SCHEME" ? schemes.filter((s) => s.schemeId === parsed.schemeId) : parsed.kind === "SCOPE" ? schemes.filter((s) => s.scope === parsed.scope) : schemes

    // Optional: only the loans of one member (blank = every member)
    const member = membershipNoFilter(sp.get("member"))
    if (member === undefined) return NextResponse.json({ error: "Invalid membership number" }, { status: 400 })

    const list = sp.get("list")
    if (list === "schemes") {
      return NextResponse.json({ success: true, schemes: schemes.map(({ schemeId, schemeName, loanType, scope }) => ({ schemeId, schemeName, loanType, scope })) })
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
          { error: `Loan ${loanParam} is not a disbursed Short Term or Jewel loan of ${member ? `Membership No ${member} in ` : ""}this branch${inScheme}` },
          { status: 400 }
        )
    } else if (member && !loans.length) {
      return NextResponse.json(
        { error: `Membership No ${member} has no Short Term or Jewel loan of this branch${inScheme} disbursed on or before ${to.split("-").reverse().join("-")}` },
        { status: 404 }
      )
    }
    const loanNos = loans.map((l) => l.loanNo)
    const memberNos = [...new Set(loans.map((l) => l.membershipNo).filter(Boolean))]
    const schemeById = new Map(schemes.map((s) => [s.schemeId, s]))
    const q = (sql: string, params: unknown[]) => (loanNos.length ? pool.query(sql, params) : EMPTY)

    const [branch, user, txRes, partRes, shareRes, capRes, depRes, bagRes, itemRes, lastRes, glRes, schedRes, clashRes] = await Promise.all([
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
      // Ledger rows with the status of their voucher and the officer who passed it (as Proforma 9)
      q(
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
      ),
      // Loan, sanction and borrower: name, caste category (borrower category), photo
      q(
        `SELECT la.loan_application_id::text AS loan_no, la.membership_no, la.application_status,
                sd.sanctioned_amount, TO_CHAR(sd.sanction_date, 'YYYY-MM-DD') AS sanction_date, sd.interest_rate,
                c.full_name, c.caste_category, ph.id AS photo_id
           FROM loan_applications la
           LEFT JOIN LATERAL (
             SELECT s.sanctioned_amount, s.sanction_date, s.interest_rate FROM loan_sanction_details s
              WHERE s.loan_application_id = la.loan_application_id AND (s.branch_id IS NULL OR s.branch_id = la.branch_id)
              ORDER BY s.sanction_date DESC NULLS LAST, s.created_at DESC NULLS LAST LIMIT 1
           ) sd ON true
           LEFT JOIN LATERAL (
             SELECT m.customer_code FROM memberships m WHERE m.membership_no::text = TRIM(la.membership_no)
              ORDER BY (m.branch_id = la.branch_id) DESC NULLS LAST LIMIT 1
           ) m ON true
           LEFT JOIN LATERAL (
             SELECT c.full_name, c.caste_category FROM customers c WHERE TRIM(c.customer_code) = TRIM(m.customer_code)
              ORDER BY (c.branch_id = la.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
           ) c ON true
           LEFT JOIN LATERAL (
             SELECT d.id FROM customer_documents d
              WHERE TRIM(d.customer_code) = TRIM(m.customer_code) AND d.document_type = 'PHOTO' AND d.is_active
              ORDER BY d.created_at DESC LIMIT 1
           ) ph ON true
          WHERE la.branch_id = $1::bigint AND la.loan_application_id::text = ANY($2::text[])`,
        [branchId, loanNos]
      ),
      // Share capital on the To Date: approved share transactions up to it (as Proforma 1)
      memberNos.length
        ? pool.query(
            `SELECT membership_no::text AS membership_no, COALESCE(SUM(COALESCE(credit_amount, 0) - COALESCE(debit_amount, 0)), 0) AS share_capital
               FROM member_share_transactions
              WHERE branch_id = $1 AND status = 'COMPLETED' AND business_date <= $2::date AND membership_no::text = ANY($3::text[])
              GROUP BY 1`,
            [branchId, to, memberNos]
          )
        : EMPTY,
      // Maximum Borrowing Power: the Maximum Sanction Amount recorded with the gold and property securities
      q(
        `SELECT la.loan_application_id::text AS loan_no,
                (SELECT SUM(gd.max_sanction_amount) FROM loan_securities ls JOIN security_gold_details gd ON gd.security_id = ls.id WHERE ${SECURITY_OF_LOAN}) AS gold_cap,
                (SELECT SUM(pd.max_sanction_amount) FROM loan_securities ls JOIN security_property_details pd ON pd.security_id = ls.id WHERE ${SECURITY_OF_LOAN}) AS property_cap
           FROM loan_applications la
          WHERE la.branch_id = $1::bigint AND la.loan_application_id::text = ANY($2::text[])`,
        [branchId, loanNos]
      ),
      // Deposits pledged (loan against deposit)
      q(
        `SELECT la.loan_application_id::text AS loan_no, dd.deposit_type, dd.deposit_account_no, dd.certificate_no,
                dd.deposit_amount, TO_CHAR(dd.maturity_date, 'YYYY-MM-DD') AS maturity_date, dd.interest_rate, dd.lien_amount
           FROM loan_applications la
           JOIN loan_securities ls ON ${SECURITY_OF_LOAN}
           JOIN security_deposit_details dd ON dd.security_id = ls.id
          WHERE la.branch_id = $1::bigint AND la.loan_application_id::text = ANY($2::text[])
          ORDER BY ls.security_rank NULLS LAST, ls.created_at`,
        [branchId, loanNos]
      ),
      // Gold bags: each gold security (type GOLD) with its packet details — the Gold Stock Register's bags
      q(
        `SELECT la.loan_application_id::text AS loan_no, ls.id::text AS security_id, gd.packet_no, gd.gold_form, gd.purity_karat,
                gd.number_of_items, gd.gross_weight_grams, gd.net_weight_grams, gd.market_value,
                gd.appraiser_name, TO_CHAR(gd.appraisal_date, 'YYYY-MM-DD') AS appraisal_date
           FROM loan_applications la
           JOIN loan_securities ls ON ${SECURITY_OF_LOAN}
           JOIN loan_scheme_security_master sm ON sm.security_id = ls.security_type_id AND UPPER(TRIM(sm.security_code)) = 'GOLD'
           JOIN security_gold_details gd ON gd.security_id = ls.id
          WHERE la.branch_id = $1::bigint AND la.loan_application_id::text = ANY($2::text[])
          ORDER BY ls.security_rank, ls.created_at`,
        [branchId, loanNos]
      ),
      // Ornaments in each bag
      q(
        `SELECT gi.security_id::text AS security_id, gi.ornament_name, gi.purity_karat, gi.number_of_pieces, gi.gross_weight_grams, gi.net_weight_grams
           FROM loan_applications la
           JOIN loan_securities ls ON ${SECURITY_OF_LOAN}
           JOIN security_gold_items gi ON gi.security_id = ls.id
          WHERE la.branch_id = $1::bigint AND la.loan_application_id::text = ANY($2::text[])
          ORDER BY gi.item_seq, gi.created_at`,
        [branchId, loanNos]
      ),
      // The loan's latest collection (any date): the gold's release when it closed the loan (as Proforma 24)
      q(
        `SELECT DISTINCT ON (t.loan_account_no) t.loan_account_no, TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
                TO_CHAR(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS seq, t.voucher_no::text AS voucher_no, g.status AS voucher_status
           FROM loan_transaction_details t
           LEFT JOIN LATERAL (
             SELECT b.status FROM gl_batches b
              WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date AND b.voucher_id = t.voucher_no
              ORDER BY (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
           ) g ON true
          WHERE t.branch_id = $1::bigint AND t.loan_account_no = ANY($2::text[]) AND t.transaction_type = 'REPAYMENT'
          ORDER BY t.loan_account_no, t.transaction_date DESC, t.created_at DESC`,
        [branchId, loanNos]
      ),
      // Passed GL postings of the period against each loan, for the reconciliation
      q(
        `SELECT l.ref_account_id::text AS loan_no, l.accountcode::text AS accountcode,
                COALESCE(SUM(l.debit_amount), 0) AS debit, COALESCE(SUM(l.credit_amount), 0) AS credit
           FROM gl_batch_lines l
           JOIN gl_batches b ON b.branch_id = l.branch_id AND b.batch_id = l.batch_id AND b.status = 'COMPLETED'
          WHERE l.branch_id = $1::bigint AND l.ref_account_id::text = ANY($2::text[]) AND l.business_date BETWEEN $3::date AND $4::date
          GROUP BY 1, 2`,
        [branchId, loanNos, from, to]
      ),
      // Repayment schedules (the interest calculation's input, and the due date for repayment)
      q(
        `SELECT s.*, TO_CHAR(s.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS created_seq, TO_CHAR(s.due_date, 'YYYY-MM-DD') AS due_ymd
           FROM loan_repayment_schedule_details s
          WHERE s.loan_account_no = ANY($1::text[]) ORDER BY s.loan_account_no, s.installment_no`,
        [loanNos]
      ),
      // Schedules are kept by loan number only: the same number disbursed in another branch makes them ambiguous
      q(
        `SELECT DISTINCT la.loan_application_id::text AS loan_no FROM loan_applications la
          WHERE la.branch_id <> $1::bigint AND la.loan_application_id::text = ANY($2::text[])
            AND EXISTS (SELECT 1 FROM loan_transaction_details t WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text AND t.transaction_type = 'DISBURSEMENT')`,
        [branchId, loanNos]
      ),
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
    const shareByMember = new Map(shareRes.rows.map((r: any) => [str(r.membership_no), Number(r.share_capital)]))
    const capByLoan = new Map(capRes.rows.map((r: any) => [str(r.loan_no), r]))
    const depByLoan = group(depRes.rows, (r) => str(r.loan_no), (r): P8Deposit => ({
      type: str(r.deposit_type),
      accountNo: str(r.deposit_account_no) || str(r.certificate_no),
      amount: num(r.deposit_amount),
      maturityDate: r.maturity_date ?? null,
      interestRate: num(r.interest_rate),
      lienAmount: num(r.lien_amount),
    }))
    const itemsBySecurity = group(itemRes.rows, (r) => str(r.security_id), (r) => ({
      name: str(r.ornament_name),
      karat: num(r.purity_karat),
      pieces: Number(r.number_of_pieces) || 0,
      gross: num(r.gross_weight_grams),
      net: num(r.net_weight_grams),
    }))
    const bagsByLoan = group(bagRes.rows, (r) => str(r.loan_no), (r): P8GoldBagInput => ({
      packetNo: str(r.packet_no),
      form: str(r.gold_form),
      karat: num(r.purity_karat),
      numberOfItems: num(r.number_of_items),
      gross: num(r.gross_weight_grams),
      net: num(r.net_weight_grams),
      value: num(r.market_value),
      appraiser: str(r.appraiser_name),
      appraisalDate: r.appraisal_date ?? null,
      items: itemsBySecurity.get(str(r.security_id)) ?? [],
    }))
    const lastByLoan = new Map(
      lastRes.rows.map((r: any): [string, P24Event] => [str(r.loan_account_no), { date: r.date, seq: str(r.seq), voucherNo: r.voucher_no ?? null, voucherStatus: r.voucher_status ?? null }])
    )
    const glByLoan = group(glRes.rows, (r) => str(r.loan_no), (r) => r)
    const schedByLoan = group(schedRes.rows, (r) => str(r.loan_account_no), (r) => r)
    const clash = new Set(clashRes.rows.map((r: any) => str(r.loan_no)))

    const built = []
    for (const loan of loans) {
      const scheme = schemeById.get(loan.schemeId)!
      const txns = txByLoan.get(loan.loanNo) ?? []
      const passedDisb = txns.filter((t) => t.type === "DISBURSEMENT" && String(t.voucherStatus ?? "").toUpperCase() === "COMPLETED")

      // Interest due from the existing loan interest calculation, as on the To Date (as Proforma 9)
      let interestDues: P9InterestDue[] | null = null
      let interestNote: string | undefined
      let sched: any[] = schedByLoan.get(loan.loanNo) ?? []
      if (clash.has(loan.loanNo)) {
        const own = new Set(txns.filter((t) => t.type === "DISBURSEMENT").map((t) => t.seq))
        const ids = new Set(sched.filter((r) => own.has(str(r.created_seq))).map((r) => str(r.schedule_id)))
        sched = ids.size === 1 ? sched.filter((r) => ids.has(str(r.schedule_id))) : []
        if (!sched.length)
          interestNote = `Interest due is not shown: loan number ${loan.loanNo} is also used in another branch and its repayment schedule cannot be told apart.`
      }
      if (!interestNote && !passedDisb.length) {
        interestDues = []
      } else if (!interestNote) {
        const ctx = await loadLoanContext(pool, loan.loanNo, String(branchId))
        if (!ctx) interestNote = "Interest due is not shown: the loan's scheme settings (loan GL) could not be found."
        else if (!sched.length) interestNote = "Interest due is not shown: the loan has no repayment schedule."
        else {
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
      const cap = capByLoan.get(loan.loanNo) ?? ({} as any)
      const caps = [num(cap.gold_cap), num(cap.property_cap)].filter((v): v is number => v !== null)
      const dueDates = sched.map((r: any) => str(r.due_ymd)).filter(Boolean).sort()
      const membershipNo = str(p.membership_no || loan.membershipNo)
      const particulars: P8Particulars = {
        loanNo: loan.loanNo,
        membershipNo,
        name: str(p.full_name || loan.name),
        sanctionedAmount: num(p.sanctioned_amount),
        shareCapital: shareByMember.has(membershipNo) ? shareByMember.get(membershipNo)! : null,
        borrowerCategory: str(p.caste_category),
        maxBorrowingPower: caps.length ? caps.reduce((s, v) => s + Math.round(v * 100), 0) / 100 : null,
        sanctionDate: p.sanction_date ?? null,
        interestRate: num(p.interest_rate),
        crop: "-",
        dueDate: dueDates.length ? dueDates[dueDates.length - 1] : null,
        photoId: p.photo_id ? String(p.photo_id) : null,
      }

      const input: P8LoanInput = {
        loanNo: loan.loanNo,
        schemeName: scheme.schemeName,
        scope: scheme.scope,
        particulars,
        deposits: depByLoan.get(loan.loanNo) ?? [],
        bags: bagsByLoan.get(loan.loanNo) ?? [],
        status: str(p.application_status),
        lastRepayment: lastByLoan.get(loan.loanNo) ?? null,
        txns,
        interestDues,
        interestNote,
        gl,
      }
      built.push(buildLoan(input, from, to))
    }

    // One loan, or one member's loans: shown even without activity in the period
    const shown = loanParam || member ? built : built.filter(hasActivity)
    const schemeName =
      parsed.kind === "SCHEME"
        ? scope[0]?.schemeName ?? ""
        : parsed.kind === "SCOPE"
          ? parsed.scope === "GOLD" ? "Jewel Loan" : "Short Term Loan"
          : "Short Term Loan / Jewel Loan"

    return NextResponse.json({
      success: true,
      from,
      to,
      scheme: parsed.kind === "SCHEME" ? String(parsed.schemeId) : parsed.kind === "SCOPE" ? parsed.scope : "ALL",
      schemeName,
      membershipNo: member,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      loans: shown,
      skipped: built.length - shown.length,
      summary: summariseLoans(shown),
    })
  } catch (error) {
    console.error("[reports/loans/proforma-8]", error)
    return NextResponse.json({ error: "Failed to load the Short Term Loan Ledger" }, { status: 500 })
  }
}
