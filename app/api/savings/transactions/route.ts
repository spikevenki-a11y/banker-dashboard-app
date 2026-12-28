import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import type { PoolClient } from "pg"
import { parseSelectedBatch, validateSelectedBatch, BatchValidationError } from "@/lib/validate-batch"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { formatCurrency } from "@/lib/number-format"
import { hasPendingSavingsClosure, PENDING_CLOSURE_MESSAGE } from "@/lib/savings-closure"
import { PASSED_STATUSES } from "@/lib/porting/ledger-balances"
import { z } from "zod"
import { toSql } from "@/lib/money"
import {
  DUPLICATE_DEPOSIT_WINDOW_SECONDS,
  checkDepositAmount,
  depositLimitsOf,
  depositPanError,
  isPanRequiredForDeposit,
  normalizePan,
} from "@/lib/savings-deposit-rules"
import { memberCashDepositsOn, memberPanOnFile } from "@/lib/savings-deposit-server"
import { readSectionSnapshot, recordSectionChanges } from "@/lib/member-edit-history"

// Request body. Extra keys are ignored; type and value rules for amount and
// voucherType are checked below with their existing messages.
const TransactionBody = z.object({
  accountNumber: z.union([z.string(), z.number()]).nullish(),
  transactionType: z.string().nullish(),
  amount: z.union([z.string(), z.number()]).nullish(),
  narration: z.string().nullish(),
  voucherType: z.string().nullish(),
  selectedBatch: z.unknown().optional(),
  /** Savings Deposit: the member's PAN, when the day's cash deposits need one and none is on file */
  pan: z.string().max(20).nullish(),
})

