import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { listInterestRuns, postInterestRun } from "@/lib/savings-interest-run"
import {
  FREQUENCY_LABELS,
  normaliseFrequency,
  recentPeriods,
  SAVINGS_INTEREST_FREQUENCIES,
} from "@/lib/savings-interest-periods"
import { formatCount, formatCurrency } from "@/lib/number-format"
import { errorResponse, parseCalcParams } from "./_shared"

// Savings → Interest Calculation
//
// GET   → options for the page: the branch's savings schemes grouped by their configured
//         interest frequency, the selectable periods for each frequency (ending on or
//         before the business date), and the branch's saved calculations.
// POST  → Save and post the reviewed calculation { frequency, periodFrom, periodTo, schemeId, fingerprint }.
//         In one database transaction: recalculates and requires it to match what was
//         reviewed, checks the Interest Paid Account setup, then creates one PENDING TRANSFER
//         voucher (Dr Interest Paid GL, Cr each savings account) with an INTEREST savings
//         transaction per account, and saves the calculation linked to it. Balances are
//         updated when the voucher is verified (FAS → Verify Vouchers). See lib/savings-interest-run.
//
// Always scoped to the signed-in user's branch.

export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const businessDate = String(session.businessDate).slice(0, 10)
    const { rows: schemes } = await pool.query(
      `SELECT ss.scheme_id, ss.scheme_name, ss.interest_frequency, ss.interest_rate,
              ss.interest_calculation_method,
              (SELECT COUNT(*)::int FROM savings_accounts sa
                WHERE sa.branch_id = ss.branch_id AND sa.scheme_id = ss.scheme_id
                  AND UPPER(TRIM(sa.account_status)) = 'ACTIVE') AS active_accounts
         FROM savings_schemes ss
        WHERE ss.branch_id = $1
        ORDER BY ss.scheme_id`,
      [session.branch]
    )

    const schemeList = schemes.map((s) => ({
      schemeId: Number(s.scheme_id),
      schemeName: s.scheme_name,
      frequency: normaliseFrequency(s.interest_frequency),
      configuredFrequency: s.interest_frequency,
      rate: Number(s.interest_rate) || 0,
      method: s.interest_calculation_method,
      activeAccounts: Number(s.active_accounts) || 0,
    }))

    const frequencies = SAVINGS_INTEREST_FREQUENCIES.filter((f) => schemeList.some((s) => s.frequency === f)).map((f) => ({
      frequency: f,
      label: FREQUENCY_LABELS[f],
      periods: recentPeriods(f, businessDate),
    }))

    let runs: Awaited<ReturnType<typeof listInterestRuns>> = []
    let setupError: string | null = null
    try {
      runs = await listInterestRuns(pool, session.branch)
    } catch (e: any) {
      if (e?.code !== "42P01" && e?.code !== "42703") throw e
      setupError = "Interest calculation tables are missing. Run scripts/096_savings_interest_calculations.sql and 097_savings_interest_posting.sql on the database."
    }

    return NextResponse.json({
      branchId: session.branch,
      branchName: session.branch_name,
      businessDate,
      schemes: schemeList,
      frequencies,
      runs,
      setupError,
    })
  } catch (error) {
    return errorResponse(error, "Failed to load interest calculation options")
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }

  const client = await pool.connect()
  try {
    const params = parseCalcParams(body ?? {}, session.branch, session.businessDate)
    const fingerprint = String(body?.fingerprint ?? "")
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) {
      return NextResponse.json({ error: "Please calculate interest and review it before saving." }, { status: 400 })
    }

    await client.query("BEGIN")
    const posted = await postInterestRun(client, params, fingerprint, {
      userId: session.userId,
      fullName: session.fullName,
      businessDate: String(session.businessDate).slice(0, 10),
    })
    await client.query("COMMIT")

    return NextResponse.json({
      success: true,
      ...posted,
      message:
        `Interest of ${formatCurrency(posted.totalInterest)} posted for ${formatCount(posted.accounts)} account(s) ` +
        `in voucher ${posted.voucherNo} (batch ${posted.batchId}, run #${posted.runId}). ` +
        `Balances are credited when the voucher is verified in Verify Vouchers.`,
    })
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    return errorResponse(error, "Failed to post interest. Nothing was posted.")
  } finally {
    client.release()
  }
}
