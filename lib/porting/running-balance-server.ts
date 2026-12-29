import "server-only"
import { createHash } from "crypto"
import { sum, toPaise, toRupees, toSql, type Paise } from "@/lib/money"
import { VERIFIED_VOUCHER_STATUSES } from "@/lib/voucher-verification"
import { scopeParam, type Scope } from "./branch-scope"
import {
  accountKey,
  calculateRunningBalances,
  type RunningBalanceModule,
  type RunningBalanceRow,
  type RunningBalanceTxn,
} from "./running-balance"

// Database side of Update Running Balance (rules: ./running-balance.ts).
// Table and column names come only from RUNNING_BALANCE_MODULES.

type DbRow = Record<string, string | null>
type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: DbRow[]; rowCount: number | null }> }

export type RunningBalanceParams = { module: RunningBalanceModule; scope: Scope; fromDate: string; toDate: string }

export type RunningBalanceResult = {
  rows: RunningBalanceRow[]
  /** Accounts the module has in the selected branch(es), with or without transactions */
  moduleAccounts: number
  /** Rows in the range left alone because their account is not one of the module's accounts */
  unknownAccount: number
  /** Rows in the range left alone because their voucher is pending or rejected */
  notVerified: number
  /** Rows in the range left alone because no voucher was found for them */
  noVoucher: number
  /** Accounts with verified transactions after To Date, whose later balances stay as they are */
  accountsWithLater: number
  /** Accounts whose opening was worked back from their first row */
  accountsWithDerivedOpening: number
}

const VERIFIED = [...VERIFIED_VOUCHER_STATUSES]

/** The status that decides whether row `t` is verified; the links match each module's own list screen. */
function statusSql(m: RunningBalanceModule): string {
  if (m.verifiedBy === "ROW_STATUS") return "UPPER(TRIM(t.status))"
  const link = {
    GL_BATCH_ID: "g.batch_id = t.gl_batch_id",
    REFERENCE_NO:
      "g.batch_id = CASE WHEN TRIM(t.reference_no) ~ '^[0-9]{1,18}$' THEN TRIM(t.reference_no)::bigint END",
    // income_transactions has no batch id: voucher numbers are unique per branch and date
    VOUCHER_NO: "g.voucher_id = t.voucher_no AND g.business_date = t.transaction_date",
  }[m.verifiedBy]
  return `(SELECT UPPER(TRIM(g.status)) FROM gl_batches g WHERE g.branch_id = t.branch_id AND ${link} LIMIT 1)`
}

/** Set `lock` inside the update transaction, so the rows can't change before they are written. */
export async function loadRunningBalances(
  client: Queryable,
  p: RunningBalanceParams,
  lock = false
): Promise<RunningBalanceResult> {
  const m = p.module
  const acc = `t.${m.accountColumn}`
  const type = m.neutralTypes ? "t.transaction_type" : "NULL::text"

  const { rows: accountRows } = await client.query(
    `SELECT t.branch_id::text AS branch_id, ${acc}::text AS account_number
       FROM ${m.accountsTable} t
      WHERE ($1::bigint IS NULL OR t.branch_id = $1::bigint)`,
    [scopeParam(p.scope)]
  )
  const moduleAccounts = new Set(accountRows.map((r) => accountKey(String(r.branch_id), String(r.account_number))))

  const { rows: inRange } = await client.query(
    `SELECT t.id::text AS id, t.branch_id::text AS branch_id, ${acc}::text AS account_number,
            TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS txn_date, ${type} AS txn_type,
            t.debit_amount, t.credit_amount, t.running_balance, ${statusSql(m)} AS status
       FROM ${m.table} t
      WHERE ($1::bigint IS NULL OR t.branch_id = $1::bigint)
        AND t.transaction_date BETWEEN $2::date AND $3::date
      ORDER BY t.branch_id, ${acc}, t.transaction_date, t.created_at, t.id
      ${lock ? "FOR UPDATE OF t" : ""}`,
    [scopeParam(p.scope), p.fromDate, p.toDate]
  )

  const txns: RunningBalanceTxn[] = []
  let noVoucher = 0
  let unknownAccount = 0
  for (const r of inRange) {
    if (!moduleAccounts.has(accountKey(String(r.branch_id), String(r.account_number)))) {
      unknownAccount++
      continue
    }
    if (!r.status) noVoucher++
    if (!r.status || !(VERIFIED as string[]).includes(r.status)) continue
    txns.push({
      id: String(r.id),
      branchId: String(r.branch_id),
      accountNumber: String(r.account_number),
      date: String(r.txn_date),
      type: r.txn_type,
      debit: toPaise(r.debit_amount),
      credit: toPaise(r.credit_amount),
      stored: r.running_balance === null ? null : toPaise(r.running_balance),
    })
  }

  const accounts = new Map(txns.map((t) => [accountKey(t.branchId, t.accountNumber), t]))
  const openings = new Map<string, Paise>()
  let accountsWithLater = 0

  if (accounts.size > 0) {
    const pairs = [[...accounts.values()].map((t) => t.branchId), [...accounts.values()].map((t) => t.accountNumber)]
    const inAccounts = `JOIN unnest($1::bigint[], $2::text[]) AS a(branch_id, account_number)
                          ON a.branch_id = t.branch_id AND a.account_number = ${acc}::text`

    const { rows: before } = await client.query(
      `SELECT DISTINCT ON (t.branch_id, ${acc})
              t.branch_id::text AS branch_id, ${acc}::text AS account_number, t.running_balance
         FROM ${m.table} t
         ${inAccounts}
        WHERE t.transaction_date < $3::date AND t.running_balance IS NOT NULL
          AND ${statusSql(m)} = ANY($4::text[])
        ORDER BY t.branch_id, ${acc}, t.transaction_date DESC, t.created_at DESC, t.id DESC`,
      [...pairs, p.fromDate, VERIFIED]
    )
    for (const r of before) {
      openings.set(accountKey(String(r.branch_id), String(r.account_number)), toPaise(r.running_balance))
    }

    const { rows: later } = await client.query(
      `SELECT COUNT(DISTINCT (t.branch_id, ${acc}))::text AS accounts
         FROM ${m.table} t
         ${inAccounts}
        WHERE t.transaction_date > $3::date AND ${statusSql(m)} = ANY($4::text[])`,
      [...pairs, p.toDate, VERIFIED]
    )
    accountsWithLater = Number(later[0]?.accounts ?? 0)
  }

  return {
    rows: calculateRunningBalances(m, txns, openings),
    moduleAccounts: moduleAccounts.size,
    unknownAccount,
    notVerified: inRange.length - txns.length - noVoucher - unknownAccount,
    noVoucher,
    accountsWithLater,
    accountsWithDerivedOpening: accounts.size - openings.size,
  }
}

