import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import type { PoolClient } from "pg"
import pool from "@/lib/connection/db"
import { parseSelectedBatch, validateSelectedBatch, BatchValidationError } from "@/lib/validate-batch"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { formatCurrency } from "@/lib/number-format"
import { formatDate } from "@/lib/date-format"
import { SAVINGS_CLOSED_STATUS } from "@/lib/savings-closure"
import { calculateSavingsClosureInterest, type SavingsInterestResult } from "@/lib/savings-interest"

// Savings Management › Close Account
//
// GET  ?account_number=  → closure preview: balance, accrued interest, payout, and
//                           the reasons (if any) the account cannot be closed yet.
// POST                   → posts the closure voucher (maker side).
//
// Interest is calculated up to the day before the closure date from the account's
// daily balances and the scheme's method/rounding/minimums (lib/savings-interest).
//
// GL (payout = balance + interest paid):
//   DR Savings GL            balance    (ref: account number)
//   DR Interest Paid GL      interest   (only when interest is paid out)
//   CR Cash 23100000         payout     (CASH only; TRANSFER is balanced in its batch)
//
// The savings_transactions rows are PENDING; the account is zeroed and marked CLOSED
// when the batch is approved (lib/savings-closure). An account with nothing to pay out
// is closed at once, without a voucher.

const CASH_GL_ACCOUNT = 23100000
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

type ClosureAccount = {
  account_number: string
  membership_no: string
  account_status: string
  available_balance: string
  clear_balance: string
  unclear_balance: string
  savings_gl_account: string | null
  interest_paid_gl_account: string | null
  scheme_name: string
}

type Preview = {
  balance: number
  interest: SavingsInterestResult
  pendingTransactions: number
  pendingClosure: boolean
  blockers: string[]
}

async function loadAccount(client: PoolClient, accountNumber: string, branchId: string | number, lock: boolean) {
  const { rows } = await client.query<ClosureAccount>(
    `SELECT sa.account_number, sa.membership_no, sa.account_status,
            sa.available_balance, sa.clear_balance, sa.unclear_balance,
            ss.savings_gl_account, ss.interest_paid_gl_account,
            ss.scheme_name
       FROM savings_accounts sa
       JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id AND ss.branch_id = sa.branch_id
      WHERE sa.account_number = $1 AND sa.branch_id = $2
      ${lock ? "FOR UPDATE OF sa" : ""}`,
    [accountNumber, branchId]
  )
  return rows[0] ?? null
}

