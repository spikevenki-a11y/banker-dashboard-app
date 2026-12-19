"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Input } from "@/components/ui/input"
import {
  FileText,
  TrendingUp,
  Users,
  Wallet,
  CreditCard,
  PiggyBank,
  DollarSign,
  BookOpen,
  Search,
  Printer,
  ChevronRight,
  ChevronsUpDown,
  ChevronsDownUp,
  Armchair,
  KeyRound,
  BarChart3,
  Landmark,
} from "lucide-react"
import { DashboardWrapper } from "../_components/dashboard-wrapper"

const reportCategories = [
  {
    title: "Member Reports",
    icon: Users,
    color: "text-blue-600",
    bgColor: "bg-blue-50",
    reports: [
      { name: "Member List Report",    description: "Comprehensive list of all members with details",  href: "/reports/members?type=all" },
      { name: "Inactive Members Report", description: "Dormant and inactive accounts",                 href: "/reports/members?type=inactive" },
      { name: "Member KYC Status",     description: "KYC verification status of all members",          href: "/reports/members?type=kyc" },
      { name: "Membership Register (Proforma 2)", description: "Particulars, nominee, share capital, borrowings and deposits of members registered in the period", href: "/reports/members/proforma-2" },
      { name: "Accounts Opened and Closed Register (Proforma 23) – Membership", description: "Memberships admitted and closed in the period, class-wise, with members subsisting and totals", href: "/reports/accounts-register?module=membership" },
    ],
  },
  {
    title: "Savings Reports",
    icon: Wallet,
    color: "text-teal-600",
    bgColor: "bg-teal-50",
    reports: [
      { name: "Savings Account Statement",  description: "Detailed account statements with transactions", href: "/reports/savings?type=statement" },
      { name: "Savings Account Ledger (Proforma 3)", description: "Ledger of one savings account: passed transactions, balances, monthly minimum balance and interest", href: "/reports/savings/proforma-3" },
      { name: "Savings Outstanding Report", description: "Outstanding balance summary of all accounts",   href: "/reports/savings?type=outstanding" },
      { name: "Deposit Summary",            description: "Total deposits by period",                       href: "/reports/savings?type=deposits" },
      { name: "Withdrawal Summary",         description: "Total withdrawals by period",                    href: "/reports/savings?type=withdrawals" },
      { name: "Dormant Accounts",           description: "Accounts with no activity in 180+ days",        href: "/reports/savings?type=dormant" },
      { name: "Accounts Opened and Closed Register (Proforma 23) – Savings", description: "Savings accounts opened and closed in the period, scheme-wise, with accounts subsisting and totals", href: "/reports/accounts-register?module=savings" },
    ],
  },
  {
    title: "Fixed Deposit Reports",
    icon: PiggyBank,
    color: "text-purple-600",
    bgColor: "bg-purple-50",
    reports: [
      { name: "FD Maturity Report",   description: "Upcoming and matured fixed deposits",        href: "/reports/deposits?type=maturity" },
      { name: "Outstanding FD Report", description: "All currently active fixed deposits",        href: "/reports/deposits?type=outstanding" },
      { name: "FD Closure Report",    description: "Closed and premature closure details",        href: "/reports/deposits?type=closure" },
      { name: "Accounts Opened and Closed Register (Proforma 23) – Term Deposit", description: "Term and recurring deposit accounts opened and closed in the period, scheme-wise, with totals", href: "/reports/accounts-register?module=term-deposit" },
      { name: "Deposit Ledger (Proforma 4)", description: "Ledger of one term or recurring deposit: particulars, lien, nominee, passed transactions, balances and progressive interest", href: "/reports/deposits/proforma-4" },
      { name: "Deposit Ledger – Reinvestment Deposit (Proforma 4)", description: "Ledger of one reinvestment (cumulative) deposit: particulars, lien, nominee, passed transactions, balances and progressive interest", href: "/reports/deposits/proforma-4?kind=reinvestment" },
      { name: "Monthly Interest Payment Register (Proforma 22)", description: "Interest paid on monthly-interest fixed deposits in a period, deposit by deposit, with the total", href: "/reports/deposits/proforma-22" },
      { name: "Maturity Register (Proforma 25)", description: "Term, recurring and reinvestment deposits maturing in a period: amount payable, amount paid and balance, with type-wise subtotals", href: "/reports/deposits/proforma-25" },
    ],
  },
  {
    title: "Loan Reports",
    icon: CreditCard,
    color: "text-orange-600",
    bgColor: "bg-orange-50",
    reports: [
      { name: "Loan Disbursement Report", description: "All disbursed loans by period",           href: "/reports/loans?type=disbursement" },
      { name: "Loan Outstanding Report",  description: "Current outstanding loan balances",        href: "/reports/loans?type=outstanding" },
      { name: "Overdue Loans Report",     description: "Loans with overdue payments",              href: "/reports/loans?type=overdue" },
      { name: "Loan Closure Report",      description: "Fully repaid and closed loans",            href: "/reports/loans?type=closure" },
      { name: "MT/LT Disbursement cum Loan Ledger (Proforma 9)", description: "Ledger of medium and long term loans: particulars, disbursements, recoveries, balances, products and interest due / received", href: "/reports/loans/proforma-9" },
      { name: "Gold Stock Register (Proforma 24)", description: "Gold bags lodged in and withdrawn from the safe against jewel loans, with the bags in the safe", href: "/reports/loans/proforma-24" },
      { name: "Register for Acknowledgement of Debt (Proforma 26)", description: "Loans outstanding at the end of the financial year, for the borrowers' and sureties' acknowledgement", href: "/reports/loans/proforma-26" },
      { name: "Accounts Opened and Closed Register (Proforma 23) – Loans", description: "Loan accounts opened (disbursed) and closed in the period, scheme-wise, with totals", href: "/reports/accounts-register?module=loans" },
      { name: "Loan Application",         description: "Print or download a member's loan application form", href: "/reports/loans/application" },
      { name: "Loan Demand Notice",       description: "First, second or auction notice for a member's loans", href: "/reports/loans/demand-notice" },
    ],
  },
  {
    title: "MIS Reports",
    icon: BarChart3,
    color: "text-violet-600",
    bgColor: "bg-violet-50",
    reports: [
      { name: "MIS Annexure V – MT and LT Loans Issued by Category of Borrowers", description: "Medium and long term loans disbursed in the year, purpose-wise, with SC/ST, minority and women borrowers", href: "/reports/mis/annexure-5" },
    ],
  },
  {
    title: "Borrowing Reports",
    icon: Landmark,
    color: "text-amber-700",
    bgColor: "bg-amber-50",
    reports: [
      { name: "Borrowings Ledger (Proforma 5)", description: "Drawals, repayments, balances, products and interest due / paid on the society's borrowings, borrowing type-wise", href: "/reports/borrowings/proforma-5" },
    ],
  },
  {
    title: "Locker Reports",
    icon: KeyRound,
    color: "text-slate-600",
    bgColor: "bg-slate-100",
    reports: [
      { name: "Accounts Opened and Closed Register (Proforma 23) – Locker", description: "Locker accounts opened and closed in the period, locker type-wise, with totals", href: "/reports/accounts-register?module=locker" },
    ],
  },
  {
    title: "Finance & Accounting Reports",
    icon: BookOpen,
    color: "text-emerald-600",
    bgColor: "bg-emerald-50",
    reports: [
      { name: "General Ledger Report",    description: "All GL entries grouped by account code for the period",        href: "/reports/accounting?type=general-ledger" },
      { name: "Trial Balance",            description: "Net debit/credit balance per account",                          href: "/reports/accounting?type=trial-balance" },
      { name: "Profit & Loss Statement",  description: "Income and expense accounts for the period",                    href: "/reports/accounting?type=profit-loss" },
      { name: "Balance Sheet",            description: "Assets and liabilities as of a date",                           href: "/reports/accounting?type=balance-sheet" },
      { name: "Cash Book",                description: "All cash account transactions with running balance",             href: "/reports/accounting?type=cash-book" },
      { name: "Bank Book",                description: "All bank account transactions for the period",                  href: "/reports/accounting?type=bank-book" },
      { name: "Day Book",                 description: "All GL transactions for the selected date",               href: "/reports/accounting?type=day-book" },
      { name: "Journal Register",         description: "Voucher-level summary of all GL batches",                       href: "/reports/accounting?type=journal" },
      { name: "Expense Report",           description: "Transactions posted to expense accounts",                       href: "/reports/accounting?type=expense" },
      { name: "Income Report",            description: "Transactions posted to income accounts",                        href: "/reports/accounting?type=income" },
    ],
  },
  {
    title: "Financial Reports",
    icon: TrendingUp,
    color: "text-green-600",
    bgColor: "bg-green-50",
    reports: [
      { name: "Trial Balance",            description: "Debit and credit balance verification (approved batches)", href: "/reports/financial?type=trial-balance" },
      { name: "Daily Cash Report",        description: "Cash account transactions by date range",                  href: "/reports/financial?type=cash" },
      { name: "Transaction Summary",      description: "GL batches grouped by voucher type",                       href: "/reports/financial?type=summary" },
    ],
  },
  {
    title: "Transaction Reports",
    icon: FileText,
    color: "text-indigo-600",
    bgColor: "bg-indigo-50",
    reports: [
      { name: "Daily Transaction Report", description: "All transactions for the day",             href: "/reports/daily-transactions" },
      { name: "Print Voucher",            description: "Print voucher by date and voucher number",  href: "/reports/print-voucher" },
    ],
  },
  {
    title: "Share & Dividend Reports",
    icon: DollarSign,
    color: "text-amber-600",
    bgColor: "bg-amber-50",
    reports: [
      { name: "Share Register",         description: "Member shareholding details",                 href: "/reports/shares?type=register" },
      { name: "Share Transaction Report", description: "Share deposits and withdrawals by period",  href: "/reports/shares?type=transactions" },
      { name: "Share Capital Ledger (Proforma 1)", description: "Member-wise shares allotted, redeemed and balance, with grand totals for all members", href: "/reports/shares/proforma-1" },
    ],
  },
  {
    title: "Fixed Asset Reports",
    icon: Armchair,
    color: "text-amber-700",
    bgColor: "bg-amber-50",
    reports: [
      { name: "Furniture, Fittings and Moveable Assets Register (Proforma 10)", description: "Opening, purchases, disposals and closing balance (undepreciated) of moveable assets", href: "/reports/fixed-assets/proforma-10" },
      { name: "Depreciation Chart (Proforma 11)", description: "Cost, written down value and depreciation of fixed assets by asset group, with subtotals and grand total", href: "/reports/fixed-assets/proforma-11" },
    ],
  },
]

