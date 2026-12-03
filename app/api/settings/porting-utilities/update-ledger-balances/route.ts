import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession, type SessionData } from "@/lib/auth/session"
import { toSql } from "@/lib/money"
import {
  deny,
  isBranchId,
  isIsoDate,
  lockDayEndBalances,
  resolveScope,
  scopeLabel,
  scopeParam,
  type Scope,
} from "@/lib/porting/branch-scope"
import {
  calculateLedgerBalances,
  fingerprint,
  summarise,
  toJsonRow,
  type LedgerBalanceParams,
} from "@/lib/porting/ledger-balances"

// Settings → Porting Utilities → Update Ledger Balances
//
// Rebuilds day_end_balances.closing_balance from posted GL transactions for a branch
// scope and date range (calculation rules: lib/porting/ledger-balances.ts).
// day_end_balances has no debit / credit columns, so only closing_balance is written;
// the day's debit and credit totals are shown in the preview.
//
// GET  ?branch=ALL|<id>                      → GL accounts for the optional account filter
// POST { action: "calculate", branch, fromDate, toDate, accountCode? }
//        → preview rows + totals + a fingerprint of the result
// POST { action: "update", branch, fromDate, toDate, accountCode?, fingerprint }
//        → recalculates inside one transaction under the per-branch day_end_balances
//          lock, refuses if the result differs from the confirmed preview, then
//          UPDATEs existing (branch, account, date) rows and INSERTs missing ones.
//          Only dates with transactions are touched; other dates/branches are preserved.
//
// Branch access (admin: ALL or any branch; others: own branch only) is enforced here.

const UTILITY = "UPDATE_LEDGER_BALANCES"

// ── GET: account filter options ──────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return deny(401, "Unauthorized")

  const scope = resolveScope(session, req.nextUrl.searchParams.get("branch"))
  if (scope instanceof NextResponse) return scope

  try {
    const { rows } = await pool.query(
      `SELECT accountcode, MIN(accountname) AS accountname
         FROM chart_of_accounts
        WHERE ($1::bigint IS NULL OR branch_id = $1::bigint)
        GROUP BY accountcode
        ORDER BY accountcode`,
      [scopeParam(scope)]
    )
    return NextResponse.json({
      success: true,
      accounts: rows.map((r) => ({ accountCode: String(r.accountcode), accountName: r.accountname })),
    })
  } catch (error) {
    console.error("Update Ledger Balances GET error:", error)
    return deny(500, "Failed to load GL accounts")
  }
}

// ── POST: calculate / update ─────────────────────────────────────────────────

type Body = {
  action?: unknown
  branch?: unknown
  fromDate?: unknown
  toDate?: unknown
  accountCode?: unknown
  fingerprint?: unknown
}

function parseParams(session: SessionData, body: Body): LedgerBalanceParams | NextResponse {
  const scope = resolveScope(session, body.branch)
  if (scope instanceof NextResponse) return scope

  if (!body.fromDate) return deny(400, "From Date is required")
  if (!body.toDate) return deny(400, "To Date is required")
  if (!isIsoDate(body.fromDate)) return deny(400, "Invalid From Date")
  if (!isIsoDate(body.toDate)) return deny(400, "Invalid To Date")
  // ISO strings compare correctly as text, with no Date/timezone conversion
  if (body.fromDate > body.toDate) return deny(400, "From Date cannot be after To Date")

  let accountCode: string | null = null
  if (body.accountCode !== undefined && body.accountCode !== null && body.accountCode !== "") {
    if (!isBranchId(body.accountCode)) return deny(400, "Invalid GL account")
    accountCode = String(BigInt(String(body.accountCode)))
  }

  return { scope, fromDate: body.fromDate, toDate: body.toDate, accountCode }
}

type AuditEntry = {
  session: SessionData
  params: LedgerBalanceParams
  status: "SUCCESS" | "FAILED" | "REJECTED"
  startedAt: Date
  inserted?: number
  updated?: number
  accounts?: number
  dates?: number
  message?: string
}

