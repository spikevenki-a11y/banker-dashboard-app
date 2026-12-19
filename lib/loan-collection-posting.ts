// Loans → Loan Collection: applying a collection to the repayment schedule and the loan
// application when its voucher is verified (FAS → Verify Vouchers), never when it is saved.
//
//   Save (POST /api/loans/repayment)  loan_transaction_details row, posting_status PENDING,
//                                     with the principal / interest / penal split and the
//                                     instalments it was taken against; GL voucher PENDING.
//                                     Schedule and loan application are not touched.
//   Verify → APPROVE                  postLoanCollectionsForBatch: the split is allocated to
//                                     the instalments as on the collection date (the same
//                                     calculation the save checked it with), the schedule and
//                                     loan outstanding are updated, the loan is closed when
//                                     nothing is left, and the row becomes POSTED.
//   Verify → REJECT                   rejectLoanCollectionsForBatch: the row becomes REJECTED;
//                                     schedule and loan application untouched.
//
// Both run on the verification's client inside its BEGIN … COMMIT, so a failure rolls the
// whole verification back. Only PENDING rows are picked up (and the voucher itself must be
// PENDING to be verified), so a collection is applied at most once.
// Schema: scripts/106_loan_collection_on_verify.sql.

import { duesFor, loadLoanContext, type Queryable } from "@/lib/loan-dues-context"
import { allocateCollection, applyCollection, type InstallmentUpdate } from "@/lib/loan-collection-dues"
import { add, toPaise, toRupees, toSql } from "@/lib/money"

export const LOAN_POSTING_MIGRATION_HINT =
  "Loan collection needs the database update scripts/106_loan_collection_on_verify.sql. Please ask the administrator to run it."

