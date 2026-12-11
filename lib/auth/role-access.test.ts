import { describe, it, expect } from "vitest"
import {
  ASSIGNABLE_ROLES,
  canAccessApi,
  canAccessPage,
  canApproveVouchers,
  getHomePath,
  isAssignableRole,
  hasAuditAccess,
  isAuditPath,
  isAuditorRole,
} from "./role-access"

describe("Auditor role definition", () => {
  it("is assignable exactly once", () => {
    const values = ASSIGNABLE_ROLES.map((r) => r.value)
    expect(values.filter((v) => v === "auditor")).toHaveLength(1)
    expect(new Set(values).size).toBe(values.length)
    expect(isAssignableRole("auditor")).toBe(true)
    expect(isAssignableRole("superuser")).toBe(false)
  })

  it("is recognised case-insensitively (fail safe)", () => {
    expect(isAuditorRole("auditor")).toBe(true)
    expect(isAuditorRole("Auditor")).toBe(true)
    expect(isAuditorRole(" AUDITOR ")).toBe(true)
    expect(isAuditorRole("admin")).toBe(false)
    expect(isAuditorRole(undefined)).toBe(false)
  })

  it("lands on the reports module", () => {
    expect(getHomePath("auditor")).toBe("/reports")
  })
})

describe("Auditor page access", () => {
  const allowed = [
    "/reports",
    "/reports/",
    "/reports/accounting",
    "/reports/loans/demand-notice",
    "/reports/print-voucher",
    "/fas/verify-vouchers",
    "/report-bot",
    "/settings/security",
    "/access-denied",
  ]
  const denied = [
    "/dashboard",
    "/admin",
    "/members",
    "/customers",
    "/savings",
    "/fixed-deposits",
    "/lockers",
    "/loans",
    "/bank-level/borrowings",
    "/bank-level/investments",
    "/bank-level/fixed-assets",
    "/bank-level",
    "/fas",
    "/fas/day-end",
    "/finance",
    "/settings",
    "/settings/admin-console",
    "/settings/chart-of-accounts",
    "/report-bot/teach",
    "/reportsX",
    "/reports/../admin",
    "/reports/%2e%2e/admin",
  ]

  it.each(allowed)("allows %s", (p) => expect(canAccessPage("auditor", p)).toBe(true))
  it.each(denied)("denies %s", (p) => expect(canAccessPage("auditor", p)).toBe(false))
})

describe("Auditor API access", () => {
  const allowed: [string, string][] = [
    ["GET", "/api/reports/accounting"],
    ["GET", "/api/reports/day-book"],
    ["GET", "/api/reports/loans/demand-notice"],
    ["GET", "/api/fas/pending-vouchers"],
    ["GET", "/api/fas/voucher-detail"],
    ["POST", "/api/report-chat"],
    ["GET", "/api/loans/schemes"],
    ["POST", "/api/savings/member-lookup"],
    ["GET", "/api/dashboard/cash-in-hand"],
  ]
  const denied: [string, string][] = [
    // voucher approval / rejection
    ["POST", "/api/fas/verify-voucher"],
    ["POST", "/api/fas/verify-voucher/bulk"],
    // writes to otherwise-readable resources
    ["POST", "/api/reports/accounting"],
    ["DELETE", "/api/reports/day-book"],
    ["POST", "/api/loans/applications"],
    ["DELETE", "/api/loans/applications"],
    ["POST", "/api/customers/documents"],
    // report bot administration
    ["GET", "/api/report-chat/teach"],
    ["POST", "/api/report-chat/teach"],
    // user / role / settings administration
    ["GET", "/api/admin/users"],
    ["POST", "/api/admin/users"],
    ["PATCH", "/api/admin/users"],
    ["GET", "/api/admin/branches"],
    ["POST", "/api/settings/loan-schemes"],
    ["POST", "/api/chart-of-accounts"],
    // operational modules
    ["GET", "/api/members/profile"],
    ["POST", "/api/memberships/create"],
    ["GET", "/api/savings/accounts"],
    ["POST", "/api/deposits/create"],
    ["POST", "/api/loans/repayment"],
    ["GET", "/api/borrowings"],
    ["GET", "/api/investments"],
    ["GET", "/api/fixed-assets"],
    ["POST", "/api/fas/dayend/initiate"],
    ["GET", "/api/dashboard/stats"],
    ["GET", "/api/dashboard/quick-actions"],
    ["PUT", "/api/dashboard/quick-actions"],
    ["GET", "/api/dashboard/members"],
    // path tricks
    ["GET", "/api/reports/../admin/users"],
    ["GET", "/api/reports/%2e%2e/admin/users"],
    ["GET", "/api/reportsX"],
  ]

  it.each(allowed)("allows %s %s", (m, p) => expect(canAccessApi("auditor", m, p)).toBe(true))
  it.each(denied)("denies %s %s", (m, p) => expect(canAccessApi("auditor", m, p)).toBe(false))

  it("cannot approve or reject vouchers", () => {
    expect(canApproveVouchers("auditor")).toBe(false)
  })
})