export default function ReportsPage() {
  const router = useRouter()
  const [searchQuery, setSearchQuery] = useState("")
  const [openItems, setOpenItems] = useState<string[]>([reportCategories[0].title])

  const query = searchQuery.trim().toLowerCase()

  const filteredCategories = reportCategories
    .map((category) => ({
      ...category,
      reports: category.reports.filter(
        (report) =>
          report.name.toLowerCase().includes(query) ||
          report.description.toLowerCase().includes(query) ||
          category.title.toLowerCase().includes(query),
      ),
    }))
    .filter((category) => category.reports.length > 0)

  // While searching, expand every category that has a match.
  const expanded = query ? filteredCategories.map((c) => c.title) : openItems
  const totalReports = reportCategories.reduce((n, c) => n + c.reports.length, 0)

  return (
    <DashboardWrapper>
    <div className="flex-1 space-y-6 p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-balance text-3xl font-bold tracking-tight text-foreground">Reports</h1>
          <p className="text-pretty text-muted-foreground">
            Generate and download comprehensive banking reports &middot; {totalReports} reports in {reportCategories.length} categories
          </p>
        </div>
        {!query && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpenItems(reportCategories.map((c) => c.title))}>
              <ChevronsUpDown className="mr-1.5 h-4 w-4" />
              Expand all
            </Button>
            <Button variant="outline" size="sm" onClick={() => setOpenItems([])}>
              <ChevronsDownUp className="mr-1.5 h-4 w-4" />
              Collapse all
            </Button>
          </div>
        )}
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Search reports by name or category..."
          className="pl-10"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {filteredCategories.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <FileText className="mb-4 h-12 w-12 text-muted-foreground" />
            <p className="text-lg font-medium text-foreground">No reports found</p>
            <p className="text-pretty text-sm text-muted-foreground">Try adjusting your search query</p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden py-0">
          <Accordion
            type="multiple"
            value={expanded}
            onValueChange={(v) => { if (!query) setOpenItems(v) }}
          >
            {filteredCategories.map((category) => (
              <AccordionItem key={category.title} value={category.title} className="last:border-b-0">
                <AccordionTrigger className="px-6 hover:bg-muted/50 hover:no-underline">
                  <div className="flex items-center gap-3">
                    <div className={`rounded-lg p-2 ${category.bgColor}`}>
                      <category.icon className={`h-5 w-5 ${category.color}`} />
                    </div>
                    <div>
                      <p className="text-base font-semibold text-foreground">{category.title}</p>
                      <p className="text-xs font-normal text-muted-foreground">
                        {category.reports.length} report{category.reports.length !== 1 ? "s" : ""} available
                      </p>
                    </div>
                  </div>
                </AccordionTrigger>
                <AccordionContent className="px-6">
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {category.reports.map((report) => {
                      const Icon = report.name === "Print Voucher" ? Printer : FileText
                      return (
                        <button
                          key={report.href}
                          onClick={() => router.push(report.href)}
                          className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <div className="flex-1">
                            <p className="text-sm font-medium text-foreground">{report.name}</p>
                            <p className="text-pretty text-xs text-muted-foreground">{report.description}</p>
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                        </button>
                      )
                    })}
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </Card>
      )}

    </div>
    </DashboardWrapper>
  )
}