/** Whether scripts/106 has been run (loan_transaction_details.posting_status exists). */
export async function hasLoanPostingColumns(db: Queryable): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'loan_transaction_details'
       AND column_name = 'posting_status'
     LIMIT 1`
  )
  return rows.length > 0
}

/** Records a collection's effect on the instalments (amounts paid, interest / penal charged up to the date). */
export async function updateScheduleForCollection(
  db: Queryable,
  loanAccountNo: string,
  collectionDate: string,
  updates: InstallmentUpdate[]
) {
  if (updates.length === 0) return
  await db.query(
    `UPDATE loan_repayment_schedule_details s
     SET principal_paid           = u.principal_paid,
         interest_paid            = u.interest_paid,
         interest_charged         = u.interest_charged,
         interest_calculated_upto = u.interest_upto,
         penal_interest_charged   = u.penal_charged,
         penal_interest_paid      = u.penal_paid,
         penal_calculated_upto    = COALESCE(u.penal_upto, s.penal_calculated_upto),
         payment_status           = CASE WHEN u.settled THEN 'PAID' ELSE s.payment_status END,
         last_payment_date        = CASE WHEN u.paid_now THEN $2::date ELSE s.last_payment_date END
     FROM unnest(
       $3::int[], $4::numeric[], $5::numeric[], $6::numeric[], $7::date[],
       $8::numeric[], $9::numeric[], $10::date[], $11::boolean[], $12::boolean[]
     ) AS u(installment_no, principal_paid, interest_paid, interest_charged, interest_upto,
            penal_charged, penal_paid, penal_upto, settled, paid_now)
     WHERE s.loan_account_no = $1 AND s.installment_no = u.installment_no`,
    [
      loanAccountNo,
      collectionDate,
      updates.map((u) => u.installment_no),
      updates.map((u) => u.principal_paid),
      updates.map((u) => u.interest_paid),
      updates.map((u) => u.interest_charged),
      updates.map((u) => u.interest_calculated_upto),
      updates.map((u) => u.penal_interest_charged),
      updates.map((u) => u.penal_interest_paid),
      updates.map((u) => u.penal_calculated_upto),
      updates.map((u) => u.settled),
      updates.map((u) => u.paid_now),
    ]
  )
}

export type PostedLoanCollection = {
  loan_account_no: string
  voucher_no: number | null
  installments_paid: number[]
  loan_closed: boolean
}

/** APPROVE: applies the batch's pending loan collections. Throws (→ rollback) if one can't be applied. */
export async function postLoanCollectionsForBatch(db: Queryable, batchId: number | string, branchId: string | number) {
  if (!(await hasLoanPostingColumns(db))) return [] as PostedLoanCollection[]

  const { rows: txns } = await db.query(
    `SELECT id, loan_account_no, voucher_no, branch_id,
            TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date,
            credit_principal_amount, credit_interest_amount, credit_penal_interest_amount,
            balance_after_transaction, collection_installments
     FROM loan_transaction_details
     WHERE gl_batch_id = $1 AND branch_id = $2 AND posting_status = 'PENDING'
     ORDER BY created_at ASC
     FOR UPDATE`,
    [batchId, branchId]
  )

  const posted: PostedLoanCollection[] = []
  for (const t of txns) {
    const loanNo = String(t.loan_account_no)
    const fail = (msg: string): never => {
      throw new Error(`Loan collection ${loanNo} (voucher ${t.voucher_no ?? "-"}): ${msg}`)
    }

    const ctx = await loadLoanContext(db, loanNo, String(t.branch_id))
    if (!ctx) fail("loan account not found")

    const { rows: [loan] } = await db.query(
      `SELECT application_status, loan_outstanding FROM loan_applications
       WHERE loan_application_id = $1 AND branch_id = $2
       FOR UPDATE`,
      [ctx!.loan_application_id, t.branch_id]
    )
    if (!loan) fail("loan account not found")
    if (!["ACTIVE", "OVERDUE"].includes(String(loan.application_status).toUpperCase())) {
      fail(`the loan is ${String(loan.application_status).toLowerCase()}`)
    }
    ctx!.loan_outstanding = loan.loan_outstanding

    const { rows: schedule } = await db.query(
      `SELECT * FROM loan_repayment_schedule_details
       WHERE loan_account_no = $1
       ORDER BY installment_no ASC
       FOR UPDATE`,
      [loanNo]
    )

    // The same dues the collection was checked against when it was saved (as on its date)
    const dues = duesFor(schedule, ctx!, t.transaction_date)
    const principalP = toPaise(t.credit_principal_amount ?? 0)
    const split = {
      principal: toRupees(principalP),
      interest: toRupees(toPaise(t.credit_interest_amount ?? 0)),
      penal: toRupees(toPaise(t.credit_penal_interest_amount ?? 0)),
    }
    if (dues.account_outstanding !== null && principalP > toPaise(dues.account_outstanding)) {
      fail(`principal ₹${toSql(principalP)} exceeds the loan outstanding (₹${dues.account_outstanding.toFixed(2)})`)
    }
    const selected: number[] | null =
      Array.isArray(t.collection_installments) && t.collection_installments.length > 0
        ? t.collection_installments.map(Number)
        : null
    const { allocations, error } = allocateCollection(dues, split, selected)
    if (error) fail(error)

    const updates = applyCollection(dues, allocations)
    await updateScheduleForCollection(db, loanNo, t.transaction_date, updates)

    // Principal reduces the outstanding. One never recorded starts from the ledger
    // balance the collection was saved against.
    const ledgerBefore = add(toPaise(t.balance_after_transaction ?? 0), principalP)
    await db.query(
      `UPDATE loan_applications
       SET loan_outstanding = COALESCE(loan_outstanding, $3::numeric) - $1, updated_at = NOW()
       WHERE loan_application_id = $2 AND branch_id = $4`,
      [toSql(principalP), ctx!.loan_application_id, toSql(ledgerBefore), t.branch_id]
    )

    const { rows: [left] } = await db.query(
      `SELECT COUNT(*) AS pending FROM loan_repayment_schedule_details
       WHERE loan_account_no = $1 AND payment_status IN ('PENDING', 'OVERDUE')`,
      [loanNo]
    )
    const loanClosed = parseInt(left?.pending ?? "0") === 0
    if (loanClosed) {
      await db.query(
        `UPDATE loan_applications SET application_status = 'CLOSED', updated_at = NOW()
         WHERE loan_application_id = $1 AND branch_id = $2`,
        [ctx!.loan_application_id, t.branch_id]
      )
    }

    const done = await db.query(
      `UPDATE loan_transaction_details SET posting_status = 'POSTED'
       WHERE id = $1 AND posting_status = 'PENDING'
       RETURNING id`,
      [t.id]
    )
    if (done.rows.length !== 1) fail("already posted")

    posted.push({
      loan_account_no: loanNo,
      voucher_no: t.voucher_no ?? null,
      installments_paid: updates.filter((u) => u.settled).map((u) => u.installment_no),
      loan_closed: loanClosed,
    })
  }
  return posted
}

/** REJECT: marks the batch's pending loan collections rejected; schedule and loan untouched. */
export async function rejectLoanCollectionsForBatch(db: Queryable, batchId: number | string, branchId: string | number) {
  if (!(await hasLoanPostingColumns(db))) return 0
  const { rows } = await db.query(
    `UPDATE loan_transaction_details SET posting_status = 'REJECTED'
     WHERE gl_batch_id = $1 AND branch_id = $2 AND posting_status = 'PENDING'
     RETURNING id`,
    [batchId, branchId]
  )
  return rows.length
}
