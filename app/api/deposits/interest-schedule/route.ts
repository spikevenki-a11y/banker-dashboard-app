import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import pool from "@/lib/connection/db"
import { checkDayEndRestriction } from "@/lib/dayend-check"
import { formatCurrency } from "@/lib/number-format"
import { toPaise } from "@/lib/money"
import { DEPOSIT_CREDIT_STATUSES } from "@/lib/deposit-account-status"
import { computeTermMaturity, interestRoundingOf } from "@/lib/fd-interest-policy"
import { payoutFrequencyOptions } from "@/lib/fd-interest-chart"
import { applyEarlierPayments, scheduleRowsFromChart } from "@/lib/fd-interest-schedule"
import { chartForDeposit, insertSchedule, readSchedule } from "@/lib/fd-interest-schedule-db"

const Body = z.object({
  accountNumber: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d{1,16}$/.test(v), "Invalid account number"),
  payoutFrequency: z.string().min(1, "Select the payout frequency"),
})

class GenerateError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

/**
 * Generates and stores the Interest Calculation Chart of a term deposit opened before
 * charts were stored (Deposit Interest Payment → Generate Interest Chart). Same chart as
 * Create Deposit, fixed to the deposit's stored maturity amount; interest already paid on
 * it (verified payouts) is applied to the periods, oldest first.
 */
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request" }, { status: 400 })
  }
  const { accountNumber, payoutFrequency } = parsed.data
  const branchId = session.branch
  const businessDate = session.businessDate

  const dayendErr = await checkDayEndRestriction(branchId, businessDate)
  if (dayendErr) return dayendErr

  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    console.log("==================begin===================")
    const { rows } = await client.query(
      `SELECT da.accountnumber, da.deposittype, da.accountstatus, da.rateofinterest,
              da.interestdueforpayment, da.interest_policy_snapshot,
              TO_CHAR(da.accountopendate, 'YYYY-MM-DD') AS open_date,
              td.depositamount, td.periodmonths, td.perioddays, td.maturityamount,
              td.interest_payout_frequency, 
              ds.period_unit
         FROM deposit_account da
         JOIN term_deposit_details td ON td.accountnumber = da.accountnumber
         LEFT JOIN deposit_schemes ds ON ds.scheme_id = da.schemeid AND ds.branch_id = da.branch_id
        WHERE da.accountnumber = $1 AND da.branch_id = $2
       `,
      [accountNumber, branchId]
    )
    console.log("rows", rows) 
    const d = rows[0]
    if (!d) throw new GenerateError("Term deposit account not found", 404)
    if (d.deposittype !== "TERM") throw new GenerateError("An interest schedule is only kept for term deposits.", 400)
    if (!DEPOSIT_CREDIT_STATUSES.includes(Number(d.accountstatus))) {
      throw new GenerateError("An interest schedule can only be calculated for a pending or active deposit.", 400)
    }

    if ((await readSchedule(client, branchId, accountNumber)).length > 0) {
      throw new GenerateError("Interest schedule already exists for this deposit account.", 409)
    }

    // Interest provided as "interest due" the old way would be paid twice (it is also
    // paid out at closure), so such deposits keep the old process
    if (toPaise(d.interestdueforpayment) > 0) {
      throw new GenerateError(
        `This deposit has ${formatCurrency(Number(d.interestdueforpayment))} interest due recorded the old way. Settle it before calculating an interest schedule.`,
        409
      )
    }
    console.log("-----------------------------------")
    const { rows: [pending] } = await client.query(
      `SELECT COUNT(*)::int AS n FROM deposit_transactions
        WHERE CAST(accountnumber AS TEXT) = $1 AND branch_id = $2
          AND transaction_type = 'INTEREST_PAYOUT' AND status = 'PENDING'`,
      [accountNumber, branchId]
    )
    if (pending.n > 0) {
      throw new GenerateError("An interest payment on this deposit is awaiting verification. Verify or reject it first.", 409)
    }

    // The frequency it was opened with when known; otherwise one valid for its term
    if (d.interest_payout_frequency && d.interest_payout_frequency !== payoutFrequency) {
      throw new GenerateError(`This deposit was opened with ${d.interest_payout_frequency.replace(/_/g, " ").toLowerCase()} payout.`, 400)
    }
    const months = Number(d.periodmonths) || 0
    const days = Number(d.perioddays) || 0
    if (!payoutFrequencyOptions(d.period_unit, months).some((o) => o.value === payoutFrequency)) {
      throw new GenerateError("This payout frequency is not available for the deposit's period.", 400)
    }

    const rate = Number(d.rateofinterest)
    if (!(rate > 0) || !(Number(d.depositamount) > 0) || d.maturityamount === null) {
      throw new GenerateError("The deposit has no amount, interest rate or maturity amount to calculate an interest schedule from.", 400)
    }

    // A compounding policy gives different maturity amounts for paid-at-maturity and
    // periodic payout: the stored amount tells which one the deposit was opened with
    const snapshot = d.interest_policy_snapshot
    if (snapshot && snapshot.compounding_frequency && snapshot.compounding_frequency !== "NONE") {
      const maturityFor = (cumulative: boolean) =>
        computeTermMaturity({
          principal: Number(d.depositamount),
          annualRate: rate,
          openDate: d.open_date,
          months,
          days,
          compounding: snapshot.compounding_frequency,
          interestRounding: interestRoundingOf(snapshot.interest_rounding),
          cumulative,
        }).maturityAmount
      const stored = toPaise(d.maturityamount)
      const chosenCumulative = payoutFrequency === "ON_MATURITY"
      if (toPaise(maturityFor(!chosenCumulative)) === stored && toPaise(maturityFor(chosenCumulative)) !== stored) {
        throw new GenerateError(
          chosenCumulative
            ? "This deposit's maturity amount was calculated for periodic interest payout. Choose its payout frequency."
            : "This deposit's maturity amount was calculated for interest paid at maturity. Choose On Maturity.",
          400
        )
      }
    }

    const chart = chartForDeposit({
      depositAmount: d.depositamount,
      rate,
      openDate: d.open_date,
      months,
      days,
      maturityAmount: d.maturityamount,
      payoutFrequency,
      policySnapshot: snapshot,
    })
    if (!chart) throw new GenerateError("Could not calculate the interest schedule from this deposit's terms.", 400)

    // Interest already paid on the deposit (verified payouts) fills periods oldest first
    const { rows: payouts } = await client.query(
      `SELECT TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date, debit_amount AS amount
         FROM deposit_transactions
        WHERE CAST(accountnumber AS TEXT) = $1 AND branch_id = $2
          AND transaction_type = 'INTEREST_PAYOUT' AND status = 'COMPLETED'`,
      [accountNumber, branchId]
    )
    const applied = applyEarlierPayments(scheduleRowsFromChart(chart), payouts)
    if ("error" in applied) throw new GenerateError(applied.error, 409)

    await insertSchedule(client, {
      branchId,
      accountNumber,
      payoutFrequency,
      rows: applied.rows,
      source: "GENERATED",
      userId: session.userId,
    })
    await client.query(
      `UPDATE term_deposit_details SET interest_payout_frequency = $1
        WHERE accountnumber = $2 AND interest_payout_frequency IS NULL`,
      [payoutFrequency, accountNumber]
    )

    await client.query("COMMIT")
    return NextResponse.json({ success: true, periods: applied.rows.length, totalInterest: chart.totalInterest })
  } catch (err) {
    await client.query("ROLLBACK")
    if (err instanceof GenerateError) return NextResponse.json({ error: err.message }, { status: err.status })
    // Two users generating at once: the unique period key stops the second
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json({ error: "Interest schedule already exists for this deposit account." }, { status: 409 })
    }
    console.error("Failed to generate deposit interest chart:", err)
    return NextResponse.json({ error: "Could not calculate the interest schedule. Nothing was saved." }, { status: 500 })
  } finally {
    client.release()
  }
}
