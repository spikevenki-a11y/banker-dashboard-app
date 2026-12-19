"use client"

// Member Management › Reports
// Lists only the reports that already exist for this module and opens each one in its
// existing report screen (filters, preview, print and PDF are those screens' own).
// Report data is served by the existing APIs, scoped to the signed-in user's branch.

import { BadgeCheck, BookOpenCheck, Coins, IdCard, List, Repeat, UserX, Users } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

// `from=members` makes the report screen's Back button return here instead of /reports
const memberReport = (type: string) => reportHref("/reports/members", "members", { type })
const shareReport = (type: string) => reportHref("/reports/shares", "members", { type })

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Member Reports",
    description: "Members, their status and KYC",
    icon: Users,
    color: "text-blue-600",
    bgColor: "bg-blue-50",
    reports: [
      {
        name: "Member List Report",
        description: "All members with membership number, join date, contact details and status",
        href: memberReport("all"),
        icon: List,
        filters: ["Joined From", "Joined To"],
      },
      {
        name: "Inactive Members Report",
        description: "Closed and inactive memberships with their close date",
        href: memberReport("inactive"),
        icon: UserX,
        filters: [],
      },
      {
        name: "Member KYC Status",
        description: "KYC verification status of every member",
        href: memberReport("kyc"),
        icon: BadgeCheck,
        filters: [],
      },
      {
        name: "Accounts Opened and Closed Register (Proforma 23)",
        description: "Memberships admitted and closed in a period, class-wise, with members subsisting and totals",
        href: reportHref("/reports/accounts-register", "members", { module: "membership" }),
        icon: BookOpenCheck,
        filters: ["From Date", "To Date"],
      },
    ],
  },
  {
    title: "Share Reports",
    description: "Member shareholding and share transactions",
    icon: Coins,
    color: "text-amber-600",
    bgColor: "bg-amber-50",
    reports: [
      {
        name: "Share Register",
        description: "Shareholding of every member",
        href: shareReport("register"),
        icon: IdCard,
        filters: [],
      },
      {
        name: "Share Transaction Report",
        description: "Share deposits and withdrawals over a period",
        href: shareReport("transactions"),
        icon: Repeat,
        filters: ["From Date", "To Date"],
      },
    ],
  },
]

export default function MembershipReportsPage() {
  return (
    <ModuleReportsPage
      title="Membership Reports"
      subtitle="View, print and download membership and share reports"
      backHref="/members"
      moduleName="Member Management"
      searchPlaceholder="Search membership reports..."
      categories={CATEGORIES}
    />
  )
}