describe("Existing roles are unchanged", () => {
  for (const role of ["admin", "banker", "manager", "MANAGER", "staff"]) {
    it(`${role} keeps full page and API reach`, () => {
      expect(canAccessPage(role, "/members")).toBe(true)
      expect(canAccessPage(role, "/settings/admin-console")).toBe(true)
      expect(canAccessApi(role, "POST", "/api/fas/verify-voucher")).toBe(true)
      expect(canAccessApi(role, "POST", "/api/admin/users")).toBe(true)
      expect(canApproveVouchers(role)).toBe(true)
    })
  }

  it("keeps existing landing pages", () => {
    expect(getHomePath("admin")).toBe("/admin")
    expect(getHomePath("banker")).toBe("/dashboard")
    expect(getHomePath("manager")).toBe("/dashboard")
  })
})

describe("Audit module is exclusive to Auditor and Admin", () => {
  it("is open to the Auditor (read-only) and the Admin", () => {
    expect(hasAuditAccess("auditor")).toBe(true)
    expect(hasAuditAccess("admin")).toBe(true)
    expect(canAccessPage("auditor", "/audit")).toBe(true)
    expect(canAccessApi("auditor", "GET", "/api/audit/voucher-trail")).toBe(true)
    expect(canAccessApi("auditor", "POST", "/api/audit/voucher-trail")).toBe(false)
    expect(canAccessPage("admin", "/audit")).toBe(true)
    expect(canAccessApi("admin", "GET", "/api/audit/login-log")).toBe(true)
  })

  for (const role of ["banker", "manager", "MANAGER", "staff", "role1", "", undefined]) {
    it(`is hidden and blocked for ${JSON.stringify(role)}`, () => {
      expect(hasAuditAccess(role)).toBe(false)
      for (const p of ["/audit", "/audit/", "/audit/anything", "/%61udit", "//audit", "/audit%2Fx"]) {
        expect(canAccessPage(role, p)).toBe(false)
      }
      for (const p of ["/api/audit/login-log", "/api/audit/user-admin-log", "/api/%61udit/login-log", "/api/audit"]) {
        expect(canAccessApi(role, "GET", p)).toBe(false)
      }
    })
  }

  it("does not touch unrelated modules for other roles", () => {
    for (const p of ["/auditing", "/reports", "/fas/verify-vouchers", "/report-bot", "/members"]) {
      expect(canAccessPage("banker", p)).toBe(true)
    }
    expect(canAccessApi("manager", "POST", "/api/fas/verify-voucher")).toBe(true)
    expect(canAccessApi("banker", "GET", "/api/reports/day-book")).toBe(true)
    expect(isAuditPath("/api/auditx")).toBe(false)
  })
})