/** A refusal raised inside the transaction: rolled back and answered with this status. */
class DepositCheckError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message)
  }
}

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const branchId = session.branch

    const { searchParams } = new URL(request.url)
    const accountNumber = searchParams.get("account")
    const limit = parseInt(searchParams.get("limit") || "50")
    const offset = parseInt(searchParams.get("offset") || "0")

    if (!accountNumber) {
      return NextResponse.json({ error: "Account number is required" }, { status: 400 })
    }

    // ?posted=1 → only transactions whose voucher has been passed (verified), using the
    // same passed-status list as the ledger / Day Book / Cash Book. Draft, pending,
    // rejected and cancelled vouchers are excluded. A row with no voucher at all (e.g. a
    // zero-balance closure, which needs none) counts only when it is itself COMPLETED.
    // The same condition drives the list and the count, so pagination stays consistent.
    const postedOnly = ["1", "true"].includes((searchParams.get("posted") || "").toLowerCase())
    const params: unknown[] = [accountNumber, branchId]
    let postedFilter = ""
    if (postedOnly) {
      params.push(PASSED_STATUSES)
      postedFilter = `
         AND (
           (st.gl_batch_id IS NOT NULL AND UPPER(TRIM(gb.status)) = ANY($${params.length}::text[]))
           OR (st.gl_batch_id IS NULL AND UPPER(TRIM(st.status)) = 'COMPLETED')
         )`
    }

    const fromWhere = `
       FROM savings_transactions st
       LEFT JOIN gl_batches gb ON gb.branch_id = st.branch_id AND gb.batch_id = st.gl_batch_id
       WHERE st.account_number = $1 AND st.branch_id = $2${postedFilter}`

    // created_by is users.id (current login) or staff_users.id (older rows)
    const { rows: transactions } = await pool.query(
      `SELECT
         st.*,
         gb.status as batch_status,
         gb.voucher_type as batch_voucher_type,
         COALESCE(
           (SELECT u.full_name FROM users u WHERE u.id::text = st.created_by::text LIMIT 1),
           (SELECT s.full_name FROM staff_users s WHERE s.id::text = st.created_by::text LIMIT 1)
         ) AS created_by_name
       ${fromWhere}
       ORDER BY st.transaction_date DESC, st.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    )

    const { rows: countResult } = await pool.query(`SELECT COUNT(*) as total ${fromWhere}`, params)

    return NextResponse.json({
      transactions,
      total: parseInt(countResult[0]?.total || "0"),
    })
  } catch (error) {
    console.error("Failed to fetch transactions:", error)
    return NextResponse.json({ error: "Failed to fetch transactions" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await request.json().catch(() => null)
    const parsed = TransactionBody.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request body", code: "INVALID_BODY" }, { status: 400 })
    }
    const { accountNumber, transactionType, amount, narration, voucherType, selectedBatch } = body
    const panInput = normalizePan(parsed.data.pan)

    const businessDate = session.businessDate

    if (!accountNumber || !transactionType || !amount) {
      return NextResponse.json(
        { error: "Account number, transaction type, and amount are required" },
        { status: 400 }
      )
    }

    if (!voucherType || !["CASH", "TRANSFER"].includes(voucherType)) {
      return NextResponse.json({ error: "Valid voucher type (CASH/TRANSFER) is required" }, { status: 400 })
    }

    if (amount <= 0) {
      return NextResponse.json({ error: "Amount must be positive" }, { status: 400 })
    }

    const dayendErr = await checkDayEndRestriction(session.branch, businessDate)
    if (dayendErr) return dayendErr

    const client = await pool.connect()
    try {
      await client.query("BEGIN")

      /* ---------------- ACCOUNT LOOKUP ---------------- */
      const { rows: accounts } = await client.query(
        `SELECT sa.*, ss.savings_gl_account
         FROM savings_accounts sa
         JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id
         WHERE sa.account_number = $1 AND sa.branch_id = $2 FOR UPDATE`,
        [accountNumber, session.branch]
      )

      if (accounts.length === 0) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Account not found" }, { status: 404 })
      }

      const account = accounts[0]

      if (account.account_status?.toUpperCase() !== "ACTIVE") {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Account is not active" }, { status: 400 })
      }

      if (await hasPendingSavingsClosure(client, accountNumber, account.branch_id)) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: PENDING_CLOSURE_MESSAGE(accountNumber) }, { status: 400 })
      }

      /* ---------------- DEPOSIT CHECKS (Savings Deposit, KAN-260) ---------------- */
      // Amount limits, duplicate guard and the PAN rule. They only refuse a deposit
      // (or save the member's PAN); the posting below is unchanged.
      if (transactionType === "DEPOSIT") {
        await checkDeposit(client, {
          account,
          amount,
          voucherType,
          panInput,
          branchId: String(session.branch),
          businessDate,
          userId: session.userId,
          userName: session.fullName || null,
        })
      }

      let newBalance: number
      const currentBalance = parseFloat(account.available_balance)

      if (transactionType === "DEPOSIT") {
        newBalance = currentBalance + parseFloat(amount)
      } else if (transactionType === "WITHDRAWAL") {
        if (currentBalance < parseFloat(amount)) {
          await client.query("ROLLBACK")
          return NextResponse.json({ error: "Insufficient balance" }, { status: 400 })
        }
        newBalance = currentBalance - parseFloat(amount)
      } else {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Invalid transaction type. Use 'DEPOSIT' or 'WITHDRAWAL'" }, { status: 400 })
      }

      const savingsGlAccount = account.savings_gl_account

      /* ---------------- BATCH ID ---------------- */
      let batchId = 0
      const selectedBatchId = parseSelectedBatch(selectedBatch)
      if (selectedBatchId > 0) {
        batchId = (await validateSelectedBatch(client, selectedBatchId, session)).batch_id
      } else {
        const { rows: [batch] } = await client.query(`
          UPDATE gl_batch_sequences
          SET last_batch_id = last_batch_id + 1
          WHERE branch_id = $1
          RETURNING last_batch_id
        `, [session.branch])
        batchId = batch.last_batch_id
      }

      /* ---------------- VOUCHER NO ---------------- */
      let voucherNo = 0
      if (selectedBatchId === 0) {
        const { rows: [voucher] } = await client.query(`
          INSERT INTO voucher_sequences (branch_id, business_date, last_voucher_no)
          VALUES ($1, $2, 1)
          ON CONFLICT (branch_id, business_date)
          DO UPDATE SET last_voucher_no = voucher_sequences.last_voucher_no + 1
          RETURNING last_voucher_no
        `, [session.branch, businessDate])
        voucherNo = voucher.last_voucher_no
      } else {
        const { rows: [lvo] } = await client.query(`
          SELECT voucher_id FROM gl_batches
          WHERE branch_id = $1 AND batch_id = $2
        `, [session.branch, batchId])
        voucherNo = lvo.voucher_id
      }

      /* ---------------- GL BATCH ---------------- */
      if (selectedBatchId === 0) {
        await client.query(`
          INSERT INTO gl_batches (
            business_date, branch_id, batch_id, voucher_id,
            voucher_type, maker_id, status
          ) VALUES ($1,$2,$3,$4,$5,$6,'PENDING')
        `, [businessDate, session.branch, batchId, voucherNo, voucherType, session.userId])
      }

      /* ---------------- GL LINES ---------------- */
      if (transactionType === "DEPOSIT") {
        // DR Cash (Asset increases)
        if (voucherType === "CASH") {
          await client.query(`
            INSERT INTO gl_batch_lines (
              branch_id, batch_id, business_date,
              accountcode, ref_account_id,
              debit_amount, credit_amount,
              voucher_id, narration, created_by
            ) VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9)
          `, [
            session.branch, batchId, businessDate,
            23100000, '0',
            amount,
            voucherNo,
            narration || "Savings Deposit",
            session.userId
          ])
        }

        // CR Savings GL (Liability increases)
        await client.query(`
          INSERT INTO gl_batch_lines (
            branch_id, batch_id, business_date,
            accountcode, ref_account_id,
            debit_amount, credit_amount,
            voucher_id, narration, created_by
          ) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9)
        `, [
          session.branch, batchId, businessDate,
          savingsGlAccount, accountNumber,
          amount,
          voucherNo,
          narration || "Savings Deposit",
          session.userId
        ])
      } else {
        // WITHDRAWAL
        // DR Savings GL (Liability decreases)
        await client.query(`
          INSERT INTO gl_batch_lines (
            branch_id, batch_id, business_date,
            accountcode, ref_account_id,
            debit_amount, credit_amount,
            voucher_id, narration, created_by
          ) VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9)
        `, [
          session.branch, batchId, businessDate,
          savingsGlAccount, accountNumber,
          amount,
          voucherNo,
          narration || "Savings Withdrawal",
          session.userId
        ])

        // CR Cash (Asset decreases)
        if (voucherType === "CASH") {
          await client.query(`
            INSERT INTO gl_batch_lines (
              branch_id, batch_id, business_date,
              accountcode, ref_account_id,
              debit_amount, credit_amount,
              voucher_id, narration, created_by
            ) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9)
          `, [
            session.branch, batchId, businessDate,
            23100000, '0',
            amount,
            voucherNo,
            narration || "Savings Withdrawal",
            session.userId
          ])
        }
      }

      /* ---------------- SAVINGS TXN ---------------- */
      const debitAmount = transactionType === "WITHDRAWAL" ? amount : 0
      const creditAmount = transactionType === "DEPOSIT" ? amount : 0

      await client.query(`
        INSERT INTO savings_transactions (
          branch_id, account_number,
          transaction_date, value_date,
          transaction_type, voucher_type,
          debit_amount, credit_amount, running_balance,
          narration, voucher_no, gl_batch_id,
          status, created_by
        ) VALUES (
          $1,$2,
          $3,$3,
          $4,$5,
          $6,$7,$8,
          $9,$10,$11,
          'PENDING',$12
        )
      `, [
        session.branch, accountNumber,
        businessDate,
        transactionType, voucherType,
        debitAmount, creditAmount, newBalance,
        narration || (transactionType === "DEPOSIT" ? "Savings Deposit" : "Savings Withdrawal"),
        voucherNo, batchId,
        session.userId
      ])

      // Update the account balance
      // await client.query(
      //   `UPDATE savings_accounts 
      //    SET available_balance = $1, clear_balance = $1, updated_at = NOW()
      //    WHERE account_number = $2`,
      //   [newBalance, accountNumber]
      // )

      await client.query("COMMIT")

      return NextResponse.json({
        success: true,
        voucher_no: voucherNo,
        batch_id: batchId,
        newBalance,
        status: "PENDING_APPROVAL",
        message: `${transactionType === "DEPOSIT" ? "Deposit" : "Withdrawal"} of ${formatCurrency(amount)} successful. ${voucherType === "CASH" ? "" : `Batch: ${batchId}, `}Voucher: ${voucherNo}. New balance: ${formatCurrency(newBalance)}`,
      })
    } catch (err) {
      await client.query("ROLLBACK")
      throw err
    } finally {
      client.release()
    }
  } catch (error: any) {
    if (error instanceof BatchValidationError) return NextResponse.json({ error: error.message }, { status: error.status })
    if (error instanceof DepositCheckError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    // Unique KYC number (PAN): not logged, as the database message names the value
    if (error?.code === "23505") {
      return NextResponse.json(
        { error: "This PAN is already registered to another customer.", code: "PAN_IN_USE" },
        { status: 409 }
      )
    }
    if (error?.code === "42703" && /max_cash_deposit_per_txn/.test(String(error?.message))) {
      console.error("savings_schemes.max_cash_deposit_per_txn missing — run scripts/114_savings_cash_deposit_limit.sql")
      return NextResponse.json(
        { error: "The cash deposit limit is not set up in the database yet, so the deposit was not saved. Please contact the administrator.", code: "SCHEMA_MISSING" },
        { status: 503 }
      )
    }
    console.error("Failed to process transaction:", error)
    return NextResponse.json({ error: error.message || "Failed to process transaction" }, { status: 500 })
  }
}

