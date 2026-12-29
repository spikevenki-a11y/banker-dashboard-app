import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import pool from "@/lib/connection/db"
import { getSession, type SessionData } from "@/lib/auth/session"
import { deny, isBranchId, isIsoDate, resolveScope, scopeLabel } from "@/lib/porting/branch-scope"
import { findRunningBalanceModule } from "@/lib/porting/running-balance"
import {
  fingerprint,
  loadRunningBalances,
  summarise,
  toJsonRow,
  writeRunningBalances,
  type RunningBalanceParams,
  type RunningBalanceSummary,
} from "@/lib/porting/running-balance-server"

// Settings → Porting Utilities → Update Running Balance
//
// Recalculates running_balance in one module's transaction table for a date range
// (rules: lib/porting/running-balance.ts). Nothing else is written: amounts, vouchers,
// GL and account balances stay as they are.
//
// POST { action: "calculate", module, branch, fromDate, toDate }
//        → rows whose balance would change + summary + a fingerprint of the result
// POST { action: "update", …same, fingerprint }
//        → recalculates with the rows locked, refuses (409) if the result differs from the
//          preview, then writes the balances and the audit row in the same transaction
//
// Access: same as the other porting utilities — any signed-in user for their own branch,
// admin for any branch (resolveScope). To make it admin only, use requireRole("admin").

const UTILITY = "UPDATE_RUNNING_BALANCE"
const PREVIEW_LIMIT = 5000

const Body = z.object({
  action: z.enum(["calculate", "update"], { message: "Unknown action" }),
  module: z.string({ message: "Module is required" }).min(1, "Module is required"),
  branch: z.union([z.string(), z.number()], { message: "Branch is required" }),
  fromDate: z.string({ message: "From Date is required" }).refine(isIsoDate, "Invalid From Date"),
  toDate: z.string({ message: "To Date is required" }).refine(isIsoDate, "Invalid To Date"),
  fingerprint: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return deny(401, "Unauthorized")

  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return deny(400, parsed.error.issues[0]?.message || "Invalid request body")
  const body = parsed.data

  const selectedModule = findRunningBalanceModule(body.module)
  if (!selectedModule) return deny(400, "Unknown module")
  // ISO strings compare correctly as text
  if (body.fromDate > body.toDate) return deny(400, "From Date cannot be after To Date")
  const scope = resolveScope(session, body.branch)
  if (scope instanceof NextResponse) return scope

  const params: RunningBalanceParams = { module: selectedModule, scope, fromDate: body.fromDate, toDate: body.toDate }
  if (body.action === "calculate") return calculate(params)
  if (!body.fingerprint) return deny(400, "Calculate the balances and review the preview before updating")
  return update(session, params, body.fingerprint)
}

async function calculate(params: RunningBalanceParams) {
  try {
    const result = await loadRunningBalances(pool, params)
    const changed = result.rows.filter((r) => r.changed)
    return NextResponse.json({
      success: true,
      summary: summarise(result),
      fingerprint: fingerprint(params, result.rows),
      rows: changed.slice(0, PREVIEW_LIMIT).map(toJsonRow),
    })
  } catch (error) {
    console.error("Update Running Balance calculate error:", error)
    return deny(500, "Failed to calculate running balances")
  }
}

async function update(session: SessionData, params: RunningBalanceParams, expected: string) {
  const startedAt = new Date()
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    await client.query("SET LOCAL lock_timeout = '15s'")
    // One run per module at a time
    await client.query("SELECT pg_advisory_xact_lock(hashtext('porting:running-balance'), hashtext($1::text))", [params.module.id])

    const result = await loadRunningBalances(client, params, true)
    if (fingerprint(params, result.rows) !== expected) {
      await client.query("ROLLBACK")
      const message = "The transactions changed after the preview was calculated. Calculate again and review before updating."
      await auditFailure(session, params, "REJECTED", startedAt, message)
      return NextResponse.json({ error: message, code: "STALE_PREVIEW" }, { status: 409 })
    }

    const summary = summarise(result)
    const updated = await writeRunningBalances(client, params.module, result.rows)
    await writeAudit(client, session, params, "SUCCESS", startedAt, null, summary)
    await client.query("COMMIT")

    return NextResponse.json({ success: true, updated, summary })
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    console.error("Update Running Balance update error:", error)
    const code = (error as { code?: string } | null)?.code
    await auditFailure(session, params, "FAILED", startedAt, error instanceof Error ? error.message : String(error))
    if (code === "55P03") {
      return deny(409, "Another user is working on these transactions. No changes were saved. Please try again.")
    }
    if (code === "42P01") {
      return deny(503, "A required table (such as porting_utility_log, script 094) is missing. No changes were saved. Please contact the administrator.")
    }
    return deny(500, "Failed to update running balances. No changes were saved.")
  } finally {
    client.release()
  }
}

type Status = "SUCCESS" | "FAILED" | "REJECTED"

async function writeAudit(
  db: { query: (text: string, values?: unknown[]) => Promise<unknown> },
  session: SessionData,
  p: RunningBalanceParams,
  status: Status,
  startedAt: Date,
  message: string | null,
  summary?: RunningBalanceSummary
) {
  await db.query(
    `INSERT INTO porting_utility_log
       (utility, user_id, user_name, user_branch_id, branch_scope, from_date, to_date,
        status, rows_updated, accounts_count, dates_count, message, started_at, duration_ms)
     VALUES ($1, $2, $3, $4::bigint, $5, $6::date, $7::date, $8, $9, $10, $11, $12, $13, $14)`,
    [
      UTILITY,
      String(session.userId),
      session.fullName || null,
      isBranchId(session.branch) ? String(session.branch) : null,
      scopeLabel(p.scope),
      p.fromDate,
      p.toDate,
      status,
      summary?.toUpdate ?? 0,
      summary?.accountsToUpdate ?? 0,
      summary?.dates ?? 0,
      `Module: ${p.module.label}${message ? ` — ${message}` : ""}`,
      startedAt.toISOString(),
      Date.now() - startedAt.getTime(),
    ]
  )
}

/** Nothing was saved, so a failure to log it is only reported to the server log. */
async function auditFailure(session: SessionData, p: RunningBalanceParams, status: Status, startedAt: Date, message: string) {
  try {
    await writeAudit(pool, session, p, status, startedAt, message)
  } catch (error) {
    console.error("Update Running Balance: could not write porting_utility_log:", error)
  }
}
