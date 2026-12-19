import "server-only"
import { createHash } from "crypto"
import { sum, toPaise, toRupees, type Paise } from "@/lib/money"
import { scopeParam, type Scope } from "./branch-scope"

// Rebuilds day_end_balances closing balances from posted GL transactions.
//
// Source and conventions are the ones the ledger / Day Book already use:
//   • Transactions:   gl_batch_lines joined to gl_batches on (branch_id, batch_id)
//   • Date:           gl_batches.business_date (the voucher's business date)
//   • Counted:        passed vouchers only — status COMPLETED / APPROVED / PASSED / POSTED
//                     (same list as the Day Book; PENDING and REJECTED are ignored)
//   • Sign:           balance = debit − credit, as voucher verification posts to
//                     chart_of_accounts.accountbalance and day_end_balances stores it
//
// For every (branch, account) with transactions in [from, to]:
//   opening  = latest day_end_balances row dated before `from` (e.g. the ported
//              opening balance from Update Openings, or an earlier run of this utility)
//              + passed transactions after that row's date and before `from`.
//              With no stored row, opening = all passed transactions before `from`
//              (exactly the Day Book's opening).
//   closing(d) = opening + Σ (debit − credit) for transaction dates ≤ d within the range,
//              i.e. each date carries forward the previous date's closing.
// A transaction is counted either in the stored row or in the sum after it — never both.
// Rows are produced only for dates on which the account has transactions.

export const PASSED_STATUSES = ["COMPLETED", "APPROVED", "PASSED", "POSTED"]

export type LedgerBalanceRow = {
  branchId: string
  branchName: string
  accountCode: string
  accountName: string
  inChartOfAccounts: boolean
  txnDate: string // YYYY-MM-DD
  debit: Paise
  credit: Paise
  openingBalance: Paise // balance carried into the range for this account
  openingFrom: string | null // date of the stored balance the opening started from
  closingBalance: Paise
  existingBalance: Paise | null // what day_end_balances holds for this date today
}

export type LedgerBalanceParams = { scope: Scope; fromDate: string; toDate: string; accountCode: string | null }

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }

export async function calculateLedgerBalances(client: Queryable, p: LedgerBalanceParams): Promise<LedgerBalanceRow[]> {
  const { rows } = await client.query(
    `WITH lines AS (
       SELECT gbl.branch_id, gbl.accountcode, gb.business_date::date AS d,
              SUM(COALESCE(gbl.debit_amount, 0))  AS dr,
              SUM(COALESCE(gbl.credit_amount, 0)) AS cr
         FROM gl_batch_lines gbl
         JOIN gl_batches gb
           ON gb.branch_id = gbl.branch_id AND gb.batch_id = gbl.batch_id
        WHERE ($1::bigint IS NULL OR gbl.branch_id = $1::bigint)
          AND ($4::bigint IS NULL OR gbl.accountcode = $4::bigint)
          AND UPPER(TRIM(gb.status)) = ANY($5::text[])
          AND gb.business_date::date <= $3::date
        GROUP BY gbl.branch_id, gbl.accountcode, gb.business_date::date
     ),
     in_range AS (
       SELECT DISTINCT branch_id, accountcode FROM lines WHERE d >= $2::date
     ),
     stored AS (
       SELECT branch_id, accountcode, business_date, SUM(closing_balance) AS closing_balance
         FROM day_end_balances
        WHERE ($1::bigint IS NULL OR branch_id = $1::bigint)
          AND ($4::bigint IS NULL OR accountcode = $4::bigint)
          AND business_date <= $3::date
        GROUP BY branch_id, accountcode, business_date
     ),
     anchor AS (
       SELECT DISTINCT ON (s.branch_id, s.accountcode)
              s.branch_id, s.accountcode, s.business_date AS anchor_date, s.closing_balance AS anchor_balance
         FROM stored s
         JOIN in_range r ON r.branch_id = s.branch_id AND r.accountcode = s.accountcode
        WHERE s.business_date < $2::date
        ORDER BY s.branch_id, s.accountcode, s.business_date DESC
     ),
     opening AS (
       SELECT r.branch_id, r.accountcode, a.anchor_date,
              COALESCE(a.anchor_balance, 0) + COALESCE(SUM(l.dr - l.cr), 0) AS opening_balance
         FROM in_range r
         LEFT JOIN anchor a
           ON a.branch_id = r.branch_id AND a.accountcode = r.accountcode
         LEFT JOIN lines l
           ON l.branch_id = r.branch_id AND l.accountcode = r.accountcode
          AND l.d < $2::date
          AND (a.anchor_date IS NULL OR l.d > a.anchor_date)
        GROUP BY r.branch_id, r.accountcode, a.anchor_date, a.anchor_balance
     )
     SELECT l.branch_id,
            l.accountcode,
            to_char(l.d, 'YYYY-MM-DD')           AS txn_date,
            l.dr,
            l.cr,
            o.opening_balance,
            to_char(o.anchor_date, 'YYYY-MM-DD') AS anchor_date,
            o.opening_balance + SUM(l.dr - l.cr) OVER (
              PARTITION BY l.branch_id, l.accountcode ORDER BY l.d ROWS UNBOUNDED PRECEDING
            )                                    AS closing_balance,
            s.closing_balance                    AS existing_balance,
            coa.accountname,
            (coa.accountcode IS NOT NULL)        AS in_coa,
            bp.branch_name
       FROM lines l
       JOIN opening o
         ON o.branch_id = l.branch_id AND o.accountcode = l.accountcode
       LEFT JOIN stored s
         ON s.branch_id = l.branch_id AND s.accountcode = l.accountcode AND s.business_date = l.d
       LEFT JOIN chart_of_accounts coa
         ON coa.branch_id = l.branch_id AND coa.accountcode = l.accountcode
       LEFT JOIN branchparameters bp
         ON bp.branch_id::bigint = l.branch_id
      WHERE l.d >= $2::date
      ORDER BY l.branch_id, l.accountcode, l.d`,
    [scopeParam(p.scope), p.fromDate, p.toDate, p.accountCode, PASSED_STATUSES]
  )

  return rows.map((r) => ({
    branchId: String(r.branch_id),
    branchName: r.branch_name || `Branch ${r.branch_id}`,
    accountCode: String(r.accountcode),
    accountName: r.accountname || "(not in chart of accounts)",
    inChartOfAccounts: !!r.in_coa,
    txnDate: r.txn_date,
    debit: toPaise(r.dr),
    credit: toPaise(r.cr),
    openingBalance: toPaise(r.opening_balance),
    openingFrom: r.anchor_date || null,
    closingBalance: toPaise(r.closing_balance),
    existingBalance: r.existing_balance === null ? null : toPaise(r.existing_balance),
  }))
}

