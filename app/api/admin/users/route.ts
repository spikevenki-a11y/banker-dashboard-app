import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import bcrypt from "bcryptjs"
import { requireRole } from "@/lib/auth/require-role"
import { ASSIGNABLE_ROLES, isAssignableRole } from "@/lib/auth/role-access"
import { logUserAdminEvent } from "@/lib/auth/user-audit"

const ROLE_LIST = ASSIGNABLE_ROLES.map((r) => r.value).join(", ")

// Columns safe to return to the client. Never SELECT * / RETURNING * on the
// users table — it includes the bcrypt password hash and the 2FA secret.
// `username` is the login id (see /api/auth/login); `branch_id` scopes the
// user's data access to one branch.
const SAFE_COLUMNS = "id, username, full_name, role, branch_id, is_active, created_at"

function parseBranchId(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value.trim()) : value
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null
}

export async function GET() {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth

  try {
    const result = await pool.query(
      `SELECT ${SAFE_COLUMNS} FROM users ORDER BY created_at DESC`
    )
    return NextResponse.json(result.rows)
  } catch (error) {
    console.error("[admin/users] Error fetching users:", error)
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth

  try {
    const { username, full_name, role, branch_id, password } = await request.json()

    if (!username || typeof username !== "string" || !username.trim()) {
      return NextResponse.json({ error: "username is required" }, { status: 400 })
    }
    if (!full_name || typeof full_name !== "string" || !full_name.trim()) {
      return NextResponse.json({ error: "full_name is required" }, { status: 400 })
    }
    if (!isAssignableRole(role)) {
      return NextResponse.json({ error: `role must be one of: ${ROLE_LIST}` }, { status: 400 })
    }
    const branchId = parseBranchId(branch_id)
    if (branchId === null) {
      return NextResponse.json({ error: "branch_id is required" }, { status: 400 })
    }
    if (!password || typeof password !== "string" || password.length < 8) {
      return NextResponse.json({ error: "password must be at least 8 characters" }, { status: 400 })
    }

    const { rowCount: branchExists } = await pool.query(
      `SELECT 1 FROM branchparameters WHERE branch_id = $1`,
      [branchId]
    )
    if (!branchExists) {
      return NextResponse.json({ error: "Branch not found" }, { status: 400 })
    }

    const hashedPassword = await bcrypt.hash(password, 10)

    const result = await pool.query(
      `INSERT INTO users (username, full_name, role, branch_id, password, is_active)
       VALUES ($1, $2, $3, $4, $5, true)
       RETURNING ${SAFE_COLUMNS}`,   // never RETURNING * — that includes the password hash
      [username.trim(), full_name.trim(), role, branchId, hashedPassword]
    )
    const created = result.rows[0]

    await logUserAdminEvent({
      actorId: auth.session.userId,
      action: `USER_CREATED role=${role} branch=${branchId}`,
      targetUserId: created.id,
      request,
    })

    return NextResponse.json(created)
  } catch (error: any) {
    if (error?.code === "23505") {
      return NextResponse.json({ error: "A user with this username already exists" }, { status: 409 })
    }
    console.error("[admin/users] Error creating user:", error)
    return NextResponse.json({ error: "Failed to create user" }, { status: 500 })
  }
}

// Updates a user's active flag and/or role. Both take effect on the user's
// next request: authorization reads the role and active flag from the database
// (see lib/auth/live-role.ts), not from the session cookie.
export async function PATCH(request: Request) {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth
  const session = auth.session

  try {
    const { id, is_active, role } = await request.json()

    if (!id || (is_active === undefined && role === undefined)) {
      return NextResponse.json({ error: "id and is_active and/or role are required" }, { status: 400 })
    }
    if (is_active !== undefined && typeof is_active !== "boolean") {
      return NextResponse.json({ error: "is_active must be a boolean" }, { status: 400 })
    }
    if (role !== undefined && !isAssignableRole(role)) {
      return NextResponse.json({ error: `role must be one of: ${ROLE_LIST}` }, { status: 400 })
    }

    const isSelf = String(id) === String(session.userId)
    if (isSelf && is_active === false) {
      return NextResponse.json({ error: "You cannot deactivate your own account" }, { status: 400 })
    }
    if (isSelf && role !== undefined) {
      return NextResponse.json({ error: "You cannot change your own role" }, { status: 400 })
    }

    const client = await pool.connect()
    let before: { role: string; is_active: boolean } | undefined
    let updated: any
    try {
      await client.query("BEGIN")
      const { rows } = await client.query(
        `SELECT role, is_active FROM users WHERE id = $1 FOR UPDATE`,
        [id]
      )
      before = rows[0]
      if (!before) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "User not found" }, { status: 404 })
      }
      const result = await client.query(
        `UPDATE users
         SET is_active = COALESCE($1, is_active),
             role = COALESCE($2, role),
             updated_at = NOW()
         WHERE id = $3
         RETURNING ${SAFE_COLUMNS}`,
        [is_active ?? null, role ?? null, id]
      )
      updated = result.rows[0]
      await client.query("COMMIT")
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {})
      throw e
    } finally {
      client.release()
    }

    if (role !== undefined && role !== before.role) {
      await logUserAdminEvent({
        actorId: session.userId,
        action: `ROLE_CHANGED ${before.role ?? "-"} -> ${role}`,
        targetUserId: String(id),
        request,
      })
    }
    if (is_active !== undefined && is_active !== before.is_active) {
      await logUserAdminEvent({
        actorId: session.userId,
        action: is_active ? "USER_ACTIVATED" : "USER_DEACTIVATED",
        targetUserId: String(id),
        request,
      })
    }

    return NextResponse.json(updated)
  } catch (error) {
    console.error("[admin/users] Error updating user:", error)
    return NextResponse.json({ error: "Failed to update user" }, { status: 500 })
  }
}