async function buildPreview(
  client: PoolClient,
  account: ClosureAccount,
  branchId: string | number,
  closureDate: string
): Promise<Preview> {
  const { rows: [pending] } = await client.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE transaction_type = 'CLOSURE')::int AS closures
       FROM savings_transactions
      WHERE account_number = $1 AND branch_id = $2 AND status = 'PENDING'`,
    [account.account_number, branchId]
  )

  const balance = round2(Number(account.available_balance) || 0)
  const interest = await calculateSavingsClosureInterest(client, account.account_number, branchId, closureDate)
  const status = String(account.account_status || "").toUpperCase()

  const blockers: string[] = []
  if (pending.closures > 0) {
    blockers.push("A closure for this account is already pending verification.")
  } else if (pending.total > 0) {
    blockers.push(
      `This account has ${pending.total} transaction${pending.total === 1 ? "" : "s"} pending verification. ` +
        "Verify or reject them before closing the account."
    )
  }
  if (status === SAVINGS_CLOSED_STATUS) blockers.push("This account is already closed.")
  else if (status !== "ACTIVE") blockers.push(`Only active accounts can be closed. Current status: ${account.account_status}.`)
  if ((Number(account.unclear_balance) || 0) > 0) {
    blockers.push(`Uncleared funds of ${formatCurrency(Number(account.unclear_balance))} must clear before closing.`)
  }
  if (balance < 0) blockers.push("The account balance is negative.")
  if (!account.savings_gl_account) blockers.push("Savings GL account is not configured for this scheme.")

  return {
    balance,
    interest,
    pendingTransactions: pending.total,
    pendingClosure: pending.closures > 0,
    blockers,
  }
}

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const accountNumber = new URL(req.url).searchParams.get("account_number")?.trim()
  if (!accountNumber) return NextResponse.json({ error: "Account number is required" }, { status: 400 })

  const client = await pool.connect()
  try {
    const account = await loadAccount(client, accountNumber, session.branch, false)
    if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 })

    const preview = await buildPreview(client, account, session.branch, session.businessDate)
    return NextResponse.json({
      accountNumber: account.account_number,
      schemeName: account.scheme_name,
      interestGlConfigured: !!account.interest_paid_gl_account,
      businessDate: session.businessDate,
      ...preview,
    })
  } catch (error) {
    console.error("Savings closure preview failed:", error)
    return NextResponse.json({ error: "Failed to load closure details" }, { status: 500 })
  } finally {
    client.release()
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await req.json()
    const accountNumber = String(body.accountNumber || "").trim()
    const voucherType = body.voucherType
    const payInterest = body.payInterest !== false
    const reason = String(body.reason || "").trim()
    const narration = String(body.narration || "").trim()
    const businessDate = session.businessDate

    if (!accountNumber) return NextResponse.json({ error: "Account number is required" }, { status: 400 })
    if (!reason) return NextResponse.json({ error: "Closure reason is required" }, { status: 400 })

    const dayendErr = await checkDayEndRestriction(session.branch, businessDate)
    if (dayendErr) return dayendErr

    const client = await pool.connect()
    try {
      await client.query("BEGIN")

      const account = await loadAccount(client, accountNumber, session.branch, true)
      if (!account) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Account not found" }, { status: 404 })
      }

      const preview = await buildPreview(client, account, session.branch, session.businessDate)
      if (preview.blockers.length > 0) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: preview.blockers[0], blockers: preview.blockers }, { status: 400 })
      }

      const balance = preview.balance
      const interest = payInterest ? preview.interest.interest : 0
      const payout = round2(balance + interest)
      const closureNarration = narration || `Savings Account Closure - ${reason}`
      const { fromDate, toDate } = preview.interest
      const interestNarration =
        `Interest on closure ${fromDate && toDate ? `(${formatDate(fromDate)} to ${formatDate(toDate)}) ` : ""}- ${accountNumber}`

      /* ---------- Nothing to pay out: close at once, no voucher ---------- */
      if (payout <= 0) {
        await client.query(
          `INSERT INTO savings_transactions (
             branch_id, account_number, transaction_date, value_date,
             transaction_type, voucher_type, debit_amount, credit_amount, running_balance,
             narration, status, created_by, created_at
           ) VALUES ($1,$2,$3,$3,'CLOSURE',NULL,0,0,0,$4,'COMPLETED',$5,clock_timestamp())`,
          [session.branch, accountNumber, businessDate, closureNarration, session.userId]
        )
        await client.query(
          `UPDATE savings_accounts
              SET available_balance = 0, clear_balance = 0, unclear_balance = 0,
                  accrued_interest_balance = 0, last_interest_calculated_date = $2, account_status = $1,
                  account_closed_date = $2, updated_at = NOW()
            WHERE account_number = $3 AND branch_id = $4`,
          [SAVINGS_CLOSED_STATUS, businessDate, accountNumber, session.branch]
        )
        await client.query(
          `UPDATE savings_interest_accrual SET is_posted = true
            WHERE branch_id = $1 AND account_number = $2 AND is_posted = false`,
          [session.branch, accountNumber]
        )
        await client.query("COMMIT")
        return NextResponse.json({
          success: true,
          closedImmediately: true,
          payout: 0,
          message: `Account ${accountNumber} had no balance to pay out and has been closed.`,
        })
      }

      /* ---------- Payout: post a closure voucher ---------- */
      if (!voucherType || !["CASH", "TRANSFER"].includes(voucherType)) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Valid voucher type (CASH/TRANSFER) is required" }, { status: 400 })
      }
      if (interest > 0 && !account.interest_paid_gl_account) {
        await client.query("ROLLBACK")
        return NextResponse.json(
          { error: "Interest Paid GL account is not configured for this scheme. Close without paying interest, or configure the scheme." },
          { status: 400 }
        )
      }

      // Batch
      let batchId = 0
      let voucherNo = 0
      const selectedBatchId = voucherType === "TRANSFER" ? parseSelectedBatch(body.selectedBatch) : 0
      if (selectedBatchId > 0) {
        const batch = await validateSelectedBatch(client, selectedBatchId, session)
        batchId = batch.batch_id
        voucherNo = batch.voucher_id
      } else {
        const { rows: [seq] } = await client.query(
          `UPDATE gl_batch_sequences SET last_batch_id = last_batch_id + 1
            WHERE branch_id = $1 RETURNING last_batch_id`,
          [session.branch]
        )
        batchId = seq.last_batch_id
        const { rows: [voucher] } = await client.query(
          `INSERT INTO voucher_sequences (branch_id, business_date, last_voucher_no)
           VALUES ($1, $2, 1)
           ON CONFLICT (branch_id, business_date)
           DO UPDATE SET last_voucher_no = voucher_sequences.last_voucher_no + 1
           RETURNING last_voucher_no`,
          [session.branch, businessDate]
        )
        voucherNo = voucher.last_voucher_no
        await client.query(
          `INSERT INTO gl_batches (business_date, branch_id, batch_id, voucher_id, voucher_type, maker_id, status)
           VALUES ($1,$2,$3,$4,$5,$6,'PENDING')`,
          [businessDate, session.branch, batchId, voucherNo, voucherType, session.userId]
        )
      }

      const insertLine = (accountCode: string | number, refAccountId: string, debit: number, credit: number, text: string) =>
        client.query(
          `INSERT INTO gl_batch_lines (
             branch_id, batch_id, business_date, accountcode, ref_account_id,
             debit_amount, credit_amount, voucher_id, narration, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [session.branch, batchId, businessDate, accountCode, refAccountId, debit, credit, voucherNo, text, session.userId]
        )

      if (balance > 0) await insertLine(account.savings_gl_account!, accountNumber, balance, 0, closureNarration)
      if (interest > 0) {
        await insertLine(account.interest_paid_gl_account!, accountNumber, interest, 0, interestNarration)
      }
      if (voucherType === "CASH") await insertLine(CASH_GL_ACCOUNT, "0", 0, payout, closureNarration)

      // Savings ledger: interest credited first, then the full payout debited to zero.
      if (interest > 0) {
        await client.query(
          `INSERT INTO savings_transactions (
             branch_id, account_number, transaction_date, value_date,
             transaction_type, voucher_type, debit_amount, credit_amount, running_balance,
             narration, voucher_no, gl_batch_id, status, created_by, created_at
           ) VALUES ($1,$2,$3,$3,'INTEREST',$4,0,$5,$6,$7,$8,$9,'PENDING',$10,clock_timestamp())`,
          [session.branch, accountNumber, businessDate, voucherType, interest, payout,
           interestNarration, voucherNo, batchId, session.userId]
        )
      }
      await client.query(
        `INSERT INTO savings_transactions (
           branch_id, account_number, transaction_date, value_date,
           transaction_type, voucher_type, debit_amount, credit_amount, running_balance,
           narration, voucher_no, gl_batch_id, status, created_by, created_at
         ) VALUES ($1,$2,$3,$3,'CLOSURE',$4,$5,0,0,$6,$7,$8,'PENDING',$9,clock_timestamp())`,
        [session.branch, accountNumber, businessDate, voucherType, payout, closureNarration, voucherNo, batchId, session.userId]
      )

      await client.query("COMMIT")

      return NextResponse.json({
        success: true,
        closedImmediately: false,
        voucher_no: voucherNo,
        batch_id: batchId,
        balance,
        interest,
        payout,
        status: "PENDING_APPROVAL",
        message:
          `Closure of account ${accountNumber} posted. Payout ${formatCurrency(payout)}` +
          (interest > 0 ? ` (balance ${formatCurrency(balance)} + interest ${formatCurrency(interest)})` : "") +
          `. ${voucherType === "CASH" ? "" : `Batch: ${batchId}, `}Voucher: ${voucherNo}. ` +
          "The account will be closed once the voucher is verified.",
      })
    } catch (err) {
      await client.query("ROLLBACK")
      throw err
    } finally {
      client.release()
    }
  } catch (error: any) {
    if (error instanceof BatchValidationError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("Savings account closure failed:", error)
    return NextResponse.json({ error: error.message || "Failed to close account" }, { status: 500 })
  }
}
