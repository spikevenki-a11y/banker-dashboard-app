import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import {
  MAX_QUICK_ACTIONS,
  defaultQuickActionIds,
  sameQuickActionIds,
  sanitizeQuickActionIds,
} from "@/lib/quick-actions"

// The signed-in user's Dashboard → Quick Actions (table user_quick_actions, scripts/090).
//   GET    → { ids, isDefault } — the actions to show, already limited to what the user may use
//   PUT    { ids } → saves the selection (unknown, unauthorised and duplicate ids are dropped)
//   DELETE → Reset to Default (removes the saved selection)

/** The user's current role, read from the database so role changes apply straight away. */
async function currentUser() {
  const session = await getSession()
  if (!session) return null
  const { rows } = await pool.query(`SELECT id, role FROM users WHERE id = $1 AND is_active = true`, [session.userId])
  return rows[0] ? { id: String(rows[0].id), role: String(rows[0].role ?? "") } : null
}

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 })

export async function GET() {
  try {
    const user = await currentUser()
    if (!user) return unauthorized()

    const { rows } = await pool.query(`SELECT action_ids FROM user_quick_actions WHERE user_id = $1`, [user.id])
    if (!rows[0]) return NextResponse.json({ success: true, ids: defaultQuickActionIds(user.role), isDefault: true })

    // Saved ids the user may no longer use (or that were removed from the catalog) are skipped
    return NextResponse.json({ success: true, ids: sanitizeQuickActionIds(rows[0].action_ids, user.role), isDefault: false })
  } catch (error) {
    console.error("Quick actions GET error:", error)
    return NextResponse.json({ error: "Failed to load quick actions" }, { status: 500 })
  }
}

export async function PUT(req: Request) {
  try {
    const user = await currentUser()
    if (!user) return unauthorized()

    const body = await req.json().catch(() => null)
    if (!body || !Array.isArray(body.ids)) {
      return NextResponse.json({ error: "Send the selected quick actions as ids: string[]" }, { status: 400 })
    }
    if (body.ids.length > 100) return NextResponse.json({ error: "Too many quick actions" }, { status: 400 })

    const ids = sanitizeQuickActionIds(body.ids, user.role)
    if (ids.length === 0) return NextResponse.json({ error: "Select at least one quick action" }, { status: 400 })
    const requested = new Set(body.ids.filter((x: unknown) => typeof x === "string")).size
    if (requested > MAX_QUICK_ACTIONS) {
      return NextResponse.json({ error: `You can select up to ${MAX_QUICK_ACTIONS} quick actions` }, { status: 400 })
    }

    // Saving exactly the defaults = following the defaults (so future default changes apply)
    if (sameQuickActionIds(ids, defaultQuickActionIds(user.role))) {
      await pool.query(`DELETE FROM user_quick_actions WHERE user_id = $1`, [user.id])
      return NextResponse.json({ success: true, ids, isDefault: true })
    }

    await pool.query(
      `INSERT INTO user_quick_actions (user_id, action_ids, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET action_ids = EXCLUDED.action_ids, updated_at = now()`,
      [user.id, ids]
    )
    return NextResponse.json({ success: true, ids, isDefault: false })
  } catch (error) {
    console.error("Quick actions PUT error:", error)
    return NextResponse.json({ error: "Failed to save quick actions" }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const user = await currentUser()
    if (!user) return unauthorized()
    await pool.query(`DELETE FROM user_quick_actions WHERE user_id = $1`, [user.id])
    return NextResponse.json({ success: true, ids: defaultQuickActionIds(user.role), isDefault: true })
  } catch (error) {
    console.error("Quick actions DELETE error:", error)
    return NextResponse.json({ error: "Failed to reset quick actions" }, { status: 500 })
  }
}
