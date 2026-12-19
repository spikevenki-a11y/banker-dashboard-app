import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { requireRole } from "@/lib/auth/require-role"
import { getLiveUser } from "@/lib/auth/live-role"
import { businessDay, validateAgeLimits } from "@/lib/customer-age"
import { loadCustomerAgeLimits, saveCustomerAgeLimits } from "@/lib/customer-age-settings"

// Customer Age Validation (Settings → Configurations).
// GET: the limits and the session's business date, for the customer forms (any logged-in user).
// PUT: change the limits (administrators only). Values: positive whole numbers, min ≤ max.

export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const limits = await loadCustomerAgeLimits(pool)
    const live = await getLiveUser(session.userId).catch(() => null)
    return NextResponse.json({
      success: true,
      min_age: limits.min,
      max_age: limits.max,
      business_date: businessDay(session.businessDate) || null,
      can_edit: !!live?.isActive && live.role === "admin",
    })
  } catch (error: any) {
    console.error("Load customer age limits error:", error)
    return NextResponse.json({ error: "Failed to load the customer age limits" }, { status: 500 })
  }
}

export async function PUT(req: Request) {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth

  const body = await req.json().catch(() => null)
  const checked = validateAgeLimits(body?.min_age, body?.max_age)
  if (!checked.ok) {
    const field_errors = { min_age: checked.errors.min, max_age: checked.errors.max }
    return NextResponse.json({ error: checked.errors.min || checked.errors.max, field_errors }, { status: 400 })
  }

  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const before = await loadCustomerAgeLimits(client)
    await saveCustomerAgeLimits(client, checked.limits)
    await client.query("COMMIT")
    // Audit (best effort: the change is already saved)
    await pool
      .query(
        `INSERT INTO user_audit_logs (staff_id, action, entity, entity_id, ip_address)
         VALUES ($1, $2, 'config_settings', 'customer_age', $3)`,
        [
          auth.session.userId,
          `Customer age limits changed from ${before.min}–${before.max} to ${checked.limits.min}–${checked.limits.max}`,
          req.headers.get("x-forwarded-for"),
        ],
      )
      .catch((e) => console.error("Audit of customer age limits failed:", e))
    return NextResponse.json({ success: true, min_age: checked.limits.min, max_age: checked.limits.max })
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => {})
    console.error("Save customer age limits error:", error)
    return NextResponse.json({ error: "Failed to save the customer age limits" }, { status: 500 })
  } finally {
    client.release()
  }
}
