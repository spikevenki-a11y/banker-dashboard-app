// Report Registry: the rules that decide which reports a user sees and how they are grouped.
// Pure functions only (no DB, no Next APIs), shared by the server loader (./registry.ts) and
// the unit tests. The data lives in the report_* tables (scripts/107_report_registry.sql).

import { canAccessPage } from "@/lib/auth/role-access"
import { REPORT_ORIGINS, type ReportOrigin } from "@/app/reports/_components/report-origin"

export const ADMIN_ROLE = "admin"

/** Module codes are upper-case words joined by "_" (same CHECK as the table). */
export const MODULE_CODE_RE = /^[A-Z][A-Z_]{0,29}$/

export const REPORT_TYPES = [
  "LIST",
  "SUMMARY",
  "STATEMENT",
  "LEDGER",
  "REGISTER",
  "BOOK",
  "FINANCIAL_STATEMENT",
  "MIS",
  "DOCUMENT",
  "VOUCHER",
] as const
export type ReportType = (typeof REPORT_TYPES)[number]

export interface ModuleRow {
  module_code: string
  module_name: string
  title: string
  subtitle: string
  page_route: string
  back_route: string
  origin_key: string | null
  icon: string
  color: string
  sort_order: number
}

export interface CategoryRow {
  module_code: string
  category_code: string
  title: string
  description: string
  icon: string
  color: string
  sort_order: number
}

/** A report as listed under one module (its own module, or one it is linked to). */
export interface ReportListingRow {
  report_code: string
  report_name: string
  description: string
  report_type: string
  route: string
  route_params: Record<string, unknown> | null
  filters: string[] | null
  icon: string
  permission_code: string | null
  allowed_hierarchy_levels: number[] | null
  /** The module and category it is listed under (may differ from its owning module). */
  list_module: string
  list_category: string
  list_sort: number
}

export interface AccessContext {
  role: string
  /** permission_code values the role holds in role_permissions */
  permissions: ReadonlySet<string>
  /** branchparameters.hierarchy_level of the session branch (null when unknown) */
  hierarchyLevel: number | null
}

export interface RegistryReport {
  code: string
  name: string
  description: string
  type: string
  href: string
  icon: string
  filters: string[]
}

export interface RegistryCategory {
  code: string
  title: string
  description: string
  icon: string
  color: string
  reports: RegistryReport[]
}

export interface RegistryModule {
  code: string
  name: string
  title: string
  subtitle: string
  pageRoute: string
  backRoute: string
  icon: string
  color: string
  categories: RegistryCategory[]
}

/**
 * Whether the user may see a report. All rules apply together and fail closed:
 * 1. the role policy for the report's screen (the rule the proxy enforces, e.g. an Auditor
 *    only reaches /reports/**);
 * 2. the report's permission_code, when set (the administrator holds every permission,
 *    as in requirePermission);
 * 3. the report's allowed_hierarchy_levels, when set: the session branch must be at one of
 *    them — an unknown branch level never passes a restriction.
 */
export function isReportVisible(report: ReportListingRow, ctx: AccessContext): boolean {
  if (!canAccessPage(ctx.role, report.route)) return false
  if (report.permission_code && ctx.role !== ADMIN_ROLE && !ctx.permissions.has(report.permission_code)) return false
  const levels = report.allowed_hierarchy_levels
  if (levels && levels.length > 0) {
    if (ctx.hierarchyLevel == null || !levels.map(Number).includes(ctx.hierarchyLevel)) return false
  }
  return true
}

/**
 * Link to a report's screen. Screens under /reports get `from=<origin>` so their Back button
 * returns to the module's Reports page; origins not in REPORT_ORIGINS are dropped, so a
 * registry row can never point Back at an arbitrary URL.
 */
export function buildReportHref(route: string, params: Record<string, unknown> | null, originKey: string | null): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== null && v !== undefined && k !== "from") qs.set(k, String(v))
  }
  const isReportScreen = route.startsWith("/reports/")
  if (isReportScreen && originKey && Object.prototype.hasOwnProperty.call(REPORT_ORIGINS, originKey)) {
    qs.set("from", originKey as ReportOrigin)
  }
  const s = qs.toString()
  return s ? `${route}?${s}` : route
}

/**
 * Groups visible reports module › category, in sort order.
 * `originFor(module)` gives the `from=` key used in links: the module's own on its page,
 * none on the main Reports page. Modules are always returned (a module page needs its
 * title even when it has no reports); empty categories are dropped.
 */
export function groupRegistry(
  modules: ModuleRow[],
  categories: CategoryRow[],
  listings: ReportListingRow[],
  ctx: AccessContext,
  originFor: (m: ModuleRow) => string | null,
): RegistryModule[] {
  const bySort = <T extends { sort_order: number }>(a: T, b: T) => a.sort_order - b.sort_order

  return [...modules].sort(bySort).map((m) => {
    const origin = originFor(m)
    const seen = new Set<string>()
    const cats = categories
      .filter((c) => c.module_code === m.module_code)
      .sort(bySort)
      .map((c) => ({
        code: c.category_code,
        title: c.title,
        description: c.description,
        icon: c.icon,
        color: c.color,
        reports: listings
          .filter((r) => r.list_module === m.module_code && r.list_category === c.category_code)
          .sort((a, b) => a.list_sort - b.list_sort || a.report_name.localeCompare(b.report_name))
          .filter((r) => {
            // a report appears once per module, whatever the links say
            if (seen.has(r.report_code)) return false
            seen.add(r.report_code)
            return isReportVisible(r, ctx)
          })
          .map((r) => ({
            code: r.report_code,
            name: r.report_name,
            description: r.description,
            type: r.report_type,
            href: buildReportHref(r.route, r.route_params, origin),
            icon: r.icon,
            filters: r.filters ?? [],
          })),
      }))
      .filter((c) => c.reports.length > 0)

    return {
      code: m.module_code,
      name: m.module_name,
      title: m.title,
      subtitle: m.subtitle,
      pageRoute: m.page_route,
      backRoute: m.back_route,
      icon: m.icon,
      color: m.color,
      categories: cats,
    }
  })
}
