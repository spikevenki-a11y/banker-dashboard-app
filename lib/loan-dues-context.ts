// Loan, sanction and scheme settings the loan interest / penal interest calculation uses,
// and the dues worked out from them (lib/loan-collection-dues).
//
// Shared by Loan Collection (/api/loans/repayment) and the Loan Demand Notice report
// (/api/reports/loans/demand-notice), so a notice always shows the same amounts the
// collection screen would collect on that date.

import { effectiveFrequency, frequencyMonths, isRepaymentMethod } from "@/lib/loan-repayment-schedule"
import { computeLoanDues, type DuesScheduleRow, type LoanDues } from "@/lib/loan-collection-dues"

export type Queryable = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> }

// Rates are never hardcoded: interest from the loan application (loan_applications.
// interest_rate; the sanction's, then the scheme's, when it isn't recorded), penal
// interest from the scheme.
export async function loadLoanContext(db: Queryable, loanAccountNo: string, branchId: string) {
  const { rows } = await db.query(
    `SELECT la.loan_application_id,
            la.application_status,
            la.loan_outstanding,
            COALESCE(NULLIF(la.interest_rate, 0), lsd.interest_rate, sch.interest_rate) AS interest_rate,
            lsd.repayment_method,
            lsd.repayment_type AS repayment_frequency,
            sch.penal_interest_rate,
            sch.penalty_grace_days,
            sch.interest_calculation_method,
            sch.interest_rounding,
            sch.loan_gl_account,
            sch.interest_income_gl_account,
            sch.penal_interest_gl_account,
            disb.disbursement_date
     FROM loan_transaction_details ref
     JOIN loan_applications la ON la.reference_no = ref.reference_no
     LEFT JOIN LATERAL (
       SELECT * FROM loan_schemes s
       WHERE s.scheme_id = la.scheme_id
       ORDER BY (s.branch_id::text = la.branch_id::text) DESC
       LIMIT 1
     ) sch ON true
     LEFT JOIN LATERAL (
       SELECT * FROM loan_sanction_details s
       WHERE s.loan_application_id = la.loan_application_id
       ORDER BY s.sanction_date DESC NULLS LAST, s.created_at DESC NULLS LAST
       LIMIT 1
     ) lsd ON true
     LEFT JOIN LATERAL (
       SELECT TO_CHAR(MIN(d.transaction_date), 'YYYY-MM-DD') AS disbursement_date
       FROM loan_transaction_details d
       WHERE d.loan_account_no = $1 AND d.transaction_type = 'DISBURSEMENT'
     ) disb ON true
     WHERE ref.loan_account_no = $1 AND ref.branch_id = $2 AND ref.reference_no IS NOT NULL
     LIMIT 1`,
    [loanAccountNo, branchId]
  )
  const ctx = rows[0]
  if (!ctx || !ctx.loan_gl_account) return null
  // Months in one repayment period: from the sanctioned frequency; loans sanctioned
  // before Repayment Type existed have the earlier monthly EMI schedule
  const periodMonths = isRepaymentMethod(ctx.repayment_method)
    ? frequencyMonths(effectiveFrequency(ctx.repayment_method, ctx.repayment_frequency))
    : 1
  return { ...ctx, periodMonths }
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
