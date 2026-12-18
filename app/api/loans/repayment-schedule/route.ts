import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { formatDate } from "@/lib/date-format"
import { getMoratoriumError } from "@/lib/loan-tenure"
import { isYmd, toYmd } from "@/lib/loan-collection-dues"
import {
  buildRepaymentSchedule,
  DEFAULT_REPAYMENT_METHOD,
  defaultRepaymentStartDate,
  effectiveFrequency,
  firstRegularInstallment,
  getRepaymentStartDateError,
  getScheduleFitError,
  isFixedPrincipalFrequency,
  isMoratoriumInterestApplicable,
  isRepaymentMethod,
  maturityDate,
  type RepaymentMethod,
} from "@/lib/loan-repayment-schedule"
import { hasCollectionActivity, planScheduleUpdate, type SavedScheduleRow } from "@/lib/loan-schedule-reconcile"

// Loans → Loan Collection → Generate Repayment Schedule.
//
// GET  ?loanAccountNo=  the loan's sanctioned terms, current repayment configuration and
//                       the defaults for the popup.
// POST                  builds the schedule with the same calculation as Loan Sanction and
//                       Disbursement (lib/loan-repayment-schedule) from the disbursement
//                       date, then saves it: inserted when none exists, otherwise updated
//                       only where it differs (lib/loan-schedule-reconcile). Instalments
//                       with collections are never changed — a schedule that would change
//                       them is refused. Collection transactions and GL are not touched.

type Queryable = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> }

const MIGRATION_HINT =
  "Repayment schedule generation needs the database updates scripts/084_loan_moratorium_interest.sql and " +
  "scripts/093_loan_collection_interest.sql. Please ask the administrator to run them."

const COLLECTIBLE = ["ACTIVE", "OVERDUE"]

