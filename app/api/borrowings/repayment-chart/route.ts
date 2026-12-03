import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildRepaymentChart } from "@/lib/borrowing-repayment-chart"

// GET /api/borrowings/repayment-chart?accountNumber=…
// Repayment chart of one borrowing account: its schedule (derived from the account's
// settings — see lib/borrowing-repayment-chart) matched against its posted repayments.
// Read-only. Same access rule as GET /api/borrowings: admin sees every branch, other
// users only accounts of their own branch.

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const accountNumber = (new URL(request.url).searchParams.get("accountNumber") || "").trim()
  if (!accountNumber) return NextResponse.json({ error: "Account number is required" }, { status: 400 })

  try {
    const scoped = session.role !== "admin" && session.branch
    const { rows: [acc] } = await pool.query(
      `SELECT account_number, branch_id, amount_sanctioned, ledger_balance, rate_of_interest,
              to_char(date_of_sanction, 'YYYY-MM-DD')       AS date_of_sanction,
              repayment_type, number_of_installments, moratorium_months, moratorium_interest,
              installment_amount,
              to_char(repayment_start_date, 'YYYY-MM-DD')   AS repayment_start_date,
              to_char(installment_start_date, 'YYYY-MM-DD') AS installment_start_date
         FROM borrowing_master
        WHERE account_number = $1
          ${scoped ? "AND branch_id = $2" : ""}
        LIMIT 1`,
      scoped ? [accountNumber, session.branch] : [accountNumber]
    )
    if (!acc) return NextResponse.json({ error: "Borrowing account not found" }, { status: 404 })

    // Posted repayments of this account only (rejected ones are excluded)
    const { rows: repayments } = await pool.query(
      `SELECT repayment_amount, interest_amount, charge_amount, iod_amount, penal_interest_amount
         FROM borrowing_transactions
        WHERE account_number = $1 AND branch_id = $2
          AND LOWER(transaction_type) = 'repayment'
          AND UPPER(status) = 'COMPLETED'
        ORDER BY transaction_date, created_date`,
      [accountNumber, acc.branch_id]
    )

    const businessDate = String(session.businessDate).slice(0, 10)
    const chart = buildRepaymentChart(acc, repayments, businessDate)

    return NextResponse.json({
      accountNumber,
      businessDate,
      ledgerBalance: Number(acc.ledger_balance) || 0,
      installmentAmount: acc.installment_amount === null ? null : Number(acc.installment_amount),
      repaymentsCount: repayments.length,
      ...chart,
    })
  } catch (error) {
    console.error("Borrowing repayment chart error:", error)
    return NextResponse.json({ error: "Failed to load the repayment chart" }, { status: 500 })
  }
}
