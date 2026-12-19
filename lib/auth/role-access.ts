// Role-based access policy shared by the proxy (server), the sidebar and page
// guard (client) and the unit tests. Pure functions only: no DB, no Next APIs.
//
// Two rules, applied together by the proxy (server), the sidebar, quick actions
// and page guard (client):
//
// 1. Restricted roles (today: the Auditor) are default-deny: a page or API not
//    listed in their policy is blocked, so new modules never become reachable
//    to an Auditor by accident.
// 2. The Audit module (/audit, /api/audit) is exclusive: only roles with audit
//    access (Auditor and Admin) may see or call it, whatever else they can do.
//
// Every other role keeps its existing, unrestricted access.

export const AUDITOR_ROLE = "auditor"
export const ADMIN_ROLE = "admin"

// Roles an administrator may assign when creating a user or changing a user's
// role. One entry per role: this list is the single source of truth, so a role
// (e.g. Auditor) can never be added twice.
export const ASSIGNABLE_ROLES = [
  { value: "admin", label: "Admin" },
  { value: "banker", label: "Banker" },
  { value: "manager", label: "Manager" },
  { value: AUDITOR_ROLE, label: "Auditor" },
] as const

export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number]["value"]

export function isAssignableRole(role: unknown): role is AssignableRole {
  return typeof role === "string" && ASSIGNABLE_ROLES.some((r) => r.value === role)
}

export function roleLabel(role: string | null | undefined): string {
  return ASSIGNABLE_ROLES.find((r) => r.value === role)?.label ?? (role || "-")
}

// Case-insensitive so "Auditor"/"AUDITOR" rows are restricted too (fail safe).
export function isAuditorRole(role: string | null | undefined): boolean {
  return typeof role === "string" && role.trim().toLowerCase() === AUDITOR_ROLE
}

/** Whether a role may use the Audit module: the Auditor, and the administrator who manages it. */
export function hasAuditAccess(role: string | null | undefined): boolean {
  return isAuditorRole(role) || role === ADMIN_ROLE
}

// The Audit module. Exclusive to roles with audit access (rule 2 above).
const AUDIT_PAGES = ["/audit/**"]
const AUDIT_APIS = ["/api/audit/**"]

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

interface ApiRule {
  methods: Method[]
  // Exact path, or a prefix when it ends with "/**" (matches the path itself and below).
  path: string
}

interface RolePolicy {
  home: string
  pages: string[] // exact paths, or "/**" prefixes as for API rules
  apis: ApiRule[]
}

// ── Auditor: read-only access to audit-related modules only ─────────────────
// Reports (all GET, scoped to the session's branch), voucher review (list and
// detail, no approve/reject), the read-only Report Bot (not its "teach" admin),
// and the user's own login security (2FA / biometrics, via /api/auth/*).
const AUDITOR_POLICY: RolePolicy = {
  home: "/reports",
  pages: [
    "/reports/**",
    "/fas/verify-vouchers",
    "/report-bot",
    "/settings/security",
    "/access-denied",
    ...AUDIT_PAGES,
  ],
  apis: [
    // Audit module: audit trails, read-only
    ...AUDIT_APIS.map((path) => ({ methods: ["GET"] as Method[], path })),
    // Audit reports, downloads, exports and print views (all branch-scoped GETs)
    { methods: ["GET"], path: "/api/reports/**" },
    // Voucher review: view only — POST /api/fas/verify-voucher(/bulk) is NOT allowed
    { methods: ["GET"], path: "/api/fas/pending-vouchers" },
    { methods: ["GET"], path: "/api/fas/voucher-detail" },
    // Report Bot questions (read-only, branch-scoped SQL); /teach is NOT allowed
    { methods: ["POST"], path: "/api/report-chat" },
    // Lookups the report screens need for their filters and print layouts
    { methods: ["GET"], path: "/api/deposits/schemes" },
    { methods: ["GET"], path: "/api/loans/schemes" },
    { methods: ["GET"], path: "/api/savings/schemes" },
    { methods: ["GET"], path: "/api/loans/applications" },
    { methods: ["GET"], path: "/api/loans/applications/print" },
    { methods: ["GET"], path: "/api/customers/documents" },
    { methods: ["GET"], path: "/api/customers/documents/file" },
    // Read-only POST lookups (search bodies), used by the loan application report
    { methods: ["POST"], path: "/api/savings/member-lookup" },
    { methods: ["POST"], path: "/api/memberships/view_member" },
    // Page header: branch cash position
    { methods: ["GET"], path: "/api/dashboard/cash-in-hand" },
  ],
}

function policyFor(role: string | null | undefined): RolePolicy | null {
  return isAuditorRole(role) ? AUDITOR_POLICY : null
}

function normalizePath(pathname: string): string {
  const p = pathname.replace(/\/+$/, "")
  return p === "" ? "/" : p
}

// Reject anything that could smuggle a different path past a prefix match.
function isSuspiciousPath(pathname: string): boolean {
  return pathname.includes("%") || pathname.includes("\\") || /(^|\/)\.\.?(\/|$)/.test(pathname)
}

function matches(pattern: string, path: string): boolean {
  if (pattern.endsWith("/**")) {
    const base = pattern.slice(0, -3)
    return path === base || path.startsWith(base + "/")
  }
  return path === pattern
}

/** Landing page after login for a role. Existing roles are unchanged. */
export function getHomePath(role: string | null | undefined): string {
  const policy = policyFor(role)
  if (policy) return policy.home
  return role === "admin" ? "/admin" : "/dashboard"
}

/** Whether a page or API path belongs to the exclusive Audit module. */
export function isAuditPath(pathname: string): boolean {
  // Decode first so an encoded spelling (/%61udit) can't slip past; a path that
  // won't decode is treated as audit (deny) rather than guessed at.
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return true
  }
  const path = normalizePath(decoded.replace(/\/{2,}/g, "/"))
  return [...AUDIT_PAGES, ...AUDIT_APIS].some((p) => matches(p, path))
}

/** Whether a role may open an app page. Roles without a policy keep full access, except to the Audit module. */
export function canAccessPage(role: string | null | undefined, pathname: string): boolean {
  if (isAuditPath(pathname) && !hasAuditAccess(role)) return false
  const policy = policyFor(role)
  if (!policy) return true
  if (isSuspiciousPath(pathname)) return false
  const path = normalizePath(pathname)
  return policy.pages.some((p) => matches(p, path))
}

/** Whether a role may call an API route with this method. Roles without a policy keep full access, except to the Audit module. */
export function canAccessApi(role: string | null | undefined, method: string, pathname: string): boolean {
  if (isAuditPath(pathname) && !hasAuditAccess(role)) return false
  const policy = policyFor(role)
  if (!policy) return true
  if (isSuspiciousPath(pathname)) return false
  const path = normalizePath(pathname)
  const m = method.toUpperCase()
  // HEAD/OPTIONS carry no side effects; treat them like GET.
  const effective = m === "HEAD" || m === "OPTIONS" ? "GET" : m
  return policy.apis.some((r) => r.methods.includes(effective as Method) && matches(r.path, path))
}

/** Whether a role may perform maker/checker actions such as approving or rejecting vouchers. */
export function canApproveVouchers(role: string | null | undefined): boolean {
  return canAccessApi(role, "POST", "/api/fas/verify-voucher")
}
