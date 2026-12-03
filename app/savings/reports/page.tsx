"use client"

// Savings Management › Reports
// Lists only the savings reports that already exist, grouped, and opens each one in its
// existing report screen (filters, preview, print and PDF are those screens' own).
// Report data is served by the existing APIs, scoped to the signed-in user's branch.

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { LucideIcon } from "lucide-react"
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, BookOpen, Calculator, FileText, Moon, Percent, Repeat, Scale, Search, Wallet } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"

type Report = {
  name: string
  description: string
  href: string
  icon: LucideIcon
  /** Filters the report screen offers, shown as hints on the card */
  filters: string[]
}

type Category = { title: string; description: string; icon: LucideIcon; color: string; bgColor: string; reports: Report[] }

// `from=savings` makes the report screen's Back button return here instead of /reports
const savingsReport = (type: string) => `/reports/savings?type=${type}&from=savings`

const CATEGORIES: Category[] = [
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
  const router = useRouter()
  const [query, setQuery] = useState("")

  const q = query.trim().toLowerCase()
  const categories = CATEGORIES.map((c) => ({
    ...c,
    reports: c.reports.filter(
      (r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)
    ),
  })).filter((c) => c.reports.length > 0)

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push("/savings")}
            className="h-10 w-10 shrink-0 bg-transparent"
            aria-label="Back to Savings Management"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-balance text-3xl font-bold tracking-tight text-foreground">Savings Reports</h1>
            <p className="text-pretty text-muted-foreground">View, print and download savings account reports</p>
          </div>
        </div>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search savings reports..."
            className="pl-10"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {categories.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <FileText className="mb-4 h-12 w-12 text-muted-foreground" />
              <p className="text-lg font-medium text-foreground">No reports found</p>
              <p className="text-pretty text-sm text-muted-foreground">Try adjusting your search</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {categories.map((category) => (
              <Card key={category.title}>
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <div className={`rounded-lg p-2 ${category.bgColor}`}>
                      <category.icon className={`h-5 w-5 ${category.color}`} />
                    </div>
                    <div>
                      <CardTitle className="text-balance">{category.title}</CardTitle>
                      <CardDescription className="text-pretty">{category.description}</CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {category.reports.map((report) => (
                      <button
                        key={report.name}
                        type="button"
                        onClick={() => router.push(report.href)}
                        className="flex items-start gap-3 rounded-lg border border-border bg-card p-4 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
                      >
                        <report.icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                        <div className="flex-1 space-y-2">
                          <div>
                            <p className="text-balance text-sm font-medium text-foreground">{report.name}</p>
                            <p className="text-pretty text-xs text-muted-foreground">{report.description}</p>
                          </div>
                          {report.filters.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {report.filters.map((f) => (
                                <Badge key={f} variant="outline" className="text-[10px] font-normal">
                                  {f}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>
    </DashboardWrapper>
  )
}
