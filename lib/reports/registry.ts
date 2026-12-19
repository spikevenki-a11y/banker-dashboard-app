import "server-only"
// Report Registry loader: reads the report_* tables (scripts/107_report_registry.sql) and
// returns the reports the signed-in user may see, grouped module › category.
// Role, permissions and active flag are read live on every call (never from the session),
// as requirePermission does, so a role change applies at once. Errors are thrown: callers
// must fail closed.
import pool from "@/lib/connection/db"
import {
  groupRegistry,
  type AccessContext,
  type CategoryRow,
  type ModuleRow,
  type RegistryModule,
  type ReportListingRow,
} from "./registry-core"

/** The user's live role, its permissions and the session branch's hierarchy level. Null = inactive / unknown user. */
async function loadAccessContext(userId: string, branchId: string): Promise<AccessContext | null> {
  const { rows } = await pool.query(
    `SELECT usr.role,
            COALESCE(
              (SELECT array_agg(rp.permission_code) FROM role_permissions rp WHERE rp.role = usr.role),
              '{}'
            ) AS permissions,
            (SELECT bp.hierarchy_level FROM branchparameters bp WHERE bp.branch_id::text = $2::text LIMIT 1) AS hierarchy_level
       FROM users usr
      WHERE usr.id = $1 AND usr.is_active = true`,
    [userId, String(branchId ?? "")]
  )
  const r = rows[0]
  if (!r) return null
  return {
    role: r.role ?? "",
    permissions: new Set<string>(r.permissions ?? []),
    hierarchyLevel: r.hierarchy_level == null ? null : Number(r.hierarchy_level),
  }
}

/**
 * Reports for one module's Reports page (moduleCode given: its own reports plus those linked
 * to it, linking back to that page), or for the main Reports page (moduleCode null: every
 * active module, each report once under its own module, Back returning to /reports).
 * Returns null when the user is not active, [] when the module is unknown or inactive.
 */
export async function loadReportRegistry(opts: {
  userId: string
  branchId: string
  moduleCode: string | null
}): Promise<RegistryModule[] | null> {
  const ctx = await loadAccessContext(opts.userId, opts.branchId)
  if (!ctx) return null

  const moduleCode = opts.moduleCode
  const [{ rows: modules }, { rows: categories }, { rows: listings }] = await Promise.all([
    pool.query<ModuleRow>(
      `SELECT module_code, module_name, title, subtitle, page_route, back_route, origin_key, icon, color, sort_order
         FROM report_modules
        WHERE is_active AND ($1::text IS NULL OR module_code = $1::text)`,
      [moduleCode]
    ),
    pool.query<CategoryRow>(
      `SELECT module_code, category_code, title, description, icon, color, sort_order
         FROM report_categories
        WHERE is_active AND ($1::text IS NULL OR module_code = $1::text)`,
      [moduleCode]
    ),
    // Main page: each report under its own module only. Module page: also the reports linked to it.
    pool.query<ReportListingRow>(
      `SELECT r.report_code, r.report_name, r.description, r.report_type, r.route, r.route_params,
              r.filters, r.icon, r.permission_code, r.allowed_hierarchy_levels,
              x.module_code AS list_module, x.category_code AS list_category, x.sort_order AS list_sort
         FROM (
                SELECT report_id, module_code, category_code, sort_order
                  FROM report_registry WHERE is_active
                UNION ALL
                SELECT report_id, module_code, category_code, sort_order
                  FROM report_module_links WHERE is_active AND $1::text IS NOT NULL
              ) x
         JOIN report_registry r ON r.report_id = x.report_id AND r.is_active
        WHERE ($1::text IS NULL OR x.module_code = $1::text)`,
      [moduleCode]
    ),
  ])

  // On a module page, links return to that page; on the main page, Back returns to /reports.
  return groupRegistry(modules, categories, listings, ctx, (m) => (moduleCode ? m.origin_key : null))
}
