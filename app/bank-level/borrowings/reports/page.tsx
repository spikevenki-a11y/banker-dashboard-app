"use client"

// Borrowing Accounts › Reports
// Lists the report screens that exist for this module; each one's API is scoped to the
// signed-in user's branch. `from=borrowings` makes the report's Back button return here.

import { BookOpen, Landmark } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Borrowing Reports",
    description: "Ledgers of the society's borrowings",
    icon: Landmark,
    color: "text-amber-700",
    bgColor: "bg-amber-50",
    reports: [
      {
        name: "Borrowings Ledger (Proforma 5)",
        description: "Drawals, repayments, balances, products and interest due / paid, borrowing type-wise",
        href: reportHref("/reports/borrowings/proforma-5", "borrowings"),
        icon: BookOpen,
        filters: ["Borrowing Type", "From Date", "To Date"],
      },
    ],
  },
]

export default function BorrowingReportsPage() {
  return (
    <ModuleReportsPage
      title="Borrowing Reports"
      subtitle="View, print and download borrowing reports"
      backHref="/bank-level/borrowings"
      moduleName="Borrowing Accounts"
      searchPlaceholder="Search borrowing reports..."
      categories={CATEGORIES}
    />
  )
}
