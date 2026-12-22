import "server-only"

// Database side of the stored Interest Calculation Chart (deposit_interest_schedule,
// scripts/111). Rules live in lib/fd-interest-schedule.ts; every function here takes the
// caller's transaction client and filters on branch (account numbers repeat across branches).

import type { PoolClient } from "pg"
import { toPaise, toSql } from "@/lib/money"
import { buildInterestChart, type InterestChart } from "@/lib/fd-interest-chart"
import { interestRoundingOf, type CompoundingFrequency } from "@/lib/fd-interest-policy"
import { scheduleRowsFromChart, type NewScheduleRow, type ScheduleRow, type ScheduleStatus } from "@/lib/fd-interest-schedule"

/** A pool or a transaction client */
type Db = { query: PoolClient["query"] }

const SCHEDULE_COLUMNS = `period_no,
  TO_CHAR(interest_start_date, 'YYYY-MM-DD') AS interest_start_date,
  TO_CHAR(interest_end_date, 'YYYY-MM-DD') AS interest_end_date,
  TO_CHAR(interest_due_date, 'YYYY-MM-DD') AS interest_due_date,
  principal_amount, interest_rate, interest_amount, cumulative_interest, paid_amount,
  payment_status, TO_CHAR(paid_date, 'YYYY-MM-DD') AS paid_date,
  payment_batch_id, payment_voucher_no, payout_frequency, calculation_kind,
  TO_CHAR(cancelled_date, 'YYYY-MM-DD') AS cancelled_date`

export type StoredScheduleRow = ScheduleRow & { payout_frequency: string; calculation_kind: string; cancelled_date: string | null }

/** The deposit's stored chart, by period (locked FOR UPDATE when `lock`). */
export async function readSchedule(db: Db, branchId: string | number, accountNumber: string | number, opts: { lock?: boolean } = {}) {
  const { rows } = await db.query(
    `SELECT ${SCHEDULE_COLUMNS}
       FROM deposit_interest_schedule
      WHERE branch_id = $1 AND accountnumber = $2
      ORDER BY period_no
      ${opts.lock ? "FOR UPDATE" : ""}`,
    [branchId, accountNumber]
  )
  return rows as StoredScheduleRow[]
}

/**
 * The chart for a term deposit as it is stored: principal, rate, term and policy terms of
 * the account, its total fixed to the stored maturity amount − principal.
 */
export function chartForDeposit(d: {
  depositAmount: string | number
  rate: string | number
  openDate: string
  months: string | number | null
  days: string | number | null
  maturityAmount: string | number | null
  payoutFrequency: string
  policySnapshot: { compounding_frequency?: CompoundingFrequency; interest_rounding?: string } | null
}): InterestChart | null {
  const principal = Number(d.depositAmount)
  const maturity = d.maturityAmount === null || d.maturityAmount === "" ? null : toPaise(d.maturityAmount)
  if (!(principal > 0) || maturity === null) return null
  const totalInterest = (maturity - toPaise(principal)) / 100
  return buildInterestChart({
    principal,
    annualRate: Number(d.rate),
    openDate: d.openDate,
    months: Number(d.months) || 0,
    days: Number(d.days) || 0,
    payoutFrequency: d.payoutFrequency,
    policy: d.policySnapshot
      ? {
          compounding_frequency: d.policySnapshot.compounding_frequency ?? "NONE",
          interest_rounding: interestRoundingOf(d.policySnapshot.interest_rounding),
        }
      : null,
    totalInterest,
  })
}

