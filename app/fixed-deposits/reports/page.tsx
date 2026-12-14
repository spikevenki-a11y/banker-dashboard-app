"use client"

// Fixed Deposits › Reports
// Lists only the reports that already exist for this module and opens each one in its
// existing report screen (filters, preview, print and PDF are those screens' own).
// Report data is served by the existing APIs, scoped to the signed-in user's branch.

import { BookOpenCheck, CalendarClock, PiggyBank, Scale, XCircle } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

// `from=deposits` makes the report screen's Back button return here instead of /reports
const depositReport = (type: string) => reportHref("/reports/deposits", "deposits", { type })

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Deposit Reports",
    description: "Maturities, outstanding balances and closures of term deposits",
    icon: PiggyBank,
    color: "text-purple-600",
    bgColor: "bg-purple-50",
    reports: [
      {
        name: "FD Maturity Report",
        description: "Deposits maturing in a period (next 90 days when no dates are chosen)",
        href: depositReport("maturity"),
        icon: CalendarClock,
        filters: ["Maturity From", "Maturity To", "Scheme"],
      },
      {
        name: "Outstanding FD Report",
        description: "All currently active term deposits as of a date",
        href: depositReport("outstanding"),
        icon: Scale,
        filters: ["Report Date", "Scheme"],
      },
      {
        name: "FD Closure Report",
        description: "Closed and prematurely closed deposits",
        href: depositReport("closure"),
        icon: XCircle,
        filters: ["Closure From", "Closure To"],
      },
      {
        name: "Accounts Opened and Closed Register (Proforma 23)",
        description: "Term and recurring deposit accounts opened and closed in a period, scheme-wise, with accounts subsisting and totals",
        href: reportHref("/reports/accounts-register", "deposits", { module: "term-deposit" }),
        icon: BookOpenCheck,
        filters: ["From Date", "To Date"],
      },
    ],
  },
]

export default function TermDepositReportsPage() {
  return (
    <ModuleReportsPage
      title="Term Deposit Reports"
      subtitle="View, print and download term deposit reports"
      backHref="/fixed-deposits"
      moduleName="Fixed Deposits"
      searchPlaceholder="Search term deposit reports..."
      categories={CATEGORIES}
    />
  )
}
