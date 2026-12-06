"use client"

// Fixed Assets › Reports
// No report screens exist for this module yet, so the page shows its "No reports available yet"
// state. Add categories here as reports are built; each should open an existing report
// screen whose API is scoped to the signed-in user's branch.

import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"

const CATEGORIES: ModuleReportCategory[] = []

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