/** Writes the changed balances. Throws (so the caller rolls back) unless every row was updated. */
export async function writeRunningBalances(client: Queryable, m: RunningBalanceModule, rows: RunningBalanceRow[]) {
  const changed = rows.filter((r) => r.changed)
  if (changed.length === 0) return 0
  const { rowCount } = await client.query(
    `UPDATE ${m.table} t
        SET running_balance = u.bal
       FROM unnest($1::text[], $2::bigint[], $3::numeric[]) AS u(id, branch_id, bal)
      WHERE t.id::text = u.id AND t.branch_id = u.branch_id`,
    [changed.map((r) => r.id), changed.map((r) => r.branchId), changed.map((r) => toSql(r.calculated))]
  )
  if (rowCount !== changed.length) throw new Error(`Expected to update ${changed.length} rows, updated ${rowCount}`)
  return changed.length
}

/** Identifies one calculated result, so the update can refuse if it no longer matches the preview. */
export function fingerprint(p: RunningBalanceParams, rows: RunningBalanceRow[]): string {
  const h = createHash("sha256")
  h.update(JSON.stringify([p.module.id, p.scope, p.fromDate, p.toDate]))
  for (const r of rows) h.update(`|${r.branchId}:${r.id}:${r.stored}:${r.calculated}`)
  return h.digest("hex")
}

export function summarise(result: RunningBalanceResult) {
  const { rows, ...counts } = result
  const changed = rows.filter((r) => r.changed)
  const accountsOf = (list: RunningBalanceRow[]) => new Set(list.map((r) => accountKey(r.branchId, r.accountNumber))).size
  return {
    ...counts,
    transactions: rows.length,
    accounts: accountsOf(rows),
    dates: new Set(rows.map((r) => r.date)).size,
    toUpdate: changed.length,
    accountsToUpdate: accountsOf(changed),
    unchanged: rows.length - changed.length,
    totalDebit: toRupees(sum(rows.map((r) => r.debit))),
    totalCredit: toRupees(sum(rows.map((r) => r.credit))),
  }
}

export const toJsonRow = (r: RunningBalanceRow) => ({
  id: r.id,
  branchId: r.branchId,
  accountNumber: r.accountNumber,
  date: r.date,
  debit: toRupees(r.debit),
  credit: toRupees(r.credit),
  opening: toRupees(r.opening),
  stored: r.stored === null ? null : toRupees(r.stored),
  calculated: toRupees(r.calculated),
})

export type RunningBalanceSummary = ReturnType<typeof summarise>
export type RunningBalanceJsonRow = ReturnType<typeof toJsonRow>
