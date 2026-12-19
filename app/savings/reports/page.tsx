"use client"

// Savings Management › Reports
// Lists only the savings reports that already exist, grouped, and opens each one in its
// existing report screen (filters, preview, print and PDF are those screens' own).
// Report data is served by the existing APIs, scoped to the signed-in user's branch.

import { ArrowDownLeft, ArrowUpRight, BookOpen, BookOpenCheck, Calculator, Moon, NotebookText, Percent, Repeat, Scale, Wallet } from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

// `from=savings` makes the report screen's Back button return here instead of /reports
const savingsReport = (type: string) => reportHref("/reports/savings", "savings", { type })

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Account Reports",
    description: "Balances and status of savings accounts",
    icon: Wallet,
    color: "text-teal-600",
    bgColor: "bg-teal-50",
    reports: [
      {
        name: "Savings Account Statement",
        description: "Transactions of one savings account with debit, credit and running balance",
        href: savingsReport("statement"),
        icon: BookOpen,
        filters: ["Account Number", "From Date", "To Date"],
      },
      {
        name: "Savings Account Ledger (Proforma 3)",
        description: "Ledger of one savings account: passed transactions, balances, monthly minimum balance and interest",
        href: reportHref("/reports/savings/proforma-3", "savings", {}),
        icon: NotebookText,
        filters: ["Account Number", "From Date", "To Date"],
      },
      {
        name: "Savings Balance Report",
        description: "Outstanding balance of every active savings account, with member and scheme",
        href: savingsReport("outstanding"),
        icon: Scale,
        filters: ["As of Date", "Savings Scheme"],
      },
      {
        name: "Dormant Accounts",
        description: "Active accounts with no transactions in the last 180 days",
        href: savingsReport("dormant"),
        icon: Moon,
        filters: [],
      },
      {
        name: "Accounts Opened and Closed Register (Proforma 23)",
        description: "Savings accounts opened and closed in a period, scheme-wise, with accounts subsisting and totals",
        href: reportHref("/reports/accounts-register", "savings", { module: "savings" }),
        icon: BookOpenCheck,
        filters: ["From Date", "To Date"],
      },
    ],
  },
  {
    title: "Transaction Reports",
    description: "Deposits and withdrawals over a period",
    icon: Repeat,
    color: "text-indigo-600",
    bgColor: "bg-indigo-50",
    reports: [
      {
        name: "Savings Deposit Report",
        description: "Savings deposits per day: number of transactions and total amount",
        href: savingsReport("deposits"),
        icon: ArrowDownLeft,
        filters: ["From Date", "To Date"],
      },
      {
        name: "Savings Withdrawal Report",
        description: "Savings withdrawals per day: number of transactions and total amount",
        href: savingsReport("withdrawals"),
        icon: ArrowUpRight,
        filters: ["From Date", "To Date"],
      },
    ],
  },
  {
    title: "Interest Reports",
    description: "Savings interest worked out account by account",
    icon: Percent,
    color: "text-amber-600",
    bgColor: "bg-amber-50",
    reports: [
      {
        name: "Savings Interest Calculations",
        description: "Saved account-wise interest calculations by period, with totals and excluded accounts",
        href: "/savings/interest_calculation",
        icon: Calculator,
        filters: ["Saved calculation", "Member / Account search"],
      },
    ],
  },
]

export default function SavingsReportsPage() {
  return (
    <ModuleReportsPage
      title="Savings Reports"
      subtitle="View, print and download savings account reports"
      backHref="/savings"
      moduleName="Savings Management"
      searchPlaceholder="Search savings reports..."
      categories={CATEGORIES}
    />
  )
}
