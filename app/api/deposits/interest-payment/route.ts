import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import pool from "@/lib/connection/db"
import { parseSelectedBatch, BatchValidationError } from "@/lib/validate-batch"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { formatCurrency } from "@/lib/number-format"
import { add, parseAmountInput, sum, toPaise, toRupees, toSql, type Paise } from "@/lib/money"
import { insertGlLine, lockOpenTransferBatch, openGlVoucher } from "@/lib/gl-voucher"
import { payoutFrequencyOptions } from "@/lib/fd-interest-chart"
import { isPayable, payableOf, selectPeriodsForPayment } from "@/lib/fd-interest-schedule"
import { readSchedule, reservePeriods } from "@/lib/fd-interest-schedule-db"

// Cash-in-hand GL used by this route for cash payouts (see CLAUDE.md §12: should come from config)
const CASH_GL_ACCOUNT = 23100000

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

    // Get deposit account info with member/scheme details
    const { rows: accountRows } = await pool.query(
      `SELECT
        da.id, da.accountnumber, da.deposittype, da.membership_no,
        da.accountopendate, da.rateofinterest, da.clearbalance, da.unclearbalance,
        da.accountstatus, da.schemeid,
        da.interestpaidamount, da.interestdueforpayment,
        ds.scheme_name, ds.deposit_gl_account, ds.interest_expense_gl_account,
        ds.interest_payable_gl_account, ds.period_unit,
        c.full_name AS member_name,
        m.customer_code,
        td.depositamount, td.periodmonths, td.perioddays, td.interest_payout_frequency,
        td.maturitydate AS td_maturity_date, td.maturityamount AS td_maturity_amount,
        rd.installment_amount, rd.installment_frequency,
        rd.numberofinstallments, rd.numberofinstalmentspaid,
        rd.maturitydate AS rd_maturity_date, rd.maturityamount AS rd_maturity_amount,
        rd.nextinstalmentdate, rd.penalrate,
        pd.minimum_daily_amount, pd.collection_frequency
      FROM deposit_account da
      LEFT JOIN memberships m ON m.membership_no = da.membership_no AND m.branch_id = da.branch_id
      LEFT JOIN customers c ON c.customer_code = m.customer_code
      LEFT JOIN deposit_schemes ds ON ds.scheme_id = da.schemeid AND ds.branch_id = da.branch_id
      LEFT JOIN term_deposit_details td ON td.accountnumber = da.accountnumber
      LEFT JOIN recurring_deposit_details rd ON rd.accountnumber = da.accountnumber
      LEFT JOIN pigmy_deposit_details pd ON pd.accountnumber = da.accountnumber
      WHERE da.accountnumber = $1 AND da.branch_id = $2`,
      [accountNumber, branchId]
    )

    if (accountRows.length === 0) {
      return NextResponse.json({ error: "Deposit account not found" }, { status: 404 })
    }

    const account = accountRows[0]

    // Get interest payment history from deposit_transactions
    const { rows: transactions } = await pool.query(
      `SELECT
        dt.id,
        dt.accountnumber,
        dt.transaction_date,
        dt.transaction_type,
        dt.voucher_type,
        dt.debit_amount,
        dt.credit_amount,
        dt.running_balance,
        dt.narration,
        dt.voucher_no,
        dt.gl_batch_id,
        dt.created_at,
        gb.status AS batch_status
      FROM deposit_transactions dt
      LEFT JOIN gl_batches gb ON gb.branch_id = dt.branch_id AND gb.batch_id = dt.gl_batch_id
      WHERE dt.accountnumber = $1 AND dt.branch_id = $2 AND dt.transaction_type = 'INTEREST_PAYOUT'
      ORDER BY dt.transaction_date DESC, dt.created_at DESC
      LIMIT $3 OFFSET $4`,
      [account.accountnumber, branchId, limit, offset]
    )

    const { rows: countResult } = await pool.query(
      `SELECT COUNT(*) as total FROM deposit_transactions
       WHERE accountnumber = $1 AND branch_id = $2 AND transaction_type = 'INTEREST_PAYOUT'`,
      [account.accountnumber, branchId]
    )

    // Stored Interest Calculation Chart (term deposits)
    const businessDate: string = session.businessDate
    const schedule = await readSchedule(pool, branchId, account.accountnumber)
    const isTerm = account.deposittype === "TERM"

    return NextResponse.json({
      account: {
        accountNumber: String(account.accountnumber),
        depositType: account.deposittype,
        membershipNo: String(account.membership_no),
        memberName: account.member_name || "N/A",
        openDate: account.accountopendate,
        interestRate: Number(account.rateofinterest),
        balance: Number(account.clearbalance),
        unclearBalance: Number(account.unclearbalance),
        accountStatus: account.accountstatus,
        schemeId: account.schemeid,
        schemeName: account.scheme_name || "N/A",
        interestPayableGlAccount: account.interest_payable_gl_account,
        interestDue: Number(account.interestdueforpayment) || 0,
        interestPaid: Number(account.interestpaidamount) || 0,
        // Type-specific
        depositAmount: account.depositamount,
        periodMonths: account.periodmonths,
        periodDays: account.perioddays,
        maturityDate: account.td_maturity_date || account.rd_maturity_date || null,
        maturityAmount: account.td_maturity_amount
          ? Number(account.td_maturity_amount)
          : account.rd_maturity_amount
            ? Number(account.rd_maturity_amount)
            : null,
        installmentAmount: account.installment_amount ? Number(account.installment_amount) : null,
        installmentFrequency: account.installment_frequency,
        dailyAmount: account.minimum_daily_amount ? Number(account.minimum_daily_amount) : null,
        collectionFrequency: account.collection_frequency,
        payoutFrequency: account.interest_payout_frequency || null,
      },
      interestChart: isTerm
        ? {
            exists: schedule.length > 0,
            businessDate,
            // For generating a chart for an older deposit
            payoutOptions: payoutFrequencyOptions(account.period_unit, Number(account.periodmonths) || 0),
            rows: schedule.map((r) => ({
              periodNo: Number(r.period_no),
              startDate: r.interest_start_date,
              endDate: r.interest_end_date,
              dueDate: r.interest_due_date,
              principal: Number(r.principal_amount),
              rate: Number(r.interest_rate),
              interest: Number(r.interest_amount),
              cumulativeInterest: Number(r.cumulative_interest),
              paidAmount: Number(r.paid_amount),
              payable: toRupees(payableOf(r)),
              status: r.payment_status,
              paidDate: r.paid_date,
              cancelledDate: r.cancelled_date,
              voucherNo: r.payment_voucher_no === null ? null : Number(r.payment_voucher_no),
              batchId: r.payment_batch_id === null ? null : Number(r.payment_batch_id),
              isPayable: isPayable(r, businessDate),
            })),
          }
        : null,
      transactions,
      total: parseInt(countResult[0]?.total || "0"),
    })
  } catch (error) {
    console.error("Failed to fetch interest payment details:", error)
    return NextResponse.json({ error: "Failed to fetch interest payment details" }, { status: 500 })
  }
}

