import { describe, it, expect } from "vitest"
import {
  buildReportHref,
  groupRegistry,
  isReportVisible,
  MODULE_CODE_RE,
  type AccessContext,
  type CategoryRow,
  type ModuleRow,
  type ReportListingRow,
} from "./registry-core"

const ctx = (over: Partial<AccessContext> = {}): AccessContext => ({
  role: "banker",
  permissions: new Set(),
  hierarchyLevel: 3,
  ...over,
})

const report = (over: Partial<ReportListingRow> = {}): ReportListingRow => ({
  report_code: "LN_OUTSTANDING",
  report_name: "Loan Outstanding Report",
  description: "Current outstanding balance of every loan",
  report_type: "LIST",
  route: "/reports/loans",
  route_params: { type: "outstanding" },
  filters: ["Report Date"],
  icon: "Scale",
  permission_code: null,
  allowed_hierarchy_levels: null,
  list_module: "LOANS",
  list_category: "PORTFOLIO",
  list_sort: 10,
  ...over,
})

const mod = (over: Partial<ModuleRow> = {}): ModuleRow => ({
  module_code: "LOANS",
  module_name: "Loan Management",
  title: "Loan Reports",
  subtitle: "",
  page_route: "/loans/reports",
  back_route: "/loans",
  origin_key: "loans",
  icon: "CreditCard",
  color: "orange",
  sort_order: 40,
  ...over,
})

const cat = (over: Partial<CategoryRow> = {}): CategoryRow => ({
  module_code: "LOANS",
  category_code: "PORTFOLIO",
  title: "Loan Portfolio Reports",
  description: "",
  icon: "CreditCard",
  color: "orange",
  sort_order: 10,
  ...over,
})

describe("isReportVisible", () => {
  it("shows an unrestricted report to every ordinary role", () => {
    expect(isReportVisible(report(), ctx())).toBe(true)
    expect(isReportVisible(report(), ctx({ role: "manager" }))).toBe(true)
  })

  it("follows the role policy for the report's screen (Auditor: /reports/** only)", () => {
    expect(isReportVisible(report(), ctx({ role: "auditor" }))).toBe(true)
    expect(isReportVisible(report({ route: "/savings/interest_calculation" }), ctx({ role: "auditor" }))).toBe(false)
    expect(isReportVisible(report({ route: "/savings/interest_calculation" }), ctx())).toBe(true)
  })

  it("requires the permission when one is set; admin always has it", () => {
    const r = report({ permission_code: "REPORT_VIEW" })
    expect(isReportVisible(r, ctx())).toBe(false)
    expect(isReportVisible(r, ctx({ permissions: new Set(["REPORT_VIEW"]) }))).toBe(true)
    expect(isReportVisible(r, ctx({ role: "admin" }))).toBe(true)
  })

  it("restricts by branch hierarchy level and fails closed on an unknown level", () => {
    const r = report({ allowed_hierarchy_levels: [1, 2] })
    expect(isReportVisible(r, ctx({ hierarchyLevel: 1 }))).toBe(true)
    expect(isReportVisible(r, ctx({ hierarchyLevel: 3 }))).toBe(false)
    expect(isReportVisible(r, ctx({ hierarchyLevel: null }))).toBe(false)
    // admin is not exempt from branch restrictions
    expect(isReportVisible(r, ctx({ role: "admin", hierarchyLevel: 3 }))).toBe(false)
    // an empty list means no restriction
    expect(isReportVisible(report({ allowed_hierarchy_levels: [] }), ctx({ hierarchyLevel: null }))).toBe(true)
  })
})

describe("buildReportHref", () => {
  it("adds from=<origin> for report screens", () => {
    expect(buildReportHref("/reports/loans", { type: "outstanding" }, "loans")).toBe("/reports/loans?type=outstanding&from=loans")
    expect(buildReportHref("/reports/loans/proforma-9", {}, "loans")).toBe("/reports/loans/proforma-9?from=loans")
  })

  it("leaves Back to /reports on the main page (no origin)", () => {
    expect(buildReportHref("/reports/loans", { type: "outstanding" }, null)).toBe("/reports/loans?type=outstanding")
    expect(buildReportHref("/reports/print-voucher", null, null)).toBe("/reports/print-voucher")
  })

  it("never sets an origin outside REPORT_ORIGINS, nor one stored in the params", () => {
    expect(buildReportHref("/reports/loans", { from: "https://evil" }, "nope")).toBe("/reports/loans")
    expect(buildReportHref("/reports/loans", { from: "https://evil" }, "loans")).toBe("/reports/loans?from=loans")
  })

  it("does not add from to screens outside /reports", () => {
    expect(buildReportHref("/savings/interest_calculation", {}, "savings")).toBe("/savings/interest_calculation")
  })
})

describe("groupRegistry", () => {
  it("groups module › category in sort order and builds links for the module page", () => {
    const out = groupRegistry(
      [mod()],
      [cat({ category_code: "MIS", title: "MIS", sort_order: 20 }), cat()],
      [
        report({ report_code: "LN_CLOSURE", report_name: "Loan Closure Report", list_sort: 40 }),
        report(),
        report({ report_code: "LN_MIS", report_name: "MIS Annexure V", list_category: "MIS", route: "/reports/mis/annexure-5", route_params: {} }),
      ],
      ctx(),
      (m) => m.origin_key,
    )
    expect(out).toHaveLength(1)
    expect(out[0].categories.map((c) => c.code)).toEqual(["PORTFOLIO", "MIS"])
    expect(out[0].categories[0].reports.map((r) => r.code)).toEqual(["LN_OUTSTANDING", "LN_CLOSURE"])
    expect(out[0].categories[1].reports[0].href).toBe("/reports/mis/annexure-5?from=loans")
  })

  it("drops reports the user may not see and categories left empty, but keeps the module", () => {
    const out = groupRegistry([mod()], [cat()], [report({ permission_code: "SECRET" })], ctx(), () => null)
    expect(out).toHaveLength(1)
    expect(out[0].title).toBe("Loan Reports")
    expect(out[0].categories).toEqual([])
  })

  it("lists a report once per module even if linked twice", () => {
    const out = groupRegistry([mod()], [cat()], [report(), report({ list_sort: 99 })], ctx(), () => null)
    expect(out[0].categories[0].reports).toHaveLength(1)
  })

  it("lists a linked report under the linking module with that module's origin", () => {
    const bank = mod({ module_code: "BANK_LEVEL", origin_key: "bank-level", sort_order: 90 })
    const out = groupRegistry(
      [bank],
      [cat({ module_code: "BANK_LEVEL", category_code: "OTHER_BANKS" })],
      [report({ report_code: "AC_BANK_BOOK", route: "/reports/accounting", route_params: { type: "bank-book" }, list_module: "BANK_LEVEL", list_category: "OTHER_BANKS" })],
      ctx(),
      (m) => m.origin_key,
    )
    expect(out[0].categories[0].reports[0].href).toBe("/reports/accounting?type=bank-book&from=bank-level")
  })
})

describe("MODULE_CODE_RE", () => {
  it("accepts registry module codes only", () => {
    expect(MODULE_CODE_RE.test("FIXED_ASSETS")).toBe(true)
    expect(MODULE_CODE_RE.test("loans")).toBe(false)
    expect(MODULE_CODE_RE.test("LOANS;DROP")).toBe(false)
  })
})
