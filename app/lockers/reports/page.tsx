"use client"

// Lockers › Reports
// No report screens exist for this module yet, so the page shows its "No reports available yet"
// state. Add categories here as reports are built; each should open an existing report
// screen whose API is scoped to the signed-in user's branch.

import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"

const CATEGORIES: ModuleReportCategory[] = []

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