// Audit trail: always to the server log; also to porting_utility_log
// (scripts/094_porting_utility_log.sql). Written after the transaction ends so a
// missing audit table can never block or roll back a balance update.
async function audit(e: AuditEntry) {
  const durationMs = Date.now() - e.startedAt.getTime()
  const record = {
    utility: UTILITY,
    userId: e.session.userId,
    userName: e.session.fullName,
    userBranch: e.session.branch,
    branchScope: scopeLabel(e.params.scope),
    fromDate: e.params.fromDate,
    toDate: e.params.toDate,
    accountCode: e.params.accountCode,
    status: e.status,
    inserted: e.inserted ?? 0,
    updated: e.updated ?? 0,
    accounts: e.accounts ?? 0,
    dates: e.dates ?? 0,
    durationMs,
    message: e.message,
  }
  console.info("[porting-audit]", JSON.stringify(record))
  try {
    await pool.query(
      `INSERT INTO porting_utility_log
         (utility, user_id, user_name, user_branch_id, branch_scope, from_date, to_date, account_code,
          status, rows_inserted, rows_updated, accounts_count, dates_count, message, started_at, duration_ms)
       VALUES ($1, $2, $3, $4::bigint, $5, $6::date, $7::date, $8::bigint,
               $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        UTILITY,
        String(e.session.userId),
        e.session.fullName || null,
        isBranchId(e.session.branch) ? String(e.session.branch) : null,
        record.branchScope,
        e.params.fromDate,
        e.params.toDate,
        e.params.accountCode,
        e.status,
        record.inserted,
        record.updated,
        record.accounts,
        record.dates,
        e.message ?? null,
        e.startedAt.toISOString(),
        durationMs,
      ]
    )
  } catch (error) {
    console.warn("[porting-audit] could not write porting_utility_log (run scripts/094_porting_utility_log.sql):", error)
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return deny(401, "Unauthorized")

  let body: Body
  try {
    body = await req.json()
  } catch {
    return deny(400, "Invalid request body")
  }

  const params = parseParams(session, body)
  if (params instanceof NextResponse) return params

  if (body.action === "calculate") return calculate(params)
  if (body.action === "update") return update(session, params, body.fingerprint)
  return deny(400, "Unknown action")
}

async function calculate(params: LedgerBalanceParams) {
  try {
    const rows = await calculateLedgerBalances(pool, params)
    return NextResponse.json({
      success: true,
      branch: scopeLabel(params.scope),
      fromDate: params.fromDate,
      toDate: params.toDate,
      accountCode: params.accountCode,
      summary: summarise(rows),
      fingerprint: fingerprint(params, rows),
      rows: rows.map(toJsonRow),
    })
  } catch (error) {
    console.error("Update Ledger Balances calculate error:", error)
    return deny(500, "Failed to calculate ledger balances")
  }
}

async function update(session: SessionData, params: LedgerBalanceParams, expected: unknown) {
  const startedAt = new Date()
  if (typeof expected !== "string" || !expected) {
    return deny(400, "Calculate the balances and review the preview before updating")
  }

  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    // Lock the branches in scope before recalculating, so the figures written are the
    // ones computed under the lock (no concurrent porting write can slip in between).
    const branchIds = await branchesInScope(client, params.scope)
    await lockDayEndBalances(client, branchIds)

    const rows = await calculateLedgerBalances(client, params)
    if (fingerprint(params, rows) !== expected) {
      await client.query("ROLLBACK")
      const message =
        "The transactions or stored balances changed after the preview was calculated. Calculate again and review before updating."
      await audit({ session, params, status: "REJECTED", startedAt, message })
      return NextResponse.json({ error: message, stale: true }, { status: 409 })
    }

    const summary = summarise(rows)
    if (rows.length === 0) {
      await client.query("ROLLBACK")
      await audit({ session, params, status: "SUCCESS", startedAt, message: "No transactions in range" })
      return NextResponse.json({ success: true, inserted: 0, updated: 0, summary })
    }

    const b = rows.map((r) => r.branchId)
    const a = rows.map((r) => r.accountCode)
    const d = rows.map((r) => r.txnDate)
    const bal = rows.map((r) => toSql(r.closingBalance))

    // 1. UPDATE rows that already exist for (branch, account, transaction date).
    const updated = await client.query(
      `UPDATE day_end_balances x
          SET closing_balance = u.bal
         FROM unnest($1::bigint[], $2::bigint[], $3::date[], $4::numeric[]) AS u(branch_id, code, d, bal)
        WHERE x.branch_id     = u.branch_id
          AND x.accountcode   = u.code
          AND x.business_date = u.d
        RETURNING x.branch_id, x.accountcode, x.business_date`,
      [b, a, d, bal]
    )

    // 2. INSERT rows for (branch, account, transaction date) with no record yet.
    const inserted = await client.query(
      `INSERT INTO day_end_balances (branch_id, accountcode, business_date, closing_balance)
       SELECT u.branch_id, u.code, u.d, u.bal
         FROM unnest($1::bigint[], $2::bigint[], $3::date[], $4::numeric[]) AS u(branch_id, code, d, bal)
        WHERE NOT EXISTS (
          SELECT 1 FROM day_end_balances x
           WHERE x.branch_id     = u.branch_id
             AND x.accountcode   = u.code
             AND x.business_date = u.d
        )
       RETURNING branch_id`,
      [b, a, d, bal]
    )

    await client.query("COMMIT")

    const updatedCount = new Set(updated.rows.map((r) => `${r.branch_id}:${r.accountcode}:${r.business_date}`)).size
    const insertedCount = inserted.rowCount ?? 0
    await audit({
      session,
      params,
      status: "SUCCESS",
      startedAt,
      inserted: insertedCount,
      updated: updatedCount,
      accounts: summary.accounts,
      dates: summary.transactionDates,
    })

    return NextResponse.json({
      success: true,
      inserted: insertedCount,
      updated: updatedCount,
      summary,
      durationMs: Date.now() - startedAt.getTime(),
    })
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    console.error("Update Ledger Balances update error:", error)
    await audit({
      session,
      params,
      status: "FAILED",
      startedAt,
      message: error instanceof Error ? error.message : String(error),
    })
    return deny(500, "Failed to update ledger balances. No changes were saved.")
  } finally {
    client.release()
  }
}

async function branchesInScope(client: { query: typeof pool.query }, scope: Scope): Promise<string[]> {
  if (!scope.all) return [scope.branchId]
  const { rows } = await client.query(
    `SELECT branch_id FROM chart_of_accounts GROUP BY branch_id
     UNION
     SELECT branch_id FROM gl_batch_lines GROUP BY branch_id`
  )
  return rows.map((r) => String(r.branch_id))
}