/**
 * Savings Deposit checks, inside the posting transaction after the account row is locked
 * (so two requests for one account run one after the other). Throws DepositCheckError to
 * refuse the deposit. When a CASH deposit needs PAN and none is on file, the PAN sent is
 * checked and saved to the member's KYC, with an Edit Member history row (same transaction).
 */
async function checkDeposit(
  client: PoolClient,
  opts: {
    account: { scheme_id: unknown; membership_no: unknown; account_number: unknown }
    amount: unknown
    voucherType: "CASH" | "TRANSFER"
    panInput: string
    branchId: string
    businessDate: string
    userId: string | number
    userName: string | null
  }
) {
  const { account, voucherType, branchId, businessDate } = opts
  const membershipNo = String(account.membership_no ?? "").trim()

  // 1. Amount: blank / zero / negative, scheme minimum & maximum, cash limit per transaction
  const { rows: [scheme] } = await client.query(
    `SELECT minimum_deposit, maximum_deposit, max_cash_deposit_per_txn
       FROM savings_schemes WHERE scheme_id = $1 AND branch_id = $2`,
    [account.scheme_id, branchId]
  )
  const check = checkDepositAmount(opts.amount, voucherType, depositLimitsOf(scheme ?? {}))
  if (!check.ok) throw new DepositCheckError(check.error, 400, "AMOUNT_INVALID")

  // 2. Duplicate: the same deposit by the same user moments ago (double click / resent request)
  const { rows: dup } = await client.query(
    `SELECT voucher_no FROM savings_transactions
      WHERE branch_id = $1 AND account_number::text = $2 AND transaction_date = $3::date
        AND transaction_type = 'DEPOSIT' AND voucher_type = $4
        AND credit_amount = $5::numeric AND created_by::text = $6
        AND UPPER(TRIM(COALESCE(status, ''))) <> 'REJECTED'
        AND created_at > NOW() - make_interval(secs => $7)
      LIMIT 1`,
    [branchId, String(account.account_number), businessDate, voucherType, toSql(check.amount),
      String(opts.userId), DUPLICATE_DEPOSIT_WINDOW_SECONDS]
  )
  if (dup.length > 0) {
    throw new DepositCheckError(
      `This deposit was already saved a moment ago (Voucher ${dup[0].voucher_no}). Check Recent Transactions before depositing again.`,
      409,
      "DUPLICATE_DEPOSIT"
    )
  }

  // 3. PAN: cash deposits on the business date (savings + FD/RD, this branch) above ₹10 lakh
  if (voucherType !== "CASH") return
  // One member at a time, so two cash deposits into different accounts can't both slip under the limit
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`savings-deposit-pan:${branchId}:${membershipNo}`])
  const cashToday = await memberCashDepositsOn(client, { branchId, membershipNo, businessDate })
  if (!isPanRequiredForDeposit(voucherType, cashToday, check.amount)) return

  const { rows: [member] } = await client.query(
    `SELECT m.customer_code, c.full_name
       FROM memberships m JOIN customers c ON c.customer_code = m.customer_code
      WHERE m.membership_no::text = $1 AND m.branch_id = $2
      LIMIT 1`,
    [membershipNo, branchId]
  )
  if (!member) throw new DepositCheckError("Member details not found for this account.", 404, "MEMBER_NOT_FOUND")
  const customerCode = String(member.customer_code).trim()

  if (await memberPanOnFile(client, customerCode)) return // PAN already on file: go ahead

  const panError = depositPanError(opts.panInput, member.full_name)
  if (panError) {
    throw new DepositCheckError(panError, 400, opts.panInput ? "PAN_INVALID" : "PAN_REQUIRED")
  }
  const { rows: taken } = await client.query(
    `SELECT 1 FROM customer_kycdetails
      WHERE UPPER(TRIM(pan_no)) = $1 AND customer_code <> $2 LIMIT 1`,
    [opts.panInput, customerCode]
  )
  if (taken.length > 0) {
    throw new DepositCheckError("This PAN is already registered to another customer.", 409, "PAN_IN_USE")
  }

  // Save to the member's KYC (as Edit Member → KYC does) and record it in the edit history
  const historyIds = { customerCode, membershipNo, branchId }
  const before = await readSectionSnapshot(client, "kyc", historyIds)
  const { rowCount } = await client.query(
    // One row only (active first): pan_no is unique, so a second KYC row can't hold it too
    `UPDATE customer_kycdetails SET pan_no = $2, updated_at = NOW()
      WHERE id = (SELECT id FROM customer_kycdetails WHERE customer_code = $1
                   ORDER BY is_active DESC NULLS LAST, updated_at DESC NULLS LAST LIMIT 1)`,
    [customerCode, opts.panInput]
  )
  if (!rowCount) {
    await client.query(`INSERT INTO customer_kycdetails (customer_code, pan_no) VALUES ($1, $2)`, [customerCode, opts.panInput])
  }
  const after = await readSectionSnapshot(client, "kyc", historyIds)
  await recordSectionChanges(client, {
    section: "kyc",
    before,
    after,
    branchId,
    membershipNo,
    customerCode,
    userId: opts.userId != null ? String(opts.userId) : null,
    userName: opts.userName,
  })
}
