// Loan, sanction and scheme settings the loan interest / penal interest calculation uses,
// and the dues worked out from them (lib/loan-collection-dues).
//
// Shared by Loan Collection (/api/loans/repayment) and the Loan Demand Notice report
// (/api/reports/loans/demand-notice), so a notice always shows the same amounts the
// collection screen would collect on that date.

import { effectiveFrequency, frequencyMonths, isRepaymentMethod } from "@/lib/loan-repayment-schedule"
import { collectionSummary, computeLoanDues, type DuesScheduleRow, type LoanDues } from "@/lib/loan-collection-dues"

export type Queryable = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> }

// Rates are never hardcoded: interest from the loan application (loan_applications.
// interest_rate; the sanction's, then the scheme's, when it isn't recorded), penal
// interest from the scheme.
//
// One SELECT for one loan (loadLoanContext) and for many (loadLoanContexts), so a list
// report can never disagree with the Loan Collection screen.
const CONTEXT_COLUMNS = `la.loan_application_id,
            la.application_status,
            la.loan_outstanding,
            COALESCE(NULLIF(la.interest_rate, 0), lsd.interest_rate) AS interest_rate,
            lsd.repayment_method,
            lsd.repayment_type AS repayment_frequency,
            sch.penal_interest_rate,
            sch.penalty_grace_days,
            sch.interest_calculation_method,
            sch.interest_rounding,
            sch.loan_gl_account,
            sch.interest_income_gl_account,
            sch.penal_interest_gl_account,
            disb.disbursement_date`

const contextFrom = (loanNoSql: string) => `FROM loan_transaction_details ref
     JOIN loan_applications la ON la.reference_no = ref.reference_no
     LEFT JOIN LATERAL (
       SELECT * FROM loan_schemes s
       WHERE s.scheme_id = la.scheme_id
       ORDER BY (s.branch_id::text = la.branch_id::text) DESC
       LIMIT 1
     ) sch ON true
     LEFT JOIN LATERAL (
       SELECT * FROM loan_sanction_details s
       WHERE s.loan_application_id = la.loan_application_id and s.branch_id = la.branch_id
       ORDER BY s.sanction_date DESC NULLS LAST, s.created_at DESC NULLS LAST
       LIMIT 1
     ) lsd ON true
     LEFT JOIN LATERAL (
       SELECT TO_CHAR(MIN(d.transaction_date), 'YYYY-MM-DD') AS disbursement_date
       FROM loan_transaction_details d
       WHERE d.loan_account_no = ${loanNoSql} AND d.transaction_type = 'DISBURSEMENT'
     ) disb ON true`

function withPeriod(ctx: any) {
  if (!ctx || !ctx.loan_gl_account) return null
  // Months in one repayment period: from the sanctioned frequency; loans sanctioned
  // before Repayment Type existed have the earlier monthly EMI schedule
  const periodMonths = isRepaymentMethod(ctx.repayment_method)
    ? frequencyMonths(effectiveFrequency(ctx.repayment_method, ctx.repayment_frequency))
    : 1
  return { ...ctx, periodMonths }
}

export async function loadLoanContext(db: Queryable, loanAccountNo: string, branchId: string) {
  const { rows } = await db.query(
    `SELECT ${CONTEXT_COLUMNS}
     ${contextFrom("$1")}
     WHERE ref.loan_account_no = $1 AND ref.branch_id = $2 AND ref.reference_no IS NOT NULL
     LIMIT 1`,
    [loanAccountNo, branchId]
  )
  return withPeriod(rows[0])
}

/** loadLoanContext for many loans of a branch in one query: loan account no → context (absent = no context) */
export async function loadLoanContexts(db: Queryable, loanAccountNos: string[], branchId: string) {
  const out = new Map<string, NonNullable<ReturnType<typeof withPeriod>>>()
  if (!loanAccountNos.length) return out
  const { rows } = await db.query(
    `SELECT DISTINCT ON (ref.loan_account_no) ref.loan_account_no AS ctx_loan_no, ${CONTEXT_COLUMNS}
     ${contextFrom("ref.loan_account_no")}
     WHERE ref.loan_account_no = ANY($1::text[]) AND ref.branch_id = $2 AND ref.reference_no IS NOT NULL
     ORDER BY ref.loan_account_no`,
    [loanAccountNos, branchId]
  )
  for (const r of rows) {
    const { ctx_loan_no, ...ctx } = r
    const c = withPeriod(ctx)
    if (c) out.set(String(ctx_loan_no), c)
  }
  return out
}

export type LoanContext = NonNullable<Awaited<ReturnType<typeof loadLoanContext>>>

export function duesFor(rows: DuesScheduleRow[], ctx: LoanContext, asOf: string): LoanDues {
  return computeLoanDues(rows, {
    asOf,
    disbursementDate: ctx.disbursement_date,
    annualRate: ctx.interest_rate,
    penalRate: ctx.penal_interest_rate,
    penaltyGraceDays: ctx.penalty_grace_days,
    periodMonths: ctx.periodMonths,
    interestMethod: ctx.interest_calculation_method,
    rounding: ctx.interest_rounding,
    // interest on the principal actually outstanding on the loan account
    outstandingPrincipal: ctx.loan_outstanding,
  })
}

// ---------------------------------------------------------------------------
// Outstanding of many loans at once (Report Bot, list reports)
// ---------------------------------------------------------------------------

/** What the Loan Collection screen shows for a loan before anything is collected. */
export type LoanOutstanding = { principal: number; interest: number; penal: number; total: number }

/** The screen's own summary (collectionSummary with nothing collected): principal + interest + penal = total */
export function outstandingFromDues(dues: LoanDues): LoanOutstanding {
  const s = collectionSummary(dues, { principal: 0, interest: 0, penal: 0 })
  return { principal: s.outstanding_principal, interest: s.applicable_interest, penal: s.other_charges, total: s.total_outstanding }
}

const CHUNK = 1000

/**
 * Principal / interest / penal / total outstanding of many loans of one branch as on a date,
 * worked out exactly as Loan Collection does (loadLoanContext + duesFor + collectionSummary),
 * with two queries per 1,000 loans instead of two per loan. A loan without interest settings
 * (no context, e.g. the scheme's loan GL account is missing) is absent from the result —
 * the screen cannot work out its dues either.
 */
export async function loadLoanOutstanding(db: Queryable, loanAccountNos: string[], branchId: string, asOf: string) {
  const out = new Map<string, LoanOutstanding>()
  const unique = Array.from(new Set(loanAccountNos.filter(Boolean)))
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK)
    const contexts = await loadLoanContexts(db, chunk, branchId)
    const wanted = chunk.filter(n => contexts.has(n))
    if (!wanted.length) continue
    // same rows as GET /api/loans/repayment (loan account no, ordered by instalment)
    const { rows } = await db.query(
      `SELECT * FROM loan_repayment_schedule_details
       WHERE loan_account_no = ANY($1::text[])
       ORDER BY loan_account_no, installment_no ASC`,
      [wanted]
    )
    const byLoan = new Map<string, DuesScheduleRow[]>()
    for (const r of rows) {
      const k = String(r.loan_account_no)
      if (!byLoan.has(k)) byLoan.set(k, [])
      byLoan.get(k)!.push(r)
    }
    for (const n of wanted) out.set(n, outstandingFromDues(duesFor(byLoan.get(n) ?? [], contexts.get(n)!, asOf)))
  }
  return out
}
