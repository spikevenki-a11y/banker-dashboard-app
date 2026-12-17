import "server-only"
import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession, type SessionData } from "@/lib/auth/session"
import { CLAUDE_BOT_PERMISSIONS, type ClaudeBotAbility, type ClaudeBotAccess } from "./types"

// Claude Bot permissions, read live from users + role_permissions on every request
// (a role change or deactivation applies at once). Admin has every permission, as with
// requirePermission() in lib/auth/require-role.ts. Fails closed. Independent of the
// Report Bot's permissions, which this module never reads or changes.

const NONE: ClaudeBotAccess = {
  view: false,
  start: false,
  send: false,
  upload: false,
  history: false,
  delete: false,
  settings: false,
}

export async function loadClaudeBotAccess(userId: string): Promise<{ access: ClaudeBotAccess; role: string } | null> {
  const codes = Object.values(CLAUDE_BOT_PERMISSIONS)
  const { rows } = await pool.query<{ role: string; granted: string[] | null }>(
    `SELECT usr.role,
            ARRAY(SELECT rp.permission_code FROM role_permissions rp
                  WHERE rp.role = usr.role AND rp.permission_code = ANY($2::text[])) AS granted
     FROM users usr
     WHERE usr.id = $1 AND usr.is_active = true`,
    [userId, codes],
  )
  const row = rows[0]
  if (!row) return null
  const isAdmin = row.role === "admin"
  const granted = new Set(row.granted ?? [])
  const access = { ...NONE }
  for (const [ability, code] of Object.entries(CLAUDE_BOT_PERMISSIONS) as [ClaudeBotAbility, string][]) {
    access[ability] = isAdmin || granted.has(code)
  }
  // Nothing in the module is usable without the page itself
  if (!access.view) return { access: { ...NONE }, role: row.role }
  return { access, role: row.role }
}

export type ClaudeBotAuth = { session: SessionData; access: ClaudeBotAccess; role: string }

/**
 * The route's guard: logged in, active, and every listed permission granted.
 * Returns the session and the user's full Claude Bot access, or a 401/403/500 response.
 */
export async function requireClaudeBot(...abilities: ClaudeBotAbility[]): Promise<ClaudeBotAuth | NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const found = await loadClaudeBotAccess(session.userId)
    if (!found) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    const needed: ClaudeBotAbility[] = ["view", ...abilities]
    if (!needed.every((a) => found.access[a])) {
      return NextResponse.json({ error: "You do not have permission for this Claude Bot action." }, { status: 403 })
    }
    return { session, access: found.access, role: found.role }
  } catch (error) {
    console.error("[claude-bot] permission check failed:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
