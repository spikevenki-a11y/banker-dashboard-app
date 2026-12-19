"use client"

// Bank Level › Reports
// Lists the reports of the Bank Level area, grouped by module, and opens each one in its
// existing report screen under /reports (filters, preview, print, PDF and Excel are that
// screen's own). `from=bank-level` makes the report screen's Back button return here.
// Report data is served by APIs scoped to the signed-in user's branch.

import { Armchair, BookOpen, Building2, TrendingDown } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Other Bank Accounts",
    description: "Accounts the branch holds with other banks",
    icon: Building2,
    color: "text-sky-600",
    bgColor: "bg-sky-50",
    reports: [
      {
        name: "Bank Book",
        // The Bank Balances ledger heads (parent 23200000) that this screen's accounts post to
        description: "Deposits, withdrawals and other entries of the accounts held with other banks, with total debits, credits and balance for the period",
        href: reportHref("/reports/accounting", "bank-level", { type: "bank-book" }),
        icon: BookOpen,
        filters: ["From Date", "To Date"],
      },
    ],
  },
  {
    title: "Fixed Assets",
    description: "Statutory registers and charts of the branch's fixed assets",
    icon: Armchair,
    color: "text-amber-700",
    bgColor: "bg-amber-50",
    reports: [
      {
        name: "Furniture, Fittings and Moveable Assets Register (Proforma 10)",
        description: "Opening balance, purchases, items sold/reduced/damaged and closing balance (undepreciated cost) of each stock item",
        href: reportHref("/reports/fixed-assets/proforma-10", "bank-level"),
        icon: Armchair,
        filters: ["Branch", "Category", "From Date", "To Date"],
      },
      {
        name: "Depreciation Chart (Proforma 11)",
        description: "Opening cost and WDV, additions, assets sold or written off, depreciation and closing WDV of each asset group, with subtotals and grand total",
        href: reportHref("/reports/fixed-assets/proforma-11", "bank-level"),
        icon: TrendingDown,
        filters: ["Branch", "From Date", "To Date"],
      },
    ],
  },
]

export default function BankLevelReportsPage() {
  return (
    <ModuleReportsPage
      title="Bank Level Reports"
      subtitle="View, print and download Bank Level reports"
      backHref="/bank-level"
      moduleName="Bank Level"
      searchPlaceholder="Search Bank Level reports..."
      categories={CATEGORIES}
    />
  )
}