/**
 * Identifies one calculated result. The update step recalculates inside its transaction
 * and refuses to write if this no longer matches the preview the user confirmed (e.g. a
 * voucher was passed, or another user updated balances, in between).
 */
export function fingerprint(p: LedgerBalanceParams, rows: LedgerBalanceRow[]): string {
  const h = createHash("sha256")
  h.update(JSON.stringify([p.scope, p.fromDate, p.toDate, p.accountCode]))
  for (const r of rows) h.update(`|${r.branchId}:${r.accountCode}:${r.txnDate}:${r.closingBalance}:${r.existingBalance}`)
  return h.digest("hex")
}

export function summarise(rows: LedgerBalanceRow[]) {
  const accounts = new Set(rows.map((r) => `${r.branchId}:${r.accountCode}`))
  const dates = new Set(rows.map((r) => r.txnDate))
  const branches = new Set(rows.map((r) => r.branchId))
  const toUpdate = rows.filter((r) => r.existingBalance !== null).length
  return {
    records: rows.length,
    accounts: accounts.size,
    transactionDates: dates.size,
    branches: branches.size,
    toInsert: rows.length - toUpdate,
    toUpdate,
    unchanged: rows.filter((r) => r.existingBalance !== null && r.existingBalance === r.closingBalance).length,
    totalDebit: toRupees(sum(rows.map((r) => r.debit))),
    totalCredit: toRupees(sum(rows.map((r) => r.credit))),
  }
}

export function toJsonRow(r: LedgerBalanceRow) {
  return {
    branchId: r.branchId,
    branchName: r.branchName,
    accountCode: r.accountCode,
    accountName: r.accountName,
    inChartOfAccounts: r.inChartOfAccounts,
    txnDate: r.txnDate,
    debit: toRupees(r.debit),
    credit: toRupees(r.credit),
    openingBalance: toRupees(r.openingBalance),
    openingFrom: r.openingFrom,
    closingBalance: toRupees(r.closingBalance),
    existingBalance: r.existingBalance === null ? null : toRupees(r.existingBalance),
    action: r.existingBalance === null ? "INSERT" : "UPDATE",
  }
}
