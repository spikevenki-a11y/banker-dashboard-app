import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { hasPendingSavingsClosure, PENDING_CLOSURE_MESSAGE } from "@/lib/savings-closure"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { lockOpenTransferBatch } from "@/lib/gl-voucher"
import { lockAppraiserAccount, postAppraiserChargeCredits, splitAppraiserCharge, type AppraiserAccount } from "@/lib/appraiser-account"
import { buildRepaymentSchedule, isRepaymentMethod } from "@/lib/loan-repayment-schedule"
import { APPRAISER_CHARGE_GOLD_ONLY_MESSAGE, GOLD_SECURITY_TYPE_ID } from "@/lib/appraiser-charge-eligibility"

// CASH          — DR Loan, CR Cash; balanced voucher.
// TRANSFER      — DR Loan only, posted into a selected open batch (or a new one). The batch
//                 stays open until the contra entry is posted, same as other transfer vouchers.
// DEFAULT_TRANSFER — DR Loan, CR member's savings account; balanced voucher. The savings
//                 balance is updated when the voucher is verified, like other savings credits.
const DISBURSEMENT_MODES = ['CASH', 'TRANSFER', 'DEFAULT_TRANSFER']
const CASH_GL_ACCOUNT = '23100000'

// GET: Appraiser recorded on the loan's gold security (?loan_application_id=)
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const loanApplicationId = Number(request.nextUrl.searchParams.get("loan_application_id"))
  if (!loanApplicationId) return NextResponse.json({ error: "loan_application_id is required" }, { status: 400 })

  try {
    // Appraiser charge applies only to Gold security loans
    const { rows: goldRows } = await pool.query(
      `SELECT EXISTS (
         SELECT 1 FROM loan_securities
          WHERE loan_application_id = $1 AND branch_id = $2 AND security_type_id = $3
       ) AS is_gold_security`,
      [loanApplicationId, session.branch, GOLD_SECURITY_TYPE_ID]
    )
    const isGoldSecurity = goldRows[0]?.is_gold_security === true

    const { rows } = await pool.query(
      `SELECT am.appraiser_id
       FROM loan_securities ls
       JOIN security_gold_details g ON g.security_id = ls.id
       JOIN appraiser_master am ON am.branch_id = ls.branch_id
                               AND am.appraiser_name = g.appraiser_name
                               AND COALESCE(am.license_no, '') = COALESCE(g.appraiser_license_no, '')
       WHERE ls.loan_application_id = $1 AND ls.branch_id = $2
       ORDER BY ls.is_primary_security DESC, ls.id
       LIMIT 1`,
      [loanApplicationId, session.branch]
    )

    return NextResponse.json({
      success: true,
      appraiser_id: isGoldSecurity ? rows[0]?.appraiser_id ?? null : null,
      is_gold_security: isGoldSecurity,
    })
  } catch (error: any) {
    return NextResponse.json({ error: "Failed to fetch loan appraiser: " + error.message }, { status: 500 })
  }
}

