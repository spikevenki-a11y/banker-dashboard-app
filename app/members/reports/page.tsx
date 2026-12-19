"use client"

// Member Management › Reports
// The reports listed come from the Report Registry (report_registry, module MEMBERSHIP): add, hide or
// restrict a report there, not here. Each opens in its existing report screen, and its data is
// served by the existing APIs, scoped to the signed-in user's branch.

import { ModuleReportsPage } from "@/components/module-reports/module-reports-page"

export default function MembershipReportsPage() {
  return <ModuleReportsPage moduleCode="MEMBERSHIP" />
}
