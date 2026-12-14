"use client"

// Lockers › Reports
// Lists only the reports that already exist for this module and opens each one in its
// existing report screen (filters, preview, print and PDF are those screens' own).
// Report data is served by the existing APIs, scoped to the signed-in user's branch.

import { BookOpenCheck, KeyRound } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Locker Account Reports",
    description: "Locker accounts opened and closed",
    icon: KeyRound,
    color: "text-slate-600",
    bgColor: "bg-slate-100",
    reports: [
      {
        name: "Accounts Opened and Closed Register (Proforma 23)",
        description: "Locker accounts opened and closed in a period, locker type-wise, with accounts subsisting and totals",
        // `from=lockers` makes the report screen's Back button return here instead of /reports
        href: reportHref("/reports/accounts-register", "lockers", { module: "locker" }),
        icon: BookOpenCheck,
        filters: ["From Date", "To Date"],
      },
    ],
  },
]

export default function LockerReportsPage() {
  return (
    <ModuleReportsPage
      title="Locker Reports"
      subtitle="View, print and download locker reports"
      backHref="/lockers"
      moduleName="Lockers"
      searchPlaceholder="Search locker reports..."
      categories={CATEGORIES}
    />
  )
}