// Loan account → application, latest sanction and disbursement date. The loan account
// number is the application id as text (see Disbursement), joined through the ledger
// the same way as Loan Collection.
async function loadLoan(db: Queryable, loanAccountNo: string, branchId: string) {
  const { rows } = await db.query(
    `SELECT la.loan_application_id,
            la.application_status,
            la.reference_no,
            sch.scheme_name,
            lsd.id AS sanction_row_id,
            lsd.sanctioned_amount,
            lsd.interest_rate,
            lsd.loan_tenure_months,
            lsd.moratorium_period,
            lsd.moratorium_interest_payable,
            lsd.repayment_method,
            lsd.repayment_type AS repayment_frequency,
            TO_CHAR(lsd.installment_start_date, 'YYYY-MM-DD') AS installment_start_date,
            disb.disbursement_date
     FROM loan_transaction_details ref
     JOIN loan_applications la ON la.reference_no = ref.reference_no
     LEFT JOIN LATERAL (
       SELECT s.scheme_name FROM loan_schemes s
       WHERE s.scheme_id = la.scheme_id
       ORDER BY (s.branch_id::text = la.branch_id::text) DESC
       LIMIT 1
     ) sch ON true
     LEFT JOIN LATERAL (
       SELECT * FROM loan_sanction_details s
       WHERE s.loan_application_id = la.loan_application_id
         And s.branch_id = la.branch_id
         AND COALESCE(s.sanction_status, 'SANCTIONED') <> 'REJECTED'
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
  return rows[0] ?? null
}

type Loan = NonNullable<Awaited<ReturnType<typeof loadLoan>>>

// Why a loan's schedule cannot be generated, or ""
function loanError(loan: Loan | null): string {
  if (!loan) return "Loan account not found"
  if (!COLLECTIBLE.includes(String(loan.application_status || "").toUpperCase())) {
    return `Repayment schedule cannot be generated for a ${String(loan.application_status || "").toLowerCase()} loan`
  }
  if (!loan.sanction_row_id) return "Sanction details not found for this loan"
  if (!(Number(loan.sanctioned_amount) > 0) || !(Number(loan.loan_tenure_months) > 0) || loan.interest_rate == null) {
    return "Sanctioned amount, interest rate and tenure are required to generate the repayment schedule"
  }
  if (!loan.disbursement_date) return "This loan has not been disbursed — the repayment schedule is generated from the disbursement date"
  return ""
}

const fmt = (ymd: string) => formatDate(ymd)

// GET: sanctioned terms, current configuration and popup defaults
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const loanAccountNo = request.nextUrl.searchParams.get("loanAccountNo")
    if (!loanAccountNo) return NextResponse.json({ error: "Loan account number is required" }, { status: 400 })

    const loan = await loadLoan(pool, loanAccountNo, session.branch)
    const err = loanError(loan)
    if (err) return NextResponse.json({ error: err }, { status: loan ? 400 : 404 })

    const { rows: saved } = await pool.query(
      `SELECT * FROM loan_repayment_schedule_details
       WHERE loan_account_no = $1
       ORDER BY installment_no ASC, created_at ASC`,
      [loanAccountNo]
    )

    // Current configuration (loans sanctioned before Repayment Type existed have none:
    // they start from the Loan Sanction default)
    const configured = isRepaymentMethod(loan.repayment_method)
    const method: RepaymentMethod = configured ? loan.repayment_method : DEFAULT_REPAYMENT_METHOD
    const frequency = effectiveFrequency(method, loan.repayment_frequency)
    const moratorium = Math.max(0, parseInt(loan.moratorium_period) || 0)
    const rangeParams = {
      startDate: loan.disbursement_date,
      tenureMonths: loan.loan_tenure_months,
      moratoriumMonths: moratorium,
      method,
      frequency,
    }

    // Repayment Start Date: the saved schedule's first principal instalment, else the
    // date configured at sanction (when it still fits), else the natural first due date
    const savedFirst = saved.find((r) => String(r.installment_type || "REGULAR").toUpperCase() === "REGULAR") ?? saved[0]
    const candidates = [savedFirst ? toYmd(savedFirst.due_date) : null, loan.installment_start_date]
    const startDate =
      candidates.find((d): d is string => !!d && !getRepaymentStartDateError(d, rangeParams)) ??
      defaultRepaymentStartDate(rangeParams)

    return NextResponse.json({
      success: true,
      loan: {
        loan_account_no: loanAccountNo,
        reference_no: loan.reference_no,
        scheme_name: loan.scheme_name,
        application_status: loan.application_status,
        sanctioned_amount: Number(loan.sanctioned_amount),
        interest_rate: Number(loan.interest_rate),
        tenure_months: Number(loan.loan_tenure_months),
        disbursement_date: loan.disbursement_date,
        maturity_date: maturityDate(loan.disbursement_date, Number(loan.loan_tenure_months)),
      },
      configured,
      defaults: {
        repayment_method: method,
        repayment_frequency: frequency,
        moratorium_period: moratorium,
        moratorium_interest_payable: loan.moratorium_interest_payable === true && isMoratoriumInterestApplicable(method, moratorium),
        repayment_start_date: startDate,
      },
      existing: {
        rows: saved.length,
        collected_rows: saved.filter(hasCollectionActivity).length,
      },
    })
  } catch (error: any) {
    console.error("Failed to load repayment schedule settings:", error)
    if (error?.code === "42703") return NextResponse.json({ error: MIGRATION_HINT }, { status: 500 })
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// POST: generate and save the repayment schedule
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }

  const {
    loan_account_no,
    repayment_method,
    repayment_frequency,
    moratorium_period,
    moratorium_interest_payable,
    repayment_start_date,
  } = body ?? {}

  // ── Input checks (same rules as Loan Sanction) ──
  if (!loan_account_no) return NextResponse.json({ error: "Loan account number is required" }, { status: 400 })
  if (!isRepaymentMethod(repayment_method)) {
    return NextResponse.json({ error: "Please select a valid repayment type" }, { status: 400 })
  }
  if (repayment_method === "FIXED_PRINCIPAL" && !isFixedPrincipalFrequency(repayment_frequency)) {
    return NextResponse.json(
      { error: "Please select a repayment frequency: Monthly, Quarterly, Half Yearly or Yearly" },
      { status: 400 }
    )
  }
  if (!repayment_start_date) return NextResponse.json({ error: "Please enter the repayment start date" }, { status: 400 })
  if (!isYmd(repayment_start_date)) return NextResponse.json({ error: "Invalid repayment start date" }, { status: 400 })

  const branchId = session.branch
  const dayendErr = await checkDayEndRestriction(branchId, session.businessDate)
  if (dayendErr) return dayendErr

  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    const loan = await loadLoan(client, String(loan_account_no), branchId)
    if (!loan) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Loan account not found" }, { status: 404 })
    }

    // Lock the loan: serialises with collections (which lock the same row) and with a
    // second Generate on the same account, so rows are never generated twice
    const { rows: [locked] } = await client.query(
      `SELECT application_status FROM loan_applications
       WHERE loan_application_id = $1 AND branch_id = $2
       FOR UPDATE`,
      [loan.loan_application_id, branchId]
    )
    const err = loanError(locked ? { ...loan, application_status: locked.application_status } : null)
    if (err) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: err }, { status: locked ? 400 : 404 })
    }

    const tenure = Number(loan.loan_tenure_months)
    const moratoriumError = getMoratoriumError(moratorium_period ?? 0, tenure)
    if (moratoriumError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: moratoriumError }, { status: 400 })
    }
    const moratorium = parseInt(moratorium_period) || 0
    const method: RepaymentMethod = repayment_method
    const frequency = effectiveFrequency(method, repayment_frequency)

    const fitError = getScheduleFitError({ tenureMonths: tenure, moratoriumMonths: moratorium, method, frequency })
    if (fitError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: fitError }, { status: 400 })
    }

    const wantsMoratoriumInterest =
      moratorium_interest_payable === true || moratorium_interest_payable === "true" || moratorium_interest_payable === "YES"
    if (wantsMoratoriumInterest && method !== "FIXED_PRINCIPAL") {
      await client.query("ROLLBACK")
      return NextResponse.json(
        { error: "Interest Payable During Gestation period is available only for the Fixed Principal repayment type" },
        { status: 400 }
      )
    }
    const moratoriumInterestPayable = wantsMoratoriumInterest && isMoratoriumInterestApplicable(method, moratorium)

    const rangeParams = { startDate: loan.disbursement_date, tenureMonths: tenure, moratoriumMonths: moratorium, method, frequency }
    const startError = getRepaymentStartDateError(repayment_start_date, rangeParams, fmt)
    if (startError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: startError }, { status: 400 })
    }

    // Same calculation as Loan Sanction / Disbursement, on the sanctioned amount from
    // the disbursement date
    // the disbursement date, in whole rupees (member loans)
    const build = (wholeRupees: boolean) =>
      buildRepaymentSchedule({
        principal: Number(loan.sanctioned_amount),
        annualRate: Number(loan.interest_rate),
        tenureMonths: tenure,
        moratoriumMonths: moratorium,
        moratoriumInterestPayable,
        method,
        frequency,
        startDate: loan.disbursement_date,
        firstInstallmentDate: repayment_start_date,
        wholeRupees,
      })
    let schedule = build(true)
    if (schedule.length === 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Could not build the repayment schedule — check amount, rate and tenure" }, { status: 400 })
    }
    const maturity = maturityDate(loan.disbursement_date, tenure)
    if (schedule[schedule.length - 1].due_date > maturity) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "The repayment schedule does not fit within the sanctioned tenure" }, { status: 400 })
    }

    // Saved schedule, locked while it is compared and updated
    const { rows: saved } = await client.query(
      `SELECT * FROM loan_repayment_schedule_details
       WHERE loan_account_no = $1
       ORDER BY installment_no ASC, created_at ASC
       FOR UPDATE`,
      [loan_account_no]
    )
    let plan = planScheduleUpdate(saved as SavedScheduleRow[], schedule)
    // A schedule saved before whole-rupee rounding whose instalments already have
    // collections: rounding would alter those instalments, so the schedule is kept on the
    // paisa calculation it was built with (the due dates are the same either way).
    if (plan.status === "CONFLICT") {
      const paisaSchedule = build(false)
      const paisaPlan = planScheduleUpdate(saved as SavedScheduleRow[], paisaSchedule)
      if (paisaPlan.status !== "CONFLICT") {
        schedule = paisaSchedule
        plan = paisaPlan
      }
    }

    if (plan.status === "CONFLICT") {
      await client.query("ROLLBACK")
      const list = plan.conflicts
        .map((c) => `Instalment ${Number.isFinite(c.installment_no) ? c.installment_no : "?"} ${c.reason}`)
        .join("; ")
      return NextResponse.json(
        {
          error:
            `The repayment schedule was not changed: it would alter instalments that already have collections recorded. ${list}. ` +
            `Keep the repayment options that match the collected instalments.`,
          conflicts: plan.conflicts,
        },
        { status: 409 }
      )
    }

    // ── Apply ──
    for (const id of plan.deletes) {
      await client.query(`DELETE FROM loan_repayment_schedule_details WHERE id = $1 AND loan_account_no = $2`, [id, loan_account_no])
    }
    for (const u of plan.updates) {
      await client.query(
        `UPDATE loan_repayment_schedule_details
         SET due_date = $3, principal_amount = $4, interest_amount = $5, total_installment = $6,
             balance_principal = $7, installment_type = $8,
             payment_status = CASE WHEN $9::boolean THEN 'PENDING' ELSE payment_status END
         WHERE id = $1 AND loan_account_no = $2`,
        [u.id, loan_account_no, u.row.due_date, u.row.principal, u.row.interest, u.row.total, u.row.balance, u.row.installment_type, u.resetStatus]
      )
    }
    if (plan.inserts.length > 0) {
      // Rows of one loan share a schedule_id (new id the same way as Disbursement)
      let scheduleId = saved.find((r) => r.schedule_id != null)?.schedule_id
      if (scheduleId == null) {
        const { rows: [seq] } = await client.query(
          `SELECT COALESCE(MAX(schedule_id), 0) + 1 AS next_id FROM loan_repayment_schedule_details`
        )
        scheduleId = seq.next_id
      }
      for (const row of plan.inserts) {
        await client.query(
          `INSERT INTO loan_repayment_schedule_details (
             schedule_id, loan_account_no, installment_no, due_date,
             principal_amount, interest_amount, total_installment,
             balance_principal, payment_status, created_at, installment_type
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', NOW(), $9)`,
          [scheduleId, loan_account_no, row.installment_no, row.due_date, row.principal, row.interest, row.total, row.balance, row.installment_type]
        )
      }
    }

    // Keep the sanction's repayment configuration in step with the saved schedule — Loan
    // Collection works out interest periods from it. Written only when something differs.
    const firstRegular = firstRegularInstallment(schedule)
    const { rowCount: sanctionUpdated } = await client.query(
      `UPDATE loan_sanction_details
       SET repayment_method = $2, repayment_type = $3, moratorium_period = $4,
           moratorium_interest_payable = $5, installment_start_date = $6,
           number_of_installments = $7, payment_amount = $8
       WHERE id = $1
         AND (repayment_method IS DISTINCT FROM $2 OR repayment_type IS DISTINCT FROM $3
              OR COALESCE(moratorium_period, 0) <> $4 OR moratorium_interest_payable IS DISTINCT FROM $5
              OR installment_start_date IS DISTINCT FROM $6::date
              OR number_of_installments IS DISTINCT FROM $7 OR payment_amount IS DISTINCT FROM $8::numeric)`,
      [
        loan.sanction_row_id, method, frequency, moratorium, moratoriumInterestPayable,
        firstRegular.due_date, schedule.length, firstRegular.total,
      ]
    )

    await client.query("COMMIT")

    const preservedNote = plan.preserved.length
      ? ` Instalment(s) ${plan.preserved.join(", ")} with collections were kept as they are.`
      : ""
    let message: string
    if (plan.status === "CREATE") {
      message = `Repayment schedule generated: ${plan.inserts.length} instalment(s) created.`
    } else if (plan.status === "UNCHANGED") {
      message = "The existing repayment schedule is already correct. No changes were required." + preservedNote
    } else {
      const parts = [
        plan.updates.length && `${plan.updates.length} updated`,
        plan.inserts.length && `${plan.inserts.length} added`,
        plan.deletes.length && `${plan.deletes.length} removed`,
      ].filter(Boolean)
      message = `Repayment schedule updated: ${parts.join(", ")}.` + preservedNote
    }

    return NextResponse.json({
      success: true,
      status: plan.status,
      message,
      installments: schedule.length,
      inserted: plan.inserts.length,
      updated: plan.updates.length,
      deleted: plan.deletes.length,
      unchanged: plan.unchanged,
      preserved: plan.preserved,
      configuration_updated: (sanctionUpdated ?? 0) > 0,
    })
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => {})
    console.error("Failed to generate repayment schedule:", error)
    if (error?.code === "42703") return NextResponse.json({ error: MIGRATION_HINT }, { status: 500 })
    return NextResponse.json({ error: error.message }, { status: 500 })
  } finally {
    client.release()
  }
}
