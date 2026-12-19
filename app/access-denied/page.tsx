"use client"

import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { AccessDenied } from "@/components/access-denied"

// The proxy redirects here when a role opens a page it is not permitted to see.
export default function AccessDeniedPage() {
  return (
    <DashboardWrapper>
      <AccessDenied />
    </DashboardWrapper>
  )
}
