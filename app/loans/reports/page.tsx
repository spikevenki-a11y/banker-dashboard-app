"use client"

// Loan Management › Reports
// Lists only the reports that already exist for this module and opens each one in its
// existing report screen (filters, preview, print and PDF are those screens' own).
// Report data is served by the existing APIs, scoped to the signed-in user's branch.

import { AlertTriangle, BellRing, BookOpenCheck, CheckCircle2, CreditCard, FileSignature, FileText, HandCoins, Scale } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

// `from=loans` makes the report screen's Back button return here instead of /reports
const loanReport = (type: string) => reportHref("/reports/loans", "loans", { type })

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Loan Portfolio Reports",
    description: "Disbursements, outstanding balances, overdues and closures",
    icon: CreditCard,
    color: "text-orange-600",
    bgColor: "bg-orange-50",
    reports: [
      {
        name: "Loan Outstanding Report",
        description: "Current outstanding balance of every loan",
        href: loanReport("outstanding"),
        icon: Scale,
        filters: ["Report Date", "Scheme"],
      },
      {
        name: "Loan Disbursement Report",
        description: "Loans sanctioned in a period",
        href: loanReport("disbursement"),
        icon: HandCoins,
        filters: ["Sanction From", "Sanction To"],
      },
      {
        name: "Overdue Loans Report",
        description: "Loans with overdue payments",
        href: loanReport("overdue"),
        icon: AlertTriangle,
        filters: [],
      },
      {
        name: "Loan Closure Report",
        description: "Fully repaid and closed loans",
        href: loanReport("closure"),
        icon: CheckCircle2,
        filters: ["From Date", "To Date"],
      },
      {
        name: "Accounts Opened and Closed Register (Proforma 23)",
        description: "Loan accounts opened (disbursed) and closed in a period, scheme-wise, with accounts subsisting and totals",
        href: reportHref("/reports/accounts-register", "loans", { module: "loans" }),
        icon: BookOpenCheck,
        filters: ["From Date", "To Date"],
      },
    ],
  },
  {
    title: "Loan Documents",
    description: "Printable loan forms",
    icon: FileText,
    color: "text-sky-600",
    bgColor: "bg-sky-50",
    reports: [
      {
        name: "Loan Application",
        description: "Print or download a member's loan application form",
        href: reportHref("/reports/loans/application", "loans"),
        icon: FileSignature,
        filters: ["Membership Number"],
      },
      {
        name: "Loan Demand Notice",
        description: "First, second or auction notice with the dues of a member's loans",
        href: reportHref("/reports/loans/demand-notice", "loans"),
        icon: BellRing,
        filters: ["Notice Type", "Notice Date", "Membership Number"],
      },
    ],
  },
]

export default function LoanReportsPage() {
  return (
    <ModuleReportsPage
      title="Loan Reports"
      subtitle="View, print and download loan reports"
      backHref="/loans"
      moduleName="Loan Management"
      searchPlaceholder="Search loan reports..."
      categories={CATEGORIES}
    />
  )
}