const accountNo = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d{1,16}$/.test(v), "Invalid account number")

const PaymentBody = z.object({
  accountNumber: accountNo,
  // Interest periods (from the stored chart) this payment covers
  periodNos: z.array(z.number().int().positive()).min(1, "Select at least one interest period to pay.").max(600),
  narration: z.string().max(500).optional().nullable(),
  voucherType: z.enum(["CASH", "TRANSFER"], { errorMap: () => ({ message: "Valid voucher type (CASH/TRANSFER) is required" }) }),
  selectedBatch: z.union([z.number(), z.string()]).optional().nullable(),
  creditAccounts: z.array(z.object({ accountNumber: accountNo, amount: z.union([z.string(), z.number()]) })).optional().nullable(),
})

class PaymentError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

/**
 * Pays whole interest periods of a term deposit's stored chart, once due (due date on or
 * before the business date), for the chart amount. DR the scheme's Interest Expense GL;
 * CR the member's savings account(s) (Transfer) or Cash. The voucher is PENDING; the
 * periods are reserved for it and become PAID when it is verified (released if rejected).
 */
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const parsed = PaymentBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request" }, { status: 400 })
  }
  const { accountNumber, periodNos, narration, voucherType, selectedBatch } = parsed.data

  const branchId = session.branch
  const businessDate = session.businessDate

  // Transfer: savings credits, each account once, each a valid positive amount
  const credits: { accountNumber: string; amount: Paise }[] = []
  if (voucherType === "TRANSFER") {
    for (const c of parsed.data.creditAccounts ?? []) {
      const amt = parseAmountInput(c.amount)
      if (amt === null || amt <= 0) {
        return NextResponse.json({ error: `Credit amount for savings account ${c.accountNumber} must be positive, with at most 2 decimal places` }, { status: 400 })
      }
      if (credits.some((x) => x.accountNumber === c.accountNumber)) {
        return NextResponse.json({ error: `Savings account ${c.accountNumber} is listed more than once` }, { status: 400 })
      }
      credits.push({ accountNumber: c.accountNumber, amount: amt })
    }
    if (credits.length === 0) {
      return NextResponse.json({ error: "Select at least one savings account to receive the interest." }, { status: 400 })
    }
  }

  const selectedBatchId = parseSelectedBatch(selectedBatch)
  if (selectedBatchId > 0 && voucherType !== "TRANSFER") {
    return NextResponse.json({ error: "An existing GL batch can only be used for a transfer" }, { status: 400 })
  }

  const dayendErr = await checkDayEndRestriction(branchId, businessDate)
  if (dayendErr) return dayendErr

  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    // Get account info with lock
    const { rows: accounts } = await client.query(
      `SELECT da.accountnumber, da.deposittype, da.accountstatus, da.membership_no, da.clearbalance,
              ds.interest_expense_gl_account
       FROM deposit_account da
       JOIN deposit_schemes ds ON ds.scheme_id = da.schemeid AND ds.branch_id = da.branch_id
       WHERE da.accountnumber = $1 AND da.branch_id = $2
       FOR UPDATE OF da`,
      [accountNumber, branchId]
    )
    const account = accounts[0]
    if (!account) throw new PaymentError("Deposit account not found", 404)
    if (account.accountstatus !== 1) {
      throw new PaymentError("Account is not active. Interest can only be paid on active accounts.", 400)
    }
    if (account.deposittype !== "TERM") throw new PaymentError("Interest payment by period is only for term deposits.", 400)
    if (!account.interest_expense_gl_account) {
      throw new PaymentError("The scheme has no Interest Expense GL account configured.", 400)
    }

    // The stored chart; the periods paid and the amount come only from it
    const schedule = await readSchedule(client, branchId, accountNumber, { lock: true })
    if (schedule.length === 0) {
      throw new PaymentError("This deposit has no interest calculation chart. Generate it first.", 409)
    }
    const selection = selectPeriodsForPayment(schedule, periodNos, businessDate)
    if ("error" in selection) throw new PaymentError(selection.error, 400)
    const amt = selection.amount
    const periodsLabel = selection.rows.map((r) => r.period_no).join(", ")

    // Debits must equal credits
    if (voucherType === "TRANSFER" && sum(credits.map((c) => c.amount)) !== amt) {
      throw new PaymentError(
        `Total credit (${formatCurrency(toRupees(sum(credits.map((c) => c.amount))))}) must equal the interest for the selected periods (${formatCurrency(toRupees(amt))}).`,
        400
      )
    }

    // Voucher: an open transfer batch of this user, or a new one
    let batchId: number
    let voucherNo: number
    if (selectedBatchId > 0) {
      const locked = await lockOpenTransferBatch(client, { branchId, batchId: selectedBatchId, businessDate, userId: session.userId })
      if (locked.error || locked.voucherNo === undefined) throw new PaymentError(locked.error || "Invalid GL batch", 400)
      batchId = selectedBatchId
      voucherNo = locked.voucherNo
    } else {
      ;({ batchId, voucherNo } = await openGlVoucher(client, { branchId, businessDate, voucherType, userId: session.userId }))
    }

    const txnNarration = narration?.trim() || `Interest Payment - A/c ${accountNumber} - Period ${periodsLabel}`

    // DR Interest Expense GL (interest paid straight from expense: it is not provisioned)
    await insertGlLine(client, {
      branchId, batchId, businessDate, voucherNo,
      accountCode: account.interest_expense_gl_account,
      refAccountId: String(accountNumber),
      debit: toRupees(amt),
      narration: txnNarration,
      userId: session.userId,
    })

    if (voucherType === "TRANSFER") {
      for (const credit of credits) {
        // The member's own savings account in this branch
        const { rows: savingsRows } = await client.query(
          `SELECT sa.available_balance, ss.savings_gl_account
           FROM savings_accounts sa
           JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id AND ss.branch_id = sa.branch_id
           WHERE sa.account_number = $1 AND sa.branch_id = $2 AND sa.membership_no::text = $3::text
           FOR UPDATE OF sa`,
          [credit.accountNumber, branchId, String(account.membership_no)]
        )
        if (savingsRows.length === 0) {
          throw new PaymentError(`Savings account ${credit.accountNumber} not found for this member`, 404)
        }
        const savingsAccount = savingsRows[0]
        const newSavingsBalance = add(toPaise(savingsAccount.available_balance), credit.amount)
        const creditNarration = `Interest Payment credit from Deposit A/c ${accountNumber}`

        // CR Savings GL (liability increases)
        await insertGlLine(client, {
          branchId, batchId, businessDate, voucherNo,
          accountCode: savingsAccount.savings_gl_account,
          refAccountId: credit.accountNumber,
          credit: toRupees(credit.amount),
          narration: creditNarration,
          userId: session.userId,
        })

        // Record savings transaction
        await client.query(
          `INSERT INTO savings_transactions (
             branch_id, account_number,
             transaction_date, value_date,
             transaction_type, voucher_type,
             debit_amount, credit_amount, running_balance,
             narration, voucher_no, gl_batch_id,
             status, created_by
           ) VALUES ($1,$2,$3,$3,'DEPOSIT','TRANSFER',0,$4,$5,$6,$7,$8,'PENDING',$9)`,
          [
            branchId, credit.accountNumber, businessDate,
            toSql(credit.amount), toSql(newSavingsBalance),
            creditNarration, voucherNo, batchId, session.userId,
          ]
        )

        // Update savings account balance
        await client.query(
          `UPDATE savings_accounts
           SET available_balance = $1, clear_balance = $1, updated_at = NOW()
           WHERE account_number = $2 AND branch_id = $3`,
          [toSql(newSavingsBalance), credit.accountNumber, branchId]
        )
      }
    } else {
      // CR Cash (interest paid out in cash)
      await insertGlLine(client, {
        branchId, batchId, businessDate, voucherNo,
        accountCode: CASH_GL_ACCOUNT,
        refAccountId: "0",
        credit: toRupees(amt),
        narration: txnNarration,
        userId: session.userId,
      })
    }

    // Reserve the periods for this voucher (PAID when it is verified)
    const reserved = await reservePeriods(client, { branchId, accountNumber, periodNos: selection.rows.map((r) => Number(r.period_no)), batchId, voucherNo })
    if (!reserved) throw new PaymentError("These interest periods were just paid by another voucher. Reload the account.", 409)

    // Interest paid on the account (chart payments do not use the legacy "interest due")
    await client.query(
      `UPDATE deposit_account
       SET interestpaidamount = COALESCE(interestpaidamount, 0) + $1
       WHERE accountnumber = $2 AND branch_id = $3`,
      [toSql(amt), accountNumber, branchId]
    )

    // Record interest payment in module transaction table
    await client.query(
      `INSERT INTO deposit_transactions (
         branch_id, accountnumber,
         transaction_date, value_date,
         transaction_type, voucher_type,
         debit_amount, credit_amount, running_balance,
         narration, voucher_no, gl_batch_id,
         status, created_by
       ) VALUES ($1,$2,$3,$3,'INTEREST_PAYOUT',$4,$5,0,$6,$7,$8,$9,'PENDING',$10)`,
      [
        branchId, accountNumber, businessDate, voucherType,
        toSql(amt), toSql(toPaise(account.clearbalance)),
        txnNarration, voucherNo, batchId, session.userId,
      ]
    )

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      voucher_no: voucherNo,
      batch_id: batchId,
      amount: toRupees(amt),
      periods: selection.rows.map((r) => Number(r.period_no)),
      message: `Interest of ${formatCurrency(toRupees(amt))} for period ${periodsLabel} posted. ${voucherType === "CASH" ? "" : `Batch: ${batchId}, `}Voucher: ${voucherNo}. The periods are marked Paid when the voucher is verified.`,
    })
  } catch (err) {
    await client.query("ROLLBACK")
    if (err instanceof PaymentError) return NextResponse.json({ error: err.message }, { status: err.status })
    if (err instanceof BatchValidationError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error("Failed to process interest payment:", err)
    return NextResponse.json({ error: "Interest payment failed" }, { status: 500 })
  } finally {
    client.release()
  }
}