/** Stores a chart's rows. The unique (branch, account, period) key rejects a second chart. */
export async function insertSchedule(
  db: Db,
  opts: {
    branchId: string | number
    accountNumber: string | number
    payoutFrequency: string
    rows: (NewScheduleRow & { paid_amount?: number; payment_status?: ScheduleStatus; paid_date?: string | null })[]
    source: "OPENING" | "GENERATED"
    userId: string | number
  }
) {
  for (const r of opts.rows) {
    await db.query(
      `INSERT INTO deposit_interest_schedule (
         branch_id, accountnumber, period_no,
         interest_start_date, interest_end_date, interest_due_date,
         principal_amount, interest_rate, interest_amount, cumulative_interest,
         paid_amount, payment_status, paid_date,
         payout_frequency, calculation_kind, source, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        opts.branchId, opts.accountNumber, r.period_no,
        r.interest_start_date, r.interest_end_date, r.interest_due_date,
        toSql(toPaise(r.principal_amount)), r.interest_rate, toSql(toPaise(r.interest_amount)), toSql(toPaise(r.cumulative_interest)),
        toSql(toPaise(r.paid_amount ?? 0)), r.payment_status ?? "PENDING", r.paid_date ?? null,
        opts.payoutFrequency, r.calculation_kind, opts.source, opts.userId,
      ]
    )
  }
}

/** Builds and stores the chart of a deposit being opened (inside the opening transaction). */
export async function storeOpeningSchedule(
  db: Db,
  opts: { branchId: string | number; accountNumber: string | number; userId: string | number; payoutFrequency: string; chart: InterestChart }
) {
  await insertSchedule(db, {
    branchId: opts.branchId,
    accountNumber: opts.accountNumber,
    payoutFrequency: opts.payoutFrequency,
    rows: scheduleRowsFromChart(opts.chart),
    source: "OPENING",
    userId: opts.userId,
  })
}

/** Reserves periods for a payment voucher; false if any was taken meanwhile. */
export async function reservePeriods(
  db: Db,
  opts: { branchId: string | number; accountNumber: string | number; periodNos: number[]; batchId: number; voucherNo: number }
): Promise<boolean> {
  const res = await db.query(
    `UPDATE deposit_interest_schedule
        SET payment_batch_id = $4, payment_voucher_no = $5, updated_at = NOW()
      WHERE branch_id = $1 AND accountnumber = $2 AND period_no = ANY($3::int[])
        AND payment_status = 'PENDING' AND payment_batch_id IS NULL`,
    [opts.branchId, opts.accountNumber, opts.periodNos, opts.batchId, opts.voucherNo]
  )
  return (res.rowCount ?? 0) === opts.periodNos.length
}

/**
 * Voucher verified (APPROVE). Periods in it are PAID, on the voucher's date; a verified
 * closure in it cancels the deposit's periods still unpaid (closed before they were due).
 */
export async function settleScheduleOnApprove(db: Db, opts: { branchId: string | number; batchId: number }) {
  await db.query(
    `UPDATE deposit_interest_schedule s
        SET payment_status = 'PAID', paid_amount = s.interest_amount, paid_date = gb.business_date, updated_at = NOW()
       FROM gl_batches gb
      WHERE gb.branch_id = s.branch_id AND gb.batch_id = s.payment_batch_id
        AND s.branch_id = $1 AND s.payment_batch_id = $2 AND s.payment_status = 'PENDING'`,
    [opts.branchId, opts.batchId]
  )
  await db.query(
    `UPDATE deposit_interest_schedule s
        SET payment_status = 'CANCELLED', cancelled_date = dt.transaction_date, updated_at = NOW()
       FROM deposit_transactions dt
      WHERE dt.branch_id = s.branch_id AND CAST(dt.accountnumber AS TEXT) = CAST(s.accountnumber AS TEXT)
        AND dt.branch_id = $1 AND dt.gl_batch_id = $2
        AND dt.transaction_type = 'CLOSURE' AND dt.status = 'COMPLETED'
        AND s.payment_status = 'PENDING' AND s.payment_batch_id IS NULL`,
    [opts.branchId, opts.batchId]
  )
}

/**
 * Voucher rejected. Its periods are released (unpaid again). Returns the accounts whose
 * payment was a chart payment, so the caller does not also restore legacy "interest due".
 */
export async function releaseScheduleOnReject(db: Db, opts: { branchId: string | number; batchId: number }): Promise<Set<string>> {
  const { rows } = await db.query(
    `UPDATE deposit_interest_schedule
        SET payment_batch_id = NULL, payment_voucher_no = NULL, updated_at = NOW()
      WHERE branch_id = $1 AND payment_batch_id = $2 AND payment_status = 'PENDING'
      RETURNING accountnumber`,
    [opts.branchId, opts.batchId]
  )
  return new Set(rows.map((r: { accountnumber: string | number }) => String(r.accountnumber)))
}

/** Deposit application rejected: every unpaid period is cancelled. */
export async function cancelSchedule(db: Db, opts: { branchId: string | number; accountNumber: string | number; date: string }) {
  await db.query(
    `UPDATE deposit_interest_schedule
        SET payment_status = 'CANCELLED', cancelled_date = $3, updated_at = NOW()
      WHERE branch_id = $1 AND CAST(accountnumber AS TEXT) = CAST($2 AS TEXT) AND payment_status = 'PENDING'`,
    [opts.branchId, opts.accountNumber, opts.date]
  )
}