// POST: Disburse a sanctioned loan
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const client = await pool.connect()

  try {
    const branchId = session.branch
    const businessDate = session.businessDate
    const body = await request.json()

    const {
      loan_application_id,
      disbursement_amount,
      disbursement_mode, // 'CASH', 'TRANSFER' or 'DEFAULT_TRANSFER'
      narration,
      appraiser_charge,
      savings_account_no, // required for DEFAULT_TRANSFER
      selectedBatch,      // TRANSFER only: open GL batch to post into (0/empty = new batch)
    } = body

    if (!loan_application_id || !disbursement_amount || !disbursement_mode) {
      return NextResponse.json(
        { error: "Application ID, amount, and disbursement mode are required" },
        { status: 400 }
      )
    }

    if (!DISBURSEMENT_MODES.includes(disbursement_mode)) {
      return NextResponse.json({ error: "Invalid disbursement mode" }, { status: 400 })
    }

    const disbursementAmt = Number(disbursement_amount)
    if (!Number.isFinite(disbursementAmt) || disbursementAmt <= 0) {
      return NextResponse.json({ error: "Disbursement amount must be greater than zero" }, { status: 400 })
    }

    const isDefaultTransfer = disbursement_mode === 'DEFAULT_TRANSFER'
    const isTransfer = disbursement_mode === 'TRANSFER'
    const existingBatchId = isTransfer && Number(selectedBatch) > 0 ? Number(selectedBatch) : 0
    if (isTransfer && selectedBatch && !(Number.isInteger(Number(selectedBatch)) && Number(selectedBatch) >= 0)) {
      return NextResponse.json({ error: "Invalid GL batch" }, { status: 400 })
    }
    if (isDefaultTransfer && !savings_account_no) {
      return NextResponse.json(
        { error: "Savings account is required for Default Transfer" },
        { status: 400 }
      )
    }

    const dayendErr = await checkDayEndRestriction(branchId, businessDate)
    if (dayendErr) return dayendErr

    await client.query("BEGIN")

    // Get application and sanction details
    const { rows: apps } = await client.query(
      `SELECT la.*, 
              ls.sanctioned_amount, ls.interest_rate, ls.loan_tenure_months, ls.payment_amount,
              ls.repayment_method, ls.repayment_type AS sanction_repayment_frequency,
              ls.moratorium_period AS sanction_moratorium_period,
              ls.moratorium_interest_payable AS sanction_moratorium_interest_payable,
              lscheme.loan_gl_account, lscheme.interest_receivable_gl_account,
              COALESCE(lscheme.appraiser_charge_allowed, false) AS scheme_appraiser_charge_allowed,
              EXISTS (
                SELECT 1 FROM loan_securities sec
                 WHERE sec.loan_application_id = la.loan_application_id
                   AND sec.branch_id = la.branch_id
                   AND sec.security_type_id = $3
              ) AS is_gold_security,
              m.membership_no as mem_no
       FROM loan_applications la
       JOIN loan_sanction_details ls ON la.loan_application_id = ls.loan_application_id AND ls.branch_id = la.branch_id
       JOIN loan_schemes lscheme ON la.scheme_id = lscheme.scheme_id AND lscheme.branch_id = la.branch_id
       JOIN memberships m ON la.membership_no = CAST(m.membership_no AS VARCHAR)
       WHERE la.loan_application_id = $1 AND la.branch_id = $2
       FOR UPDATE OF la`,
      [loan_application_id, branchId, GOLD_SECURITY_TYPE_ID]
    )

    if (apps.length === 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Application not found" }, { status: 404 })
    }

    const app = apps[0]

    if (app.application_status !== 'SANCTIONED') {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Loan must be sanctioned before disbursement" }, { status: 400 })
    }

    if (disbursementAmt > parseFloat(app.sanctioned_amount)) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Disbursement amount cannot exceed sanctioned amount" }, { status: 400 })
    }

    // Appraiser charge (rounded to paise) is only allowed when the loan scheme permits it
    // and the loan is secured by Gold; any other loan posts no appraiser charge
    const chargeAmt = appraiser_charge ? splitAppraiserCharge(Number(appraiser_charge.charge_amount) || 0).total : 0
    if (appraiser_charge && !(Number.isFinite(Number(appraiser_charge.charge_amount)) && Number(appraiser_charge.charge_amount) >= 0)) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Invalid appraiser charge amount" }, { status: 400 })
    }
    if (chargeAmt > 0 && !app.scheme_appraiser_charge_allowed) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Appraiser charge is not allowed for this loan scheme" }, { status: 400 })
    }
    if (chargeAmt > 0 && app.is_gold_security !== true) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: APPRAISER_CHARGE_GOLD_ONLY_MESSAGE }, { status: 400 })
    }

    // Default Transfer: lock and validate the member's destination savings account
    let savingsAccount: any = null
    if (isDefaultTransfer) {
      const { rows: savingsRows } = await client.query(
        `SELECT sa.*, ss.savings_gl_account
         FROM savings_accounts sa
         JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id AND ss.branch_id = sa.branch_id
         WHERE sa.account_number = $1 AND sa.branch_id = $2
           AND CAST(sa.membership_no AS VARCHAR) = $3
         FOR UPDATE`,
        [savings_account_no, branchId, String(app.membership_no)]
      )

      if (savingsRows.length === 0) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: `Savings account ${savings_account_no} not found for this member` }, { status: 404 })
      }

      savingsAccount = savingsRows[0]

      if (String(savingsAccount.account_status).toUpperCase() !== 'ACTIVE') {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: `Savings account ${savings_account_no} is not active` }, { status: 400 })
      }

      if (await hasPendingSavingsClosure(client, savings_account_no, branchId)) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: PENDING_CLOSURE_MESSAGE(savings_account_no) }, { status: 400 })
      }

      if (!savingsAccount.savings_gl_account) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Savings GL account is not configured for the savings scheme" }, { status: 400 })
      }
    }

    // Appraiser charge adjusted with loan reduces the amount credited to savings
    const adjustedChargeAmt = chargeAmt > 0 && appraiser_charge.payment_mode !== 'CASH' ? chargeAmt : 0
    const savingsCreditAmt = disbursementAmt - adjustedChargeAmt

    if ((isDefaultTransfer || isTransfer) && savingsCreditAmt <= 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Appraiser charge cannot be equal to or exceed the disbursement amount" }, { status: 400 })
    }

    // Transfer into an existing batch: it must be an open transfer batch of this branch,
    // business date and maker
    let existingVoucherNo: number | null = null
    if (existingBatchId) {
      const locked = await lockOpenTransferBatch(client, { branchId, batchId: existingBatchId, businessDate, userId: session.userId })
      if (locked.error) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: locked.error }, { status: 400 })
      }
      existingVoucherNo = locked.voucherNo!
    }

    // Appraiser charge: resolve and lock the appraiser's designated account before posting anything
    const hasAppraiserCharge = chargeAmt > 0
    let appraiserAccount: AppraiserAccount | null = null
    if (hasAppraiserCharge) {
      if (!appraiser_charge.appraiser_id) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Select the appraiser to receive the appraiser charge" }, { status: 400 })
      }
      const resolved = await lockAppraiserAccount(client, branchId, Number(appraiser_charge.appraiser_id))
      if (resolved.error) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: resolved.error }, { status: 400 })
      }
      appraiserAccount = resolved.account!
    }

    // Generate loan account number
    // const loanAccountNo = `LN${branchId}${String(app.loan_application_id).padStart(8, '0')}`
    const loanAccountNo = app.loan_application_id

    const voucherType = disbursement_mode === 'CASH' ? 'CASH' : 'TRANSFER'
    const disbNarration = narration || "Loan Disbursement"

    // GL batch + voucher: reuse the selected open batch (Transfer), otherwise open a new one
    let batchId: number
    let voucherNo: number
    if (existingBatchId && existingVoucherNo !== null) {
      batchId = existingBatchId
      voucherNo = existingVoucherNo
    } else {
      const { rows: [batch] } = await client.query(`
        UPDATE gl_batch_sequences
        SET last_batch_id = last_batch_id + 1
        WHERE branch_id = $1
        RETURNING last_batch_id
      `, [branchId])
      batchId = batch.last_batch_id

      const { rows: [voucher] } = await client.query(`
        INSERT INTO voucher_sequences (branch_id, business_date, last_voucher_no)
        VALUES ($1, $2, 1)
        ON CONFLICT (branch_id, business_date)
        DO UPDATE SET last_voucher_no = voucher_sequences.last_voucher_no + 1
        RETURNING last_voucher_no
      `, [branchId, businessDate])
      voucherNo = voucher.last_voucher_no

      await client.query(`
        INSERT INTO gl_batches (
          business_date, branch_id, batch_id, voucher_id,
          voucher_type, maker_id, status
        ) VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
      `, [businessDate, branchId, batchId, voucherNo, voucherType, session.userId])
    }

    // DR Loan GL (asset increases) — all modes
    await client.query(`
      INSERT INTO gl_batch_lines (
        branch_id, batch_id, business_date,
        accountcode, ref_account_id,
        debit_amount, credit_amount,
        voucher_id, narration, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, $9)
    `, [
      branchId, batchId, businessDate,
      app.loan_gl_account, loanAccountNo,
      disbursementAmt,
      voucherNo,
      disbNarration,
      session.userId
    ])

    if (isDefaultTransfer) {
      // CR Savings GL (liability increases) - credit member's savings account
      const savingsNarration = `Loan disbursement - Ref ${app.reference_no}`
      const newSavingsBalance = parseFloat(savingsAccount.available_balance) + savingsCreditAmt

      await client.query(`
        INSERT INTO gl_batch_lines (
          branch_id, batch_id, business_date,
          accountcode, ref_account_id,
          debit_amount, credit_amount,
          voucher_id, narration, created_by
        ) VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9)
      `, [
        branchId, batchId, businessDate,
        savingsAccount.savings_gl_account, String(savings_account_no),
        savingsCreditAmt,
        voucherNo,
        savingsNarration,
        session.userId
      ])

      // Pending savings credit. The account balance is set from running_balance when the
      // voucher is verified (FAS → Verify Voucher), so it is not updated here.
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
          'DEPOSIT','TRANSFER',
          0,$4,$5,
          $6,$7,$8,
          'PENDING',$9
        )
      `, [
        branchId, savings_account_no,
        businessDate,
        savingsCreditAmt, newSavingsBalance,
        savingsNarration,
        voucherNo, batchId,
        session.userId
      ])
    } else if (!isTransfer) {
      // CASH: CR Cash (asset decreases)
      await client.query(`
        INSERT INTO gl_batch_lines (
          branch_id, batch_id, business_date,
          accountcode, ref_account_id,
          debit_amount, credit_amount,
          voucher_id, narration, created_by
        ) VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9)
      `, [
        branchId, batchId, businessDate,
        CASH_GL_ACCOUNT, '0',
        disbursementAmt,
        voucherNo,
        disbNarration,
        session.userId
      ])
    }
    // TRANSFER: no contra line here — the batch stays open for the credit side to be posted

    // Appraiser charge: 80% to the appraiser's account, 20% to the configured income account.
    // Both credits go into the same batch as the charge's debit, inside this DB transaction.
    let chargeSplit: ReturnType<typeof splitAppraiserCharge> | null = null
    if (hasAppraiserCharge && appraiserAccount) {

      if (appraiser_charge.payment_mode === 'CASH') {
        // Separate cash voucher: DR Cash, CR Appraiser Account
        const { rows: [chargeBatch] } = await client.query(`
          UPDATE gl_batch_sequences SET last_batch_id = last_batch_id + 1
          WHERE branch_id = $1 RETURNING last_batch_id
        `, [branchId])
        const chargeBatchId = chargeBatch.last_batch_id

        const { rows: [chargeVoucher] } = await client.query(`
          INSERT INTO voucher_sequences (branch_id, business_date, last_voucher_no)
          VALUES ($1, $2, 1)
          ON CONFLICT (branch_id, business_date)
          DO UPDATE SET last_voucher_no = voucher_sequences.last_voucher_no + 1
          RETURNING last_voucher_no
        `, [branchId, businessDate])
        const chargeVoucherNo = chargeVoucher.last_voucher_no

        await client.query(`
          INSERT INTO gl_batches (business_date, branch_id, batch_id, voucher_id, voucher_type, maker_id, status)
          VALUES ($1, $2, $3, $4, 'CASH', $5, 'PENDING')
        `, [businessDate, branchId, chargeBatchId, chargeVoucherNo, session.userId])

        // DR Cash (income)
        await client.query(`
          INSERT INTO gl_batch_lines (branch_id, batch_id, business_date, accountcode, ref_account_id, debit_amount, credit_amount, voucher_id, narration, created_by)
          VALUES ($1, $2, $3, $4, '0', $5, 0, $6, $7, $8)
        `, [branchId, chargeBatchId, businessDate, CASH_GL_ACCOUNT, chargeAmt, chargeVoucherNo, `Appraiser charge - ${app.reference_no}`, session.userId])

        // CR Appraiser Account (80%) + CR Income Account (20%)
        chargeSplit = await postAppraiserChargeCredits(client, {
          account: appraiserAccount, branchId, batchId: chargeBatchId, voucherNo: chargeVoucherNo, businessDate,
          voucherType: 'CASH', amount: chargeAmt,
          narration: `Appraiser charge - ${app.reference_no}`, userId: session.userId,
        })

      } else {
        // ADJUST_WITH_LOAN: add CR Appraiser Account (80%) + CR Income Account (20%) to the
        // disbursement batch (reduces the amount paid to the member)
        chargeSplit = await postAppraiserChargeCredits(client, {
          account: appraiserAccount, branchId, batchId, voucherNo, businessDate,
          voucherType: 'TRANSFER', amount: chargeAmt,
          narration: `Appraiser charge adjusted - ${app.reference_no}`, userId: session.userId,
        })

        // CASH: DR Cash by the charge so the net cash paid to the member is amount − charge.
        // Default Transfer already credits the net amount to savings; Transfer leaves the
        // net amount (amount − charge) for the contra entry that completes the batch.
        if (disbursement_mode === 'CASH') {
          await client.query(`
            INSERT INTO gl_batch_lines (branch_id, batch_id, business_date, accountcode, ref_account_id, debit_amount, credit_amount, voucher_id, narration, created_by)
            VALUES ($1, $2, $3, $4, '0', $5, 0, $6, $7, $8)
          `, [branchId, batchId, businessDate, CASH_GL_ACCOUNT, chargeAmt, voucherNo, `Appraiser charge offset - ${app.reference_no}`, session.userId])
        }
      }
    }

    // Insert loan transaction (disbursement has no credit — only debit)
    await client.query(`
      INSERT INTO loan_transaction_details (
        transaction_date, branch_id, voucher_no, loan_account_no,
        transaction_type, debit_amount, credit_principal_amount, credit_interest_amount,
        balance_after_transaction, reference_no, remarks, created_at
      ) VALUES ($1, $2, $3, $4, 'DISBURSEMENT', $5, 0, 0, $5, $6, $7, NOW())
    `, [
      businessDate, branchId, voucherNo, loanAccountNo,
      disbursementAmt, app.reference_no, narration || 'Loan Disbursement'
    ])

    // Generate repayment schedule
    const P = parseFloat(app.sanctioned_amount)
    const R = parseFloat(app.interest_rate) / 12 / 100
    let N = parseInt(app.loan_tenure_months)
    let emi = parseFloat(app.payment_amount)

    let balance = P
    const startDate = new Date(businessDate)
    const { rows: schedSeq } = await client.query(
        `SELECT COALESCE(MAX(schedule_id), 0) + 1 as next_id FROM loan_repayment_schedule_details`
      )
    let nextScheduleId = schedSeq[0].next_id

    if (isRepaymentMethod(app.repayment_method)) {
      // Sanctioned with a Repayment Type: build the schedule from the sanctioned
      // type and frequency (same calculation as the Loan Sanction preview)
      const schedule = buildRepaymentSchedule({
        principal: P,
        annualRate: parseFloat(app.interest_rate),
        tenureMonths: parseInt(app.loan_tenure_months),
        moratoriumMonths: parseInt(app.sanction_moratorium_period) || 0,
        moratoriumInterestPayable: app.sanction_moratorium_interest_payable === true,
        method: app.repayment_method,
        frequency: app.sanction_repayment_frequency,
        startDate: businessDate,
        wholeRupees: true, // member loans: instalments in whole rupees
      })
      if (schedule.length === 0) {
        throw new Error("Could not build the repayment schedule for this loan")
      }
      for (const row of schedule) {
        await client.query(`
          INSERT INTO loan_repayment_schedule_details (
            schedule_id, loan_account_no, installment_no, due_date,
            principal_amount, interest_amount, total_installment,
            balance_principal, payment_status, created_at, installment_type
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', NOW(), $9)
        `, [
          nextScheduleId, loanAccountNo, row.installment_no, row.due_date,
          row.principal, row.interest, row.total, row.balance, row.installment_type,
        ])
      }
      N = schedule.length
      emi = schedule[0].total
    } else {
    // Sanctioned before Repayment Type existed: earlier monthly EMI schedule (unchanged)
    for (let i = 1; i <= N; i++) {
      const interestAmt = balance * R
      const principalAmt = emi - interestAmt
      balance = balance - principalAmt
      if (balance < 0) balance = 0

      const dueDate = new Date(startDate)
      dueDate.setMonth(dueDate.getMonth() + i)

      await client.query(`
        INSERT INTO loan_repayment_schedule_details (
          schedule_id, loan_account_no, installment_no, due_date,
          principal_amount, interest_amount, total_installment,
          balance_principal, payment_status, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', NOW())
      `, [
        nextScheduleId,
        loanAccountNo, i, dueDate.toISOString().split('T')[0],
        Math.round(principalAmt * 100) / 100,
        Math.round(interestAmt * 100) / 100,
        Math.round(emi * 100) / 100,
        Math.round(balance * 100) / 100
      ])
    }
    }

    //update loan application outstanding balance
    await client.query(`
      UPDATE loan_applications 
      SET loan_outstanding = loan_outstanding + $1, updated_at = NOW() 
      WHERE loan_application_id = $2
    `, [disbursementAmt, loan_application_id])

    // Update application status to ACTIVE
    await client.query(
      `UPDATE loan_applications SET application_status = 'ACTIVE', updated_at = NOW() 
       WHERE loan_application_id = $1`,
      [loan_application_id]
    )

    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      message: "Loan disbursed successfully",
      loan_account_no: loanAccountNo,
      voucher_no: voucherNo,
      batch_id: batchId,
      disbursement_mode,
      batch_open: isTransfer, // Transfer batch still needs its contra entry
      savings_account_no: isDefaultTransfer ? savings_account_no : null,
      appraiser_account_no: appraiserAccount?.account_number ?? null,
      appraiser_charge_split: chargeSplit && appraiserAccount ? {
        total: chargeSplit.total,
        appraiser_share: chargeSplit.appraiserShare,
        income_share: chargeSplit.incomeShare,
        income_account_code: appraiserAccount.income_account_code,
        income_account_name: appraiserAccount.income_account_name,
      } : null,
      emi_amount: emi,
      total_installments: N
    })

  } catch (error: any) {
    await client.query("ROLLBACK")
    console.error("Failed to disburse loan:", error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  } finally {
    client.release()
  }
}
