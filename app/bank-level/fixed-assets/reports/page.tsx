"use client"

// Fixed Assets › Reports
// Lists the fixed asset reports that exist, grouped, and opens each one in its report screen
// under /reports (filters, preview, print, PDF and Excel are that screen's own). Report data
// is served by APIs scoped to the signed-in user's branch.

import { Armchair, TrendingDown } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Asset Registers",
    description: "Statutory registers and charts of the branch's fixed assets",
    icon: Armchair,
    color: "text-amber-700",
    bgColor: "bg-amber-50",
    reports: [
      {
        name: "Furniture, Fittings and Moveable Assets Register (Proforma 10)",
        description: "Opening balance, purchases, items sold/reduced/damaged and closing balance (undepreciated cost) of each stock item",
        // `from=fixed-assets` makes the report screen's Back button return here
        href: reportHref("/reports/fixed-assets/proforma-10", "fixed-assets"),
        icon: Armchair,
        filters: ["Branch", "Category", "From Date", "To Date"],
      },
      {
        name: "Depreciation Chart (Proforma 11)",
        description: "Opening cost and WDV, additions, assets sold or written off, depreciation and closing WDV of each asset group, with subtotals and grand total",
        href: reportHref("/reports/fixed-assets/proforma-11", "fixed-assets"),
        icon: TrendingDown,
        filters: ["Branch", "From Date", "To Date"],
      },
    ],
  },
]

export default function FixedAssetReportsPage() {
  return (
    <ModuleReportsPage
      title="Fixed Asset Reports"
      subtitle="View, print and download fixed asset reports"
      backHref="/bank-level/fixed-assets"
      moduleName="Fixed Assets"
      searchPlaceholder="Search fixed asset reports..."
      categories={CATEGORIES}
    />
  )
}
