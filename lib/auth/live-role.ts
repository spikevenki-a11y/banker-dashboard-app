import pool from "@/lib/connection/db"

export interface LiveUser {
  role: string
  isActive: boolean
}

// The user's current role and active flag, read from the database on every
// call. The session cookie also carries a role, but it is fixed at login, so
// authorization decisions use this instead: a role change or deactivation by an
// administrator takes effect on the user's next request, without a re-login.
// Returns null when the user no longer exists. Throws on DB errors so callers
// can fail closed.
export async function getLiveUser(userId: string): Promise<LiveUser | null> {
  const { rows } = await pool.query(
    `SELECT role, is_active FROM users WHERE id = $1`,
    [userId]
  )
  const row = rows[0]
  if (!row) return null
  return { role: row.role ?? "", isActive: row.is_active === true }
}
