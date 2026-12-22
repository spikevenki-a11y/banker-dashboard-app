import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { duesFor, loadLoanContext } from "@/lib/loan-dues-context"
import { loanTxnInBalanceSql, loanTxnNotRejectedSql } from "@/lib/loan-transaction-status"
import {
  hasLoanPostingColumns,
  LOAN_POSTING_MIGRATION_HINT,
  settleStrandedLoanCollections,
} from "@/lib/loan-collection-posting"
import {
  allocateCollection,
  applyCollection,
  collectionScope,
  installmentPaid,
  installmentStatus,
  isYmd,
  splitCollection,
  type CollectionSplit,
} from "@/lib/loan-collection-dues"
import { add, parseAmountInput, sub, toPaise, toRupees, toSql, ZERO_PAISE } from "@/lib/money"

const MIGRATION_HINT =
  "Loan collection needs the database update scripts/093_loan_collection_interest.sql. Please ask the administrator to run it."

// GET: repayment schedule, transactions, and the interest / penal interest due as on
// the collection date (?asOf=YYYY-MM-DD, default the business date)
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const branchId = session.branch
    const { searchParams } = new URL(request.url)
    const loanAccountNo = searchParams.get("loanAccountNo")
    const asOfParam = searchParams.get("asOf")

    if (!loanAccountNo) {
      return NextResponse.json({ error: "Loan account number is required" }, { status: 400 })
    }
    if (asOfParam && !isYmd(asOfParam)) {
      return NextResponse.json({ error: "Invalid collection date" }, { status: 400 })
    }
    const asOf = asOfParam || session.businessDate

    // A collection whose voucher was verified / rejected without the loan step (bulk
    // verify before it applied loan collections) is finished first, so the schedule below
    // includes it
    let postingError: string | null = null
    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      await settleStrandedLoanCollections(client, loanAccountNo, branchId)
      await client.query("COMMIT")
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {})
      postingError = e?.message || "The verified collection could not be applied"
      console.error("Failed to apply a verified loan collection:", e)
    } finally {
      client.release()
    }

    // Get repayment schedule
    const { rows: schedule } = await pool.query(
      `SELECT * FROM loan_repayment_schedule_details
       WHERE loan_account_no = $1
       ORDER BY installment_no ASC`,
      [loanAccountNo]
    )

    // Get loan transactions, pending or verified, each with its GL voucher's status
    // (voucher numbers run per branch per business date). Rejected ones stay in the
    // table for audit but are not listed.
    const { rows: transactions } = await pool.query(
      `SELECT t.*, gb.status AS voucher_status
       FROM loan_transaction_details t
       LEFT JOIN LATERAL (
         SELECT b.status FROM gl_batches b
         WHERE b.branch_id = t.branch_id
           AND b.business_date = t.transaction_date
           AND b.voucher_id = t.voucher_no
         ORDER BY b.created_at DESC
         LIMIT 1
       ) gb ON TRUE
       WHERE t.loan_account_no = $1 AND t.branch_id = $2
         AND ${loanTxnNotRejectedSql("t")}
       ORDER BY t.transaction_date DESC, t.created_at DESC`,
      [loanAccountNo, branchId]
    )

    // Get loan summary
    const { rows: summary } = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE payment_status = 'PAID') as paid_installments,
         COUNT(*) FILTER (WHERE payment_status = 'PENDING') as pending_installments,
         COUNT(*) FILTER (WHERE payment_status = 'OVERDUE') as overdue_installments,
         SUM(CASE WHEN payment_status = 'PAID' THEN principal_amount ELSE 0 END) as total_principal_paid,
         SUM(CASE WHEN payment_status = 'PAID' THEN interest_amount ELSE 0 END) as total_interest_paid,
         SUM(CASE WHEN payment_status = 'PENDING' OR payment_status = 'OVERDUE' THEN balance_principal ELSE 0 END) as outstanding_principal,
         MIN(CASE WHEN payment_status = 'PENDING' THEN due_date END) as next_due_date,
         MIN(CASE WHEN payment_status = 'PENDING' THEN total_installment END) as next_emi_amount
       FROM loan_repayment_schedule_details
       WHERE loan_account_no = $1`,
      [loanAccountNo]
    )

    const ctx = await loadLoanContext(pool, loanAccountNo, branchId)
    const dues = ctx ? duesFor(schedule, ctx, asOf) : null

    // Each instalment's status, amount paid and balance due on the ERP business date (not
    // the collection date being looked at). Paid amounts are on the schedule only once a
    // collection's voucher is verified, so pending / rejected collections don't count.
    const businessDate = String(session.businessDate).slice(0, 10)
    const businessDues = !ctx ? null : asOf === businessDate ? dues : duesFor(schedule, ctx, businessDate)
    const dueByNo = new Map((businessDues?.installments ?? []).map((d) => [d.installment_no, d]))
    const scheduleWithStatus = schedule.map((r) => {
      const status = installmentStatus(r, businessDate)
      const d = dueByNo.get(Number(r.installment_no))
      return {
        ...r,
        installment_status: status,
        paid_amount: installmentPaid(r),
        // principal + interest + penal still due on the instalment as on the business date
        balance_due:
          status === "PAID" || !d ? 0 : toRupees(add(toPaise(d.principal_unpaid), toPaise(d.interest_due), toPaise(d.penal_due))),
      }
    })

    // A collection saved but not yet verified: the schedule and dues don't include it yet
    let pendingCollection: { voucher_no: number | null; transaction_date: string; posting_error?: string } | null = null
    if (await hasLoanPostingColumns(pool)) {
      const { rows: [p] } = await pool.query(
        `SELECT voucher_no, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date
         FROM loan_transaction_details
         WHERE loan_account_no = $1 AND branch_id = $2 AND posting_status = 'PENDING'
         ORDER BY created_at DESC LIMIT 1`,
        [loanAccountNo, branchId]
      )
      if (p) {
        pendingCollection = { voucher_no: p.voucher_no, transaction_date: p.transaction_date }
        if (postingError) pendingCollection.posting_error = postingError
      }
    }

    return NextResponse.json({
      schedule: scheduleWithStatus,
      transactions,
      summary: summary[0] || {},
      business_date: session.businessDate,
      dues,
      // principal outstanding on the loan account (loan_applications.loan_outstanding)
      account_balance: dues?.account_outstanding ?? null,
      penal_gl_configured: !!ctx?.penal_interest_gl_account,
      pending_collection: pendingCollection,
    })
  } catch (error: any) {
    console.error("Failed to fetch repayment details:", error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Amount from the request body as paise; undefined when not sent, null when invalid
function optionalAmount(v: unknown) {
  if (v === undefined || v === null || v === "") return undefined
  return parseAmountInput(v)
}

// POST: Record loan repayment. Interest and penal interest are worked out here from the
// repayment schedule as on the business date; the amounts collected are checked against
// them so nothing is charged twice or more than is due.
// The collection is saved PENDING with its GL voucher: the repayment schedule and the
// loan application are updated only when the voucher is verified, and never when it is
// rejected (lib/loan-collection-posting, FAS → Verify Vouchers).
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const client = await pool.connect()

  try {
    const branchId = session.branch
    const businessDate = session.businessDate
    const body = await request.json()

    const {
      loan_account_no,
      payment_amount,
      payment_mode, // 'CASH' or 'TRANSFER'
      installment_numbers, // Array of installment numbers to pay
      narration,
      principal_amount, // Optional: explicit principal breakup from UI
      interest_amount,  // Optional: explicit interest breakup from UI
      penal_interest_amount, // Optional: explicit penal interest from UI
      collection_date, // Optional: the date the UI calculated dues for
    } = body

    if (!loan_account_no || !payment_amount || !payment_mode) {
      return NextResponse.json(
        { error: "Loan account, amount, and payment mode are required" },
        { status: 400 }
      )
    }

    if (!["CASH", "TRANSFER"].includes(payment_mode)) {
      return NextResponse.json({ error: "Invalid payment mode" }, { status: 400 })
    }

    const payAmt = parseAmountInput(payment_amount)
    if (payAmt === null || payAmt <= 0) {
      return NextResponse.json({ error: "Payment amount must be greater than zero" }, { status: 400 })
    }

    if (collection_date && collection_date !== businessDate) {
      return NextResponse.json(
        { error: `Collections are posted on the business date (${businessDate}). Recalculate the dues as on that date.` },
        { status: 400 }
      )
    }

    // Explicit breakup, if any of it was sent
    const pIn = optionalAmount(principal_amount)
    const iIn = optionalAmount(interest_amount)
    const penIn = optionalAmount(penal_interest_amount)
    if (pIn === null || iIn === null || penIn === null) {
      return NextResponse.json({ error: "Principal, Interest and Penal Interest must be valid amounts" }, { status: 400 })
    }
    const explicitBreakup = pIn !== undefined || iIn !== undefined || penIn !== undefined
    if (explicitBreakup) {
      const parts = [pIn ?? ZERO_PAISE, iIn ?? ZERO_PAISE, penIn ?? ZERO_PAISE]
      if (parts.some((p) => p < 0)) {
        return NextResponse.json({ error: "Principal, Interest and Penal Interest cannot be negative" }, { status: 400 })
      }
      if (add(...parts) !== payAmt) {
        return NextResponse.json(
          { error: "Principal + Interest + Penal Interest must equal total payment amount" },
          { status: 400 }
        )
      }
    }

    const selected: number[] | null =
      Array.isArray(installment_numbers) && installment_numbers.length > 0
        ? installment_numbers.map(Number).filter(Number.isFinite)
        : null

    const dayendErr = await checkDayEndRestriction(branchId, businessDate)
    if (dayendErr) return dayendErr

    if (!(await hasLoanPostingColumns(client))) {
      return NextResponse.json({ error: LOAN_POSTING_MIGRATION_HINT }, { status: 500 })
    }

    await client.query("BEGIN")

    // Finish a collection whose voucher was already verified / rejected (see GET) before
    // this one is worked out on the schedule
    await settleStrandedLoanCollections(client, loan_account_no, branchId)

    const ctx = await loadLoanContext(client, loan_account_no, branchId)
    if (!ctx) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Loan account not found" }, { status: 404 })
    }

    const loanGL = ctx.loan_gl_account
    const interestGL = ctx.interest_income_gl_account
    const penalGL = ctx.penal_interest_gl_account
    const loanApplicationId = ctx.loan_application_id

    // Lock the loan so concurrent collections on the same account are serialised
    const { rows: [loanRow] } = await client.query(
      `SELECT application_status, loan_outstanding FROM loan_applications
       WHERE loan_application_id = $1 AND branch_id = $2
       FOR UPDATE`,
      [loanApplicationId, branchId]
    )
    if (!loanRow) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Loan account not found" }, { status: 404 })
    }
    if (!["ACTIVE", "OVERDUE"].includes(String(loanRow.application_status).toUpperCase())) {
      await client.query("ROLLBACK")
      return NextResponse.json(
        { error: `Collection is not allowed on a ${String(loanRow.application_status).toLowerCase()} loan` },
        { status: 400 }
      )
    }

    // One collection at a time: the next is worked out once the last is verified or rejected
    const { rows: [pendingTxn] } = await client.query(
      `SELECT voucher_no, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date
       FROM loan_transaction_details
       WHERE loan_account_no = $1 AND posting_status = 'PENDING'
       LIMIT 1`,
      [loan_account_no]
    )
    if (pendingTxn) {
      await client.query("ROLLBACK")
      return NextResponse.json(
        {
          error:
            `A collection on this loan (voucher ${pendingTxn.voucher_no ?? "-"} of ${pendingTxn.transaction_date}) is awaiting verification. ` +
            `Verify or reject that voucher before recording another collection.`,
        },
        { status: 409 }
      )
    }

    // Interest runs on the outstanding as it stands now, read under the lock
    ctx.loan_outstanding = loanRow.loan_outstanding

    // Latest schedule (with amounts already collected), locked for this collection
    const { rows: scheduleRows } = await client.query(
      `SELECT * FROM loan_repayment_schedule_details
       WHERE loan_account_no = $1
       ORDER BY installment_no ASC
       FOR UPDATE`,
      [loan_account_no]
    )

    // Authoritative dues as on the business date
    const dues = duesFor(scheduleRows, ctx, businessDate)

    if (collectionScope(dues, selected).length === 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "No pending installments found" }, { status: 400 })
    }

    // Split: as entered, or penal interest → all interest (overdue, then accrued) →
    // principal (overdue, then later instalments)
    let split: CollectionSplit
    if (explicitBreakup) {
      split = {
        principal: toRupees(pIn ?? ZERO_PAISE),
        interest: toRupees(iIn ?? ZERO_PAISE),
        penal: toRupees(penIn ?? ZERO_PAISE),
      }
    } else {
      const auto = splitCollection(dues, toRupees(payAmt), selected)
      if (auto.excess > 0) {
        await client.query("ROLLBACK")
        const due = toRupees(sub(payAmt, toPaise(auto.excess)))
        return NextResponse.json(
          { error: `Payment amount exceeds the pending dues (₹${due.toFixed(2)})` },
          { status: 400 }
        )
      }
      split = { principal: auto.principal, interest: auto.interest, penal: auto.penal }
    }

    // Each component must not exceed what is due — stops duplicate interest / penal
    const { allocations, error: allocError } = allocateCollection(dues, split, selected)
    if (allocError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: allocError }, { status: 400 })
    }

    const finalPrincipalPaid = toPaise(split.principal)
    const finalInterestPaid = toPaise(split.interest)
    const finalPenalPaid = toPaise(split.penal)

    if (finalPenalPaid > 0 && !penalGL) {
      await client.query("ROLLBACK")
      return NextResponse.json(
        { error: "Penal interest GL account is not configured for this loan scheme" },
        { status: 400 }
      )
    }

    // Get current balance (tracks remaining principal only) — rejected collections don't count
    const { rows: balanceRows } = await client.query(
      `SELECT COALESCE(t.balance_after_transaction, 0) as balance
       FROM loan_transaction_details t
       WHERE t.loan_account_no = $1 AND ${loanTxnInBalanceSql("t")}
       ORDER BY t.created_at DESC LIMIT 1`,
      [loan_account_no]
    )
    const currentBalance = toPaise(balanceRows[0]?.balance || "0")
    if (finalPrincipalPaid > currentBalance) {
      await client.query("ROLLBACK")
      return NextResponse.json(
        { error: `Principal (₹${toSql(finalPrincipalPaid)}) exceeds the outstanding balance (₹${toSql(currentBalance)})` },
        { status: 400 }
      )
    }
    // Principal can't exceed the loan account's outstanding either
    if (dues.account_outstanding !== null && finalPrincipalPaid > toPaise(dues.account_outstanding)) {
      await client.query("ROLLBACK")
      return NextResponse.json(
        { error: `Principal (₹${toSql(finalPrincipalPaid)}) exceeds the loan outstanding (₹${dues.account_outstanding.toFixed(2)})` },
        { status: 400 }
      )
    }
    const newBalance = sub(currentBalance, finalPrincipalPaid)

    // Create batch for GL entries
    const { rows: [batch] } = await client.query(`
      UPDATE gl_batch_sequences
      SET last_batch_id = last_batch_id + 1
      WHERE branch_id = $1
      RETURNING last_batch_id
    `, [branchId])
    const batchId = batch.last_batch_id

    // Generate voucher number
    const { rows: [voucher] } = await client.query(`
      INSERT INTO voucher_sequences (branch_id, business_date, last_voucher_no)
      VALUES ($1, $2, 1)
      ON CONFLICT (branch_id, business_date)
      DO UPDATE SET last_voucher_no = voucher_sequences.last_voucher_no + 1
      RETURNING last_voucher_no
    `, [branchId, businessDate])
    const voucherNo = voucher.last_voucher_no

    // Create GL batch
    await client.query(`
      INSERT INTO gl_batches (
        business_date, branch_id, batch_id, voucher_id,
        voucher_type, maker_id, status
      ) VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
    `, [businessDate, branchId, batchId, voucherNo, payment_mode, session.userId])

    const insertLine = (accountcode: string, refAccount: string, debit: string, credit: string, lineNarration: string) =>
      client.query(`
        INSERT INTO gl_batch_lines (
          branch_id, batch_id, business_date,
          accountcode, ref_account_id,
          debit_amount, credit_amount,
          voucher_id, narration, created_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `, [branchId, batchId, businessDate, accountcode, refAccount, debit, credit, voucherNo, lineNarration, session.userId])

    // GL Entries: DR Cash/Bank = CR Principal + CR Interest + CR Penal Interest
    const cashGlAccount = payment_mode === 'CASH' ? '23100000' : '11100000'
    await insertLine(cashGlAccount, '0', toSql(payAmt), "0", narration || "Loan Repayment")
    if (finalPrincipalPaid > 0) {
      await insertLine(loanGL, loan_account_no, "0", toSql(finalPrincipalPaid), "Principal Repayment")
    }
    if (finalInterestPaid > 0) {
      await insertLine(interestGL, loan_account_no, "0", toSql(finalInterestPaid), "Interest Receipt")
    }
    if (finalPenalPaid > 0) {
      await insertLine(penalGL, loan_account_no, "0", toSql(finalPenalPaid), "Penal Interest Receipt")
    }

    // What the collection will do to the instalments once its voucher is verified (the
    // schedule itself is updated then, not now)
    const updates = applyCollection(dues, allocations)
    const paidInstallments = updates.filter((u) => u.settled).map((u) => u.installment_no)
    // Penal interest not collected on an instalment settled now is waived
    const penalWaived = toRupees(
      add(...updates.filter((u) => u.settled).map((u) => sub(toPaise(u.penal_interest_charged), toPaise(u.penal_interest_paid))))
    )

    // Insert the loan transaction, pending verification, with its split, its voucher's
    // batch and the instalments it was taken against
    await client.query(`
      INSERT INTO loan_transaction_details (
        transaction_date, branch_id, voucher_no, loan_account_no,
        transaction_type, debit_amount, credit_principal_amount, credit_interest_amount,
        credit_penal_interest_amount, balance_after_transaction, remarks, created_at,
        posting_status, gl_batch_id, collection_installments
      ) VALUES ($1, $2, $3, $4, 'REPAYMENT', 0, $5, $6, $7, $8, $9, NOW(), 'PENDING', $10, $11::int[])
    `, [
      businessDate, branchId, voucherNo, loan_account_no,
      toSql(finalPrincipalPaid), toSql(finalInterestPaid), toSql(finalPenalPaid),
      toSql(newBalance),
      narration || (paidInstallments.length ? `Repayment - EMI ${paidInstallments.join(',')}` : "Repayment"),
      batchId,
      selected,
    ])

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      message: "Collection saved. It is applied to the loan when its voucher is verified.",
      pending_verification: true,
      voucher_no: voucherNo,
      batch_id: batchId,
      principal_paid: toRupees(finalPrincipalPaid),
      interest_paid: toRupees(finalInterestPaid),
      penal_interest_paid: toRupees(finalPenalPaid),
      penal_interest_waived: penalWaived,
      installments_paid: paidInstallments,
      // the loan is unchanged until the voucher is verified
      outstanding_balance: toRupees(currentBalance),
      outstanding_after_verification: toRupees(newBalance),
      loan_status: String(loanRow.application_status).toUpperCase(),
    })

  } catch (error: any) {
    await client.query("ROLLBACK")
    console.error("Failed to record repayment:", error)
    // undefined_column: the schedule / transaction columns from migration 093 are missing
    if (error?.code === "42703") {
      return NextResponse.json({ error: `${MIGRATION_HINT} ${LOAN_POSTING_MIGRATION_HINT}` }, { status: 500 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  } finally {
    client.release()
  }
}
