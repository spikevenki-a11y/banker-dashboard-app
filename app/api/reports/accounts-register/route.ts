import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildRegister, isRegisterModule, REGISTER_MODULES } from "@/lib/reports/accounts-register"
import { loadRegisterAccounts } from "@/lib/reports/accounts-register-sources"

/**
 * GET /api/reports/accounts-register?module=membership|savings|term-deposit|loans|locker&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Accounts Opened and Closed Register (Proforma 23) of one module, for the signed-in user's
 * branch only (the branch comes from the session, never from the request — the same rule as
 * every other report; role access to /api/reports/** is enforced by the proxy). Read-only.
 * See lib/reports/accounts-register.ts (calculation) and accounts-register-sources.ts (data).
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  if (!branchId) return NextResponse.json({ error: "No branch is selected for this session" }, { status: 400 })

  const sp = req.nextUrl.searchParams
  const module = sp.get("module") || ""
  const from = sp.get("from") || ""
  const to = sp.get("to") || ""
  if (!isRegisterModule(module)) return NextResponse.json({ error: "Unknown module" }, { status: 400 })
  if (!validDate(from) || !validDate(to)) {
    return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
  }
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })

  try {
    const [accounts, branch, user] = await Promise.all([
      loadRegisterAccounts((sql, params) => pool.query(sql, params), module, branchId, from, to),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])
    const report = buildRegister(module, accounts, from, to)
    const str = (v: unknown) => (v == null ? "" : String(v).trim())

    return NextResponse.json({
      success: true,
      ...report,
      from,
      to,
      // The society the register is for: the branch master's name (as on every printed register)
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
    })
  } catch (error) {
    console.error("[reports/accounts-register]", module, error)
    return NextResponse.json({ error: `Failed to load the ${REGISTER_MODULES[module].name} Accounts Opened and Closed Register` }, { status: 500 })
  }
}
