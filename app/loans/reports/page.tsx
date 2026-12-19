"use client"

// Loan Management › Reports
// Lists only the reports that already exist for this module and opens each one in its
// existing report screen (filters, preview, print and PDF are those screens' own).
// Report data is served by the existing APIs, scoped to the signed-in user's branch.

import { AlertTriangle, BarChart3, BellRing, BookOpenCheck, CheckCircle2, CreditCard, FileSignature, FileText, HandCoins, NotebookText, Scale, Signature, Users, Vault } from "lucide-react"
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
      {
        name: "MT/LT Disbursement cum Loan Ledger (Proforma 9)",
        description: "Ledger of medium and long term loans: particulars, disbursements, recoveries, balances, products and interest due / received",
        href: reportHref("/reports/loans/proforma-9", "loans"),
        icon: NotebookText,
        filters: ["Scheme", "Loan", "From Date", "To Date"],
      },
      {
        name: "Gold Stock Register (Proforma 24)",
        description: "Gold bags lodged in and withdrawn from the safe against jewel loans, with the bags in the safe",
        href: reportHref("/reports/loans/proforma-24", "loans"),
        icon: Vault,
        filters: ["Scheme", "From Date", "To Date"],
      },
      {
        name: "Register for Acknowledgement of Debt (Proforma 26)",
        description: "Loans outstanding at the end of the financial year, for the borrowers' and sureties' acknowledgement",
        href: reportHref("/reports/loans/proforma-26", "loans"),
        icon: Signature,
        filters: ["Scheme", "From Date", "To Date"],
      },
    ],
  },
  {
    title: "MIS Reports",
    description: "Statutory MIS annexures on loans",
    icon: BarChart3,
    color: "text-violet-600",
    bgColor: "bg-violet-50",
    reports: [
      {
        name: "MIS Annexure V – MT and LT Loans Issued by Category of Borrowers",
        description: "Medium and long term loans disbursed in the year, purpose-wise, with SC/ST, minority and women borrowers",
        href: reportHref("/reports/mis/annexure-5", "loans"),
        icon: Users,
        filters: ["Scheme", "From Date", "To Date"],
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
