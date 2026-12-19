// Loan Demand Notice data: everything the notice prints for one member of a branch —
// the member (number, name, ledger folio), the branch name, and each of the member's
// running loans (ACTIVE / OVERDUE) with its loan number, loan (disbursement) date,
// earliest unpaid due date, sureties, and the principal, interest and penal interest
// due as on the notice date.
//
// Amounts come from the Loan Collection calculation (loadLoanContext + duesFor →
// computeLoanDues), so a notice shows what the collection screen would collect on that
// date. Read-only.

import { duesFor, loadLoanContext, type Queryable } from "@/lib/loan-dues-context"

/** null when the member is not in this branch */
export async function loadDemandNoticeData(db: Queryable, branchId: string, membershipNo: string, asOf: string) {
  const [{ rows: branchRows }, { rows: memberRows }] = await Promise.all([
    db.query(
      `SELECT bank_name, branch_name FROM branchparameters WHERE branch_id::text = $1 LIMIT 1`,
      [branchId]
    ),
    db.query(
      `SELECT m.membership_no::text AS membership_no, m.ledger_folio_number, c.full_name
       FROM memberships m
       JOIN customers c ON c.customer_code = m.customer_code
       WHERE m.membership_no::text = $1 AND m.branch_id::text = $2
       LIMIT 1`,
      [membershipNo, branchId]
    ),
  ])
  const member = memberRows[0]
  if (!member) return null

  // The member's running loans in this branch, with their loan account number
  const { rows: loanRows } = await db.query(
    `SELECT la.loan_application_id, la.reference_no, la.application_status,
            ls.scheme_name, ls.loan_type,
            TO_CHAR(lsd.sanction_date, 'YYYY-MM-DD') AS sanction_date,
            ltd.loan_account_no
     FROM loan_applications la
     LEFT JOIN loan_schemes ls ON ls.scheme_id = la.scheme_id AND ls.branch_id = la.branch_id
     LEFT JOIN LATERAL (
       SELECT s.sanction_date FROM loan_sanction_details s
       WHERE s.loan_application_id = la.loan_application_id
       ORDER BY s.sanction_date DESC NULLS LAST, s.created_at DESC NULLS LAST
       LIMIT 1
     ) lsd ON true
     LEFT JOIN LATERAL (
       SELECT t.loan_account_no FROM loan_transaction_details t
       WHERE t.reference_no = la.reference_no AND t.branch_id::text = la.branch_id::text
       LIMIT 1
     ) ltd ON true
     WHERE la.branch_id::text = $1 AND la.membership_no::text = $2
       AND la.application_status IN ('ACTIVE', 'OVERDUE')
     ORDER BY la.loan_application_id ASC`,
    [branchId, membershipNo]
  )

  const loans = await Promise.all(
    loanRows.map(async (l) => {
      const base = {
        loan_application_id: String(l.loan_application_id),
        loan_account_no: l.loan_account_no ? String(l.loan_account_no) : null,
        scheme_name: l.scheme_name ?? null,
        loan_type: l.loan_type ?? null,
        status: String(l.application_status ?? ""),
      }
      if (!l.loan_account_no) {
        return { ...base, available: false, reason: "Not disbursed yet" }
      }

      const ctx = await loadLoanContext(db, String(l.loan_account_no), branchId)
      if (!ctx) {
        return { ...base, available: false, reason: "Loan scheme settings are incomplete (loan GL account)" }
      }

      const [{ rows: schedule }, { rows: disb }, { rows: sureties }, { rows: shared }] = await Promise.all([
        db.query(
          `SELECT * FROM loan_repayment_schedule_details WHERE loan_account_no = $1 ORDER BY installment_no ASC`,
          [l.loan_account_no]
        ),
        db.query(
          `SELECT TO_CHAR(MIN(transaction_date), 'YYYY-MM-DD') AS disbursement_date
           FROM loan_transaction_details
           WHERE loan_account_no = $1 AND branch_id::text = $2 AND transaction_type = 'DISBURSEMENT'`,
          [l.loan_account_no, branchId]
        ),
        // Personal Surety: stored per application id (numbered per branch), so the
        // surety must also be a member of this branch, as when it was saved
        db.query(
          `SELECT c.full_name
           FROM personal_surety_details ps
           JOIN memberships sm ON sm.membership_no::text = ps.membership_no::text AND sm.branch_id::text = $2
           JOIN customers c ON c.customer_code = sm.customer_code
           WHERE ps.loan_application_id::text = $1
           ORDER BY ps.created_at ASC`,
          [String(l.loan_application_id), branchId]
        ),
        // Branches that have a loan with this account number
        db.query(
          `SELECT COUNT(DISTINCT branch_id) AS branches FROM loan_transaction_details WHERE loan_account_no = $1`,
          [l.loan_account_no]
        ),
      ])

      if (schedule.length === 0) {
        return { ...base, available: false, reason: "No repayment schedule" }
      }

      // A schedule with an invalid amount can't be worked out (Loan Collection can't
      // either): show that loan as unavailable instead of failing the whole notice
      let dues: ReturnType<typeof duesFor>
      try {
        dues = duesFor(schedule, ctx, asOf)
      } catch (e: any) {
        return { ...base, available: false, reason: `Dues could not be worked out: ${e?.message || "invalid schedule"}` }
      }
      const open = dues.installments.filter((x) => x.stage !== "PAID")
      if (open.length === 0) {
        return { ...base, available: false, reason: "No dues (all instalments paid)" }
      }

      return {
        ...base,
        available: true,
        loan_date: disb[0]?.disbursement_date ?? l.sanction_date ?? null,
        // Earliest instalment not yet paid
        due_date: open[0].due_date,
        overdue_days: open[0].overdue_days,
        principal: dues.totals.principal_outstanding,
        interest: dues.totals.interest_due,
        penal_interest: dues.totals.penal_due,
        sureties: sureties.map((s) => String(s.full_name ?? "").trim()).filter(Boolean),
        // The repayment schedule is stored by loan account number only, so when another
        // branch has a loan with the same number its rows can't be told apart. Loan
        // Collection uses the same schedule; the screen asks the user to verify.
        shared_loan_no: Number(shared[0]?.branches) > 1,
      }
    })
  )

  return {
    as_of: asOf,
    branch_name: branchRows[0]?.branch_name?.trim() || branchRows[0]?.bank_name?.trim() || "",
    member: {
      membership_no: member.membership_no,
      name: member.full_name ?? "",
      ledger_folio_no: member.ledger_folio_number ?? "",
    },
    loans,
  }
}

export type DemandNoticeApiData = NonNullable<Awaited<ReturnType<typeof loadDemandNoticeData>>>
