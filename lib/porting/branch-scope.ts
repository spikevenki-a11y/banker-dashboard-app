import "server-only"
import { NextResponse } from "next/server"
import type { SessionData } from "@/lib/auth/session"

// Branch scope shared by the Settings → Porting Utilities APIs. Enforced on the server,
// whatever the page sends:
//   admin       → "ALL" (every branch) or any single branch
//   other roles → only their own session branch; anything else is refused with 403

export const ALL_BRANCHES = "ALL"

export type Scope = { all: true } | { all: false; branchId: string }

export const isBranchId = (v: unknown): v is string | number =>
  v !== null && v !== undefined && /^\d+$/.test(String(v).trim())

export function deny(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

/** Resolves the branch the caller asked for against what their role allows. */
export function resolveScope(session: SessionData, requested: unknown): Scope | NextResponse {
  const own = String(session.branch ?? "").trim()
  const isAdmin = session.role === "admin"
  const req = requested === undefined || requested === null ? "" : String(requested).trim()

  if (req === "") return deny(400, "Branch is required")

  if (!isAdmin) {
    if (!isBranchId(own)) return deny(403, "Your user has no branch assigned")
    if (req !== own) return deny(403, "You can only work with your own branch")
    return { all: false, branchId: own }
  }

  if (req.toUpperCase() === ALL_BRANCHES) return { all: true }
  if (!isBranchId(req)) return deny(400, "Invalid branch")
  return { all: false, branchId: String(BigInt(req)) }
}

/** SQL parameter for "branch_id = $n OR all branches": null means every branch. */
export const scopeParam = (scope: Scope) => (scope.all ? null : scope.branchId)

export const scopeLabel = (scope: Scope) => (scope.all ? ALL_BRANCHES : scope.branchId)

type Queryable = { query: (text: string, values?: unknown[]) => Promise<unknown> }

/**
 * Serialises every porting write to day_end_balances per branch, so two saves touching
 * the same branch (Update Openings, Update Ledger Balances, or two of either) can't
 * interleave and create duplicates. Must run inside a transaction; the locks are
 * released on COMMIT/ROLLBACK. Taken in branch order so overlapping multi-branch
 * saves can't deadlock.
 */
export async function lockDayEndBalances(client: Queryable, branchIds: string[]) {
  for (const b of [...new Set(branchIds)].sort()) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('porting:day-end-balances'), hashtext($1::text))`, [b])
  }
}

/** "YYYY-MM-DD" that is a real calendar date (checked in UTC, so no timezone shift). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}
