"use client"

// FAS › Reports
// Lists the Financial Accounting System reports, grouped as on the main Reports page,
// and opens each one in its existing report screen under /reports (filters, preview,
// print and PDF are that screen's own). `from=fas` makes the report screen's Back
// button return here. Report data is served by APIs scoped to the signed-in user's branch.

import {
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  BookOpen,
  BookText,
  CalendarDays,
  ClipboardList,
  FileSpreadsheet,
  Landmark,
  Layers,
  Scale,
  TrendingUp,
  Wallet,
} from "lucide-react"
import { ModuleReportsPage, type ModuleReportCategory } from "@/components/module-reports/module-reports-page"
import { reportHref } from "@/app/reports/_components/report-origin"

const PERIOD = ["From Date", "To Date"]
const accounting = (type: string) => reportHref("/reports/accounting", "fas", { type })
const financial = (type: string) => reportHref("/reports/financial", "fas", { type })

const CATEGORIES: ModuleReportCategory[] = [
  {
    title: "Books of Account",
    description: "Day book, cash book, bank book, ledger and journal",
    icon: BookOpen,
    color: "text-emerald-600",
    bgColor: "bg-emerald-50",
    reports: [
      { name: "Day Book", description: "Passed GL transactions for the selected date, by parent head", href: accounting("day-book"), icon: CalendarDays, filters: ["Date"] },
      { name: "Cash Book", description: "All cash account transactions with running balance", href: accounting("cash-book"), icon: Wallet, filters: PERIOD },
      { name: "Bank Book", description: "All bank account transactions for the period", href: accounting("bank-book"), icon: Landmark, filters: PERIOD },
      { name: "General Ledger Report", description: "All GL entries grouped by account code for the period", href: accounting("general-ledger"), icon: BookText, filters: PERIOD },
      { name: "Journal Register", description: "Voucher-level summary of all GL batches", href: accounting("journal"), icon: ClipboardList, filters: PERIOD },
    ],
  },
  {
    title: "Final Accounts",
    description: "Trial balance, profit & loss and balance sheet",
    icon: Scale,
    color: "text-indigo-600",
    bgColor: "bg-indigo-50",
    reports: [
      { name: "Trial Balance", description: "Net debit/credit balance per account", href: accounting("trial-balance"), icon: Scale, filters: PERIOD },
      { name: "Profit & Loss Statement", description: "Income and expense accounts for the period", href: accounting("profit-loss"), icon: TrendingUp, filters: PERIOD },
      { name: "Balance Sheet", description: "Assets and liabilities as of a date", href: accounting("balance-sheet"), icon: FileSpreadsheet, filters: ["As of Date"] },
    ],
  },
  {
    title: "Income & Expenses",
    description: "Transactions posted to income and expense heads",
    icon: Banknote,
    color: "text-orange-600",
    bgColor: "bg-orange-50",
    reports: [
      { name: "Income Report", description: "Transactions posted to income accounts", href: accounting("income"), icon: ArrowDownCircle, filters: PERIOD },
      { name: "Expense Report", description: "Transactions posted to expense accounts", href: accounting("expense"), icon: ArrowUpCircle, filters: PERIOD },
    ],
  },
  {
    title: "Financial Reports",
    description: "Approved-batch trial balance, daily cash and transaction summary",
    icon: Layers,
    color: "text-green-600",
    bgColor: "bg-green-50",
    reports: [
      { name: "Trial Balance (Approved Batches)", description: "Debit and credit balance verification (approved batches)", href: financial("trial-balance"), icon: Scale, filters: PERIOD },
      { name: "Daily Cash Report", description: "Cash account transactions by date range", href: financial("cash"), icon: Wallet, filters: PERIOD },
      { name: "Transaction Summary", description: "GL batches grouped by voucher type", href: financial("summary"), icon: Layers, filters: PERIOD },
    ],
  },
]

export default function FASReportsPage() {
  return (
    <ModuleReportsPage
      title="FAS Reports"
      subtitle="View, print and download Financial Accounting System reports"
      backHref="/fas"
      moduleName="FAS"
      searchPlaceholder="Search FAS reports..."
      categories={CATEGORIES}
    />
  )
}
