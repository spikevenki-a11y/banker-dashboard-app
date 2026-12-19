// Loans → Loan Collection: applying a collection to the repayment schedule and the loan
// application when its voucher is verified (FAS → Verify Vouchers), never when it is saved.
//
//   Save (POST /api/loans/repayment)  loan_transaction_details row, posting_status PENDING,
//                                     with the principal / interest / penal split and the
//                                     instalments it was taken against; GL voucher PENDING.
//                                     Schedule and loan application are not touched.
//   Verify → APPROVE                  postLoanCollectionsForBatch: the split is allocated to
//                                     the instalments as on the collection date (the same
//                                     calculation the save checked it with), the schedule is
//                                     updated, the row becomes POSTED, the loan outstanding is
//                                     set to the ledger's principal balance (principal only),
//                                     and the loan is closed when nothing is left.
//   Verify → REJECT                   rejectLoanCollectionsForBatch: the row becomes REJECTED;
//                                     schedule and loan application untouched.
//
// Both run on the verification's client inside its BEGIN … COMMIT — single verify
// (/api/fas/verify-voucher) and bulk verify (/api/fas/verify-voucher/bulk) alike — so a
// failure rolls the whole verification back. Only PENDING rows are picked up (and the voucher itself must be
// PENDING to be verified), so a collection is applied at most once.
// Schema: scripts/106_loan_collection_on_verify.sql.

import { duesFor, loadLoanContext, type Queryable } from "@/lib/loan-dues-context"
import { allocateCollection, applyCollection, type InstallmentUpdate } from "@/lib/loan-collection-dues"
import { add, sub, toPaise, toRupees, toSql, type Paise } from "@/lib/money"
import { loanTxnInBalanceSql } from "@/lib/loan-transaction-status"
import { voucherVerification } from "@/lib/voucher-verification"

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
  /** loan_applications.loan_outstanding after the collection */
  loan_outstanding: number
  /** the outstanding had drifted from the ledger and was set to the ledger balance */
  outstanding_corrected: boolean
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
    console.log(`Loan collection ${loanNo} (voucher ${t.voucher_no ?? "-"}): applied to ${updates.length} instalments`) 

    // The collection is now part of the loan's ledger. Marked first, so the ledger balance
    // read below includes it; a collection already posted is never deducted again.
    const done = await db.query(
      `UPDATE loan_transaction_details SET posting_status = 'POSTED'
       WHERE id = $1 AND posting_status = 'PENDING'
       RETURNING id`,
      [t.id]
    )
    if (done.rows.length !== 1) fail("already posted")

    // Loan outstanding = principal outstanding on the loan's ledger: disbursed principal less
    // the principal of verified collections (balance_after_transaction of its latest pending-
    // free, non-rejected transaction — the balance Loan Collection checks a collection
    // against). Only principal: interest and penal interest are income, never deducted.
    // Set from the ledger rather than reduced step by step, so an outstanding that had
    // drifted from it (a collection verified without this step, one deducted when saved and
    // later rejected) is put right instead of carried forward.
    const outstandingBefore = loan.loan_outstanding === null || loan.loan_outstanding === undefined
      ? null
      : toPaise(loan.loan_outstanding)
    const { rows: [ledger] } = await db.query(
      `SELECT t.balance_after_transaction AS balance
       FROM loan_transaction_details t
       WHERE t.loan_account_no = $1 AND ${loanTxnInBalanceSql("t")}
       ORDER BY t.created_at DESC
       LIMIT 1`,
      [loanNo]
    )
    let outstandingAfter: Paise
    if (ledger && ledger.balance !== null && ledger.balance !== undefined) {
      outstandingAfter = toPaise(ledger.balance)
    } else {
      // no ledger balance recorded: reduce the outstanding (or, when that isn't recorded
      // either, the balance the collection was saved against) by the principal
      const ledgerBefore = add(toPaise(t.balance_after_transaction ?? 0), principalP)
      outstandingAfter = sub(outstandingBefore ?? ledgerBefore, principalP)
    }
    if (outstandingAfter < 0) fail(`the loan outstanding would fall below zero (₹${toSql(outstandingAfter)})`)
    const expected = outstandingBefore === null ? null : sub(outstandingBefore, principalP)
    if (expected !== null && expected !== outstandingAfter) {
      console.warn(
        `Loan ${loanNo}: outstanding ₹${toSql(outstandingBefore!)} did not match its ledger; ` +
          `set to the ledger balance ₹${toSql(outstandingAfter)} (₹${toSql(expected)} by deduction)`
      )
    }
    await db.query(
      `UPDATE loan_applications
       SET loan_outstanding = $1::numeric, updated_at = NOW()
       WHERE loan_application_id = $2 AND branch_id = $3`,
      [toSql(outstandingAfter), ctx!.loan_application_id, t.branch_id]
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

    posted.push({
      loan_account_no: loanNo,
      voucher_no: t.voucher_no ?? null,
      installments_paid: updates.filter((u) => u.settled).map((u) => u.installment_no),
      loan_closed: loanClosed,
      loan_outstanding: toRupees(outstandingAfter),
      outstanding_corrected: expected !== null && expected !== outstandingAfter,
    })
  }
  return posted
}

export type StrandedSettlement = { posted: PostedLoanCollection[]; rejected: number }

/**
 * Finishes a loan's collections still PENDING although their voucher was already verified
 * or rejected — vouchers verified through Verify Vouchers → bulk approve / reject before
 * that path applied loan collections. A verified one is applied exactly as verification
 * would have applied it (postLoanCollectionsForBatch, as on its own date), a rejected one
 * is marked REJECTED. A later collection can't have been saved meanwhile (one pending
 * collection per loan), so applying it now gives the same schedule. Run it inside a
 * transaction: a failure throws and leaves the collection pending.
 */
export async function settleStrandedLoanCollections(
  db: Queryable,
  loanAccountNo: string,
  branchId: string | number
): Promise<StrandedSettlement> {
  const out: StrandedSettlement = { posted: [], rejected: 0 }
  if (!(await hasLoanPostingColumns(db))) return out
  const { rows } = await db.query(
    `SELECT t.gl_batch_id, UPPER(gb.status) AS voucher_status, MIN(t.created_at) AS first_at
     FROM loan_transaction_details t
     JOIN gl_batches gb ON gb.batch_id = t.gl_batch_id AND gb.branch_id = t.branch_id
     WHERE t.loan_account_no = $1 AND t.branch_id = $2 AND t.posting_status = 'PENDING'
       AND UPPER(gb.status) <> 'PENDING'
     GROUP BY t.gl_batch_id, UPPER(gb.status)
     ORDER BY first_at ASC`,
    [loanAccountNo, branchId]
  )
  for (const r of rows) {
    const status = voucherVerification(r.voucher_status)
    if (status === "VERIFIED") out.posted.push(...(await postLoanCollectionsForBatch(db, r.gl_batch_id, branchId)))
    else if (status === "REJECTED") out.rejected += await rejectLoanCollectionsForBatch(db, r.gl_batch_id, branchId)
  }
  return out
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
