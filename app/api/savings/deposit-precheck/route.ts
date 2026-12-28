import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { toRupees } from "@/lib/money"
import { PAN_DAILY_CASH_THRESHOLD, depositLimitsOf, maskPanNo } from "@/lib/savings-deposit-rules"
import { memberCashDepositsOn, memberPanOnFile } from "@/lib/savings-deposit-server"

// GET /api/savings/deposit-precheck?account=<savings account no>
// What Savings → Deposit needs to check a deposit before it is sent: the scheme's
// deposit limits (incl. the cash limit per transaction), the member's cash deposits
// already made on the business date (savings + FD/RD, this branch), and whether a PAN
// is on file (masked). POST /api/savings/transactions checks all of it again.
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const accountNumber = (new URL(req.url).searchParams.get("account") || "").trim()
  if (!accountNumber) return NextResponse.json({ error: "Account number is required" }, { status: 400 })

  try {
    const { rows } = await pool.query(
      `SELECT sa.membership_no::text AS membership_no,
              m.customer_code,
              c.full_name,
              ss.minimum_deposit, ss.maximum_deposit, ss.max_cash_deposit_per_txn
         FROM savings_accounts sa
         JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id AND ss.branch_id = sa.branch_id
         JOIN memberships m ON m.membership_no::text = sa.membership_no::text AND m.branch_id = sa.branch_id
         JOIN customers c ON c.customer_code = m.customer_code
        WHERE sa.account_number::text = $1 AND sa.branch_id = $2
        LIMIT 1`,
      [accountNumber, session.branch]
    )
    const acc = rows[0]
    if (!acc) return NextResponse.json({ error: "Account not found" }, { status: 404 })

    const [cashToday, pan] = await Promise.all([
      memberCashDepositsOn(pool, {
        branchId: session.branch,
        membershipNo: acc.membership_no,
        businessDate: session.businessDate,
      }),
      memberPanOnFile(pool, acc.customer_code),
    ])
    const limits = depositLimitsOf(acc)

    return NextResponse.json({
      success: true,
      business_date: session.businessDate,
      holder_name: acc.full_name || "",
      limits: {
        minimum: toRupees(limits.minimum),
        maximum: toRupees(limits.maximum),
        max_cash_per_txn: toRupees(limits.maxCashPerTxn),
      },
      cash_deposited_today: toRupees(cashToday),
      pan_threshold: toRupees(PAN_DAILY_CASH_THRESHOLD),
      pan_on_file: !!pan,
      pan_masked: maskPanNo(pan),
    })
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === "42703") {
      console.error("savings_schemes.max_cash_deposit_per_txn missing — run scripts/114_savings_cash_deposit_limit.sql")
      return NextResponse.json(
        { error: "The cash deposit limit is not set up in the database yet. Please contact the administrator.", code: "SCHEMA_MISSING" },
        { status: 503 }
      )
    }
    console.error("Savings deposit precheck failed:", (error as Error)?.message)
    return NextResponse.json({ error: "Failed to check the deposit" }, { status: 500 })
  }
}
