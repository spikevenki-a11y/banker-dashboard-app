import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { requireRole } from "@/lib/auth/require-role"
import { sum, toRupees } from "@/lib/money"
import { getCashAccounts, getCashPosition } from "@/lib/fas/cash-position"
import { PASSED_STATUSES } from "@/lib/porting/ledger-balances"

export async function GET() {
  const auth = await requireRole("MANAGER")
  if (auth instanceof NextResponse) return auth
  const u = auth.session
  const branchId = u.branch
  const businessDate: string = u.businessDate

  try {
    // ── 1–3. Cash position (opening, receipts, payments, closing) ─────────
    //    Shared with the Cash Flows tab; see lib/fas/cash-position for the rules.
    const cashAccounts = await getCashAccounts(pool, branchId)
    const cashAccountCodes = cashAccounts.map((a) => a.code)
    // Live balance of the cash accounts in chart_of_accounts (all verified vouchers)
    const currentCashBalance = sum(cashAccounts.map((a) => a.balance))
    const {
      opening: openingCashBalance,
      receipts: cashReceipts,
      payments: cashPayments,
      closing: closingCashBalance,
    } = await getCashPosition(pool, branchId, cashAccountCodes, businessDate)

    // ── 4. Pending & unbalanced vouchers ──────────────────────────────────
    const pendingVouchersRes = await pool.query(
      `SELECT COUNT(*) AS pending_count
       FROM gl_batches
       WHERE branch_id = $1 AND status = 'PENDING'`,
      [branchId]
    )
    const unbalancedRes = await pool.query(
      `SELECT COUNT(*) AS unbalanced_count
       FROM (
         SELECT b.batch_id
         FROM gl_batches b
         JOIN gl_batch_lines l
           ON l.branch_id = b.branch_id AND l.batch_id = b.batch_id
         WHERE b.branch_id = $1 AND b.status = 'PENDING'
         GROUP BY b.batch_id
         HAVING ABS(SUM(l.debit_amount) - SUM(l.credit_amount)) > 0.005
       ) t`,
      [branchId]
    )

    // ── 5. Today's transaction counts ─────────────────────────────────────
    const txnCountRes = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE UPPER(TRIM(voucher_type)) = 'CASH') AS cash_txns,
         COUNT(*) FILTER (WHERE UPPER(TRIM(voucher_type)) = 'TRANSFER') AS transfer_txns,
         COUNT(*) AS total_txns
       FROM gl_batches
       WHERE branch_id = $1
         AND business_date::date = $2::date
         AND UPPER(TRIM(status)) = ANY($3::text[])`,
      [branchId, businessDate, PASSED_STATUSES]
    )

    // ── 6. Current day-end session ────────────────────────────────────────
    const dayendRes = await pool.query(
      `SELECT id, status, initiated_at, completed_at, error_message, next_business_date
       FROM dayend_log
       WHERE branch_id = $1 AND business_date = $2
       ORDER BY initiated_at DESC
       LIMIT 1`,
      [branchId, businessDate]
    )

    let steps: any[] = []
    if (dayendRes.rows.length > 0) {
      const stepsRes = await pool.query(
        `SELECT step_name, status, records_processed, started_at, completed_at, error_message
         FROM dayend_step_log
         WHERE dayend_id = $1
         ORDER BY id`,
        [dayendRes.rows[0].id]
      )
      steps = stepsRes.rows
    }

    return NextResponse.json({
      success: true,
      businessDate,

      // Cash position
      openingCashBalance: toRupees(openingCashBalance),
      cashReceipts: toRupees(cashReceipts),
      cashPayments: toRupees(cashPayments),
      closingCashBalance: toRupees(closingCashBalance),
      currentCashBalance: toRupees(currentCashBalance),
      cashAccounts: cashAccounts.map((a) => ({ code: a.code, name: a.name, balance: toRupees(a.balance) })),

      // Voucher stats
      pendingVouchers: Number(pendingVouchersRes.rows[0]?.pending_count || 0),
      unbalancedVouchers: Number(unbalancedRes.rows[0]?.unbalanced_count || 0),

      // Transaction counts for today
      cashTransactions: Number(txnCountRes.rows[0]?.cash_txns || 0),
      transferTransactions: Number(txnCountRes.rows[0]?.transfer_txns || 0),
      totalTransactions: Number(txnCountRes.rows[0]?.total_txns || 0),

      // Day-end session
      dayend: dayendRes.rows[0]
        ? {
            id: dayendRes.rows[0].id,
            status: dayendRes.rows[0].status,
            initiatedAt: dayendRes.rows[0].initiated_at,
            completedAt: dayendRes.rows[0].completed_at,
            errorMessage: dayendRes.rows[0].error_message,
            nextBusinessDate: dayendRes.rows[0].next_business_date,
          }
        : null,
      steps,
    })
  } catch (e) {
    console.error("Dayend summary error:", e)
    return NextResponse.json({ error: "Failed to load day-end summary" }, { status: 500 })
  }
}
