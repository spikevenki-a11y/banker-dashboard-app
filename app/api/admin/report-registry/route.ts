import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { requireRole } from "@/lib/auth/require-role"

/**
 * Report Registry administration (admin only).
 *
 * GET   /api/admin/report-registry[?module=LOANS]
 *       every report, active or not, with its module, category and access settings
 * PATCH /api/admin/report-registry
 *       { report_code, is_active?, permission_code?, allowed_hierarchy_levels?, sort_order? }
 *       permission_code / allowed_hierarchy_levels: null removes the restriction.
 *
 * New reports are added by migration (scripts/107_report_registry.sql is the pattern), since
 * each one needs its report screen to exist. Every change is written to user_audit_logs.
 */

const CODE_RE = /^[A-Z][A-Z0-9_]{0,39}$/

export async function GET(req: NextRequest) {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth

  const module = req.nextUrl.searchParams.get("module")?.trim().toUpperCase() || null
  if (module && !CODE_RE.test(module)) return NextResponse.json({ error: "Invalid module" }, { status: 400 })

  try {
    const { rows } = await pool.query(
      `SELECT r.report_code, r.report_name, r.description, r.report_type,
              r.module_code, m.module_name, r.category_code, c.title AS category_title,
              r.route, r.route_params, r.filters, r.permission_code, r.allowed_hierarchy_levels,
              r.sort_order, r.is_active, r.updated_at,
              COALESCE((SELECT array_agg(l.module_code ORDER BY l.module_code)
                          FROM report_module_links l WHERE l.report_id = r.report_id AND l.is_active), '{}') AS also_listed_in
         FROM report_registry r
         JOIN report_modules m ON m.module_code = r.module_code
         JOIN report_categories c ON c.module_code = r.module_code AND c.category_code = r.category_code
        WHERE ($1::text IS NULL OR r.module_code = $1::text)
        ORDER BY m.sort_order, c.sort_order, r.sort_order, r.report_name`,
      [module]
    )
    return NextResponse.json({ success: true, reports: rows })
  } catch (error) {
    console.error("[report-registry] admin list failed:", error)
    return NextResponse.json({ error: "Unable to load reports" }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth

  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 })
  }

  const code = typeof body?.report_code === "string" ? body.report_code.trim().toUpperCase() : ""
  if (!CODE_RE.test(code)) return NextResponse.json({ error: "Invalid report_code" }, { status: 400 })

  const sets: string[] = []
  const values: unknown[] = []
  const changes: string[] = []
  const set = (column: string, value: unknown) => {
    values.push(value)
    sets.push(`${column} = $${values.length}`)
    changes.push(`${column}=${Array.isArray(value) ? `{${value.join(",")}}` : String(value)}`)
  }

  if ("is_active" in body) {
    if (typeof body.is_active !== "boolean") return NextResponse.json({ error: "is_active must be true or false" }, { status: 400 })
    set("is_active", body.is_active)
  }
  if ("permission_code" in body) {
    const p = body.permission_code
    if (p !== null && (typeof p !== "string" || !CODE_RE.test(p.trim()))) {
      return NextResponse.json({ error: "Invalid permission_code" }, { status: 400 })
    }
    set("permission_code", p === null ? null : p.trim())
  }
  if ("allowed_hierarchy_levels" in body) {
    const l = body.allowed_hierarchy_levels
    const ok = l === null || (Array.isArray(l) && l.length > 0 && l.every((n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 9))
    if (!ok) return NextResponse.json({ error: "allowed_hierarchy_levels must be null or a list of levels" }, { status: 400 })
    set("allowed_hierarchy_levels", l === null ? null : [...new Set<number>(l)].sort())
  }
  if ("sort_order" in body) {
    if (!Number.isInteger(body.sort_order)) return NextResponse.json({ error: "sort_order must be a whole number" }, { status: 400 })
    set("sort_order", body.sort_order)
  }
  if (sets.length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 })

  values.push(auth.session.userId)
  const updatedBy = values.length
  values.push(code)
  const codeParam = values.length

  try {
    if ("permission_code" in body && body.permission_code !== null) {
      const { rowCount } = await pool.query(`SELECT 1 FROM permissions WHERE permission_code = $1`, [body.permission_code.trim()])
      if (!rowCount) return NextResponse.json({ error: "Unknown permission_code" }, { status: 400 })
    }

    const { rows } = await pool.query(
      `UPDATE report_registry
          SET ${sets.join(", ")}, updated_at = now(), updated_by = $${updatedBy}
        WHERE report_code = $${codeParam}
        RETURNING report_code, is_active, permission_code, allowed_hierarchy_levels, sort_order`,
      values
    )
    if (!rows[0]) return NextResponse.json({ error: "Report not found" }, { status: 404 })

    try {
      await pool.query(
        `INSERT INTO user_audit_logs (staff_id, action, entity, entity_id, ip_address)
         VALUES ($1, $2, 'report_registry', NULL, $3)`,
        [auth.session.userId, `REPORT_REGISTRY_UPDATE | ${code} | ${changes.join(" | ")}`, req.headers.get("x-forwarded-for")]
      )
    } catch (error) {
      console.error("[report-registry] audit log failed:", error)
    }

    return NextResponse.json({ success: true, report: rows[0] })
  } catch (error) {
    console.error("[report-registry] update failed:", error)
    return NextResponse.json({ error: "Unable to update report" }, { status: 500 })
  }
}
