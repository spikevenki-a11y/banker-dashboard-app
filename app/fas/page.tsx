"use client"

import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Calculator, ShieldCheck, TrendingDown, Users, Wallet, PiggyBank, Receipt, DollarSign } from "lucide-react"
import { DashboardWrapper } from "../_components/dashboard-wrapper"
import { useAuth } from "@/lib/auth-context"
import { canAccessPage } from "@/lib/auth/role-access"
import { ModuleReportsButton } from "@/components/module-reports/module-reports-page"

export default function FASPage() {
  const router = useRouter()
  const { user } = useAuth()
  // The Audit module is exclusive to Auditors and Admins (lib/auth/role-access.ts)
  const showAudit = !!user && canAccessPage(user.role, "/audit")

  return (
    <DashboardWrapper>
      <div className="p-8">
        <div className="mb-6 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-3xl font-bold text-foreground">FAS</h1>
            <p className="text-muted-foreground">Financial Accounting System</p>
          </div>
          <ModuleReportsButton href="/fas/reports" />
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-indigo-200 hover:border-indigo-400"
            onClick={() => router.push("/bank-level/other-assets")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Other Assets</CardTitle>
              <PiggyBank className="h-4 w-4 text-indigo-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Other Assets Management</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-teal-200 hover:border-teal-400"
            onClick={() => router.push("/fas/other-liabilities")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Other Liabilities</CardTitle>
              <TrendingDown className="h-4 w-4 text-teal-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Reserve & Funds, Provisions, Grants & Subsidies, Other Liabilities</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-red-200 hover:border-red-400"
            onClick={() => router.push("/bank-level/sundry-debtors")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Sundry Debitors</CardTitle>
              <Users className="h-4 w-4 text-red-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Pending Due amount from others</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-purple-200 hover:border-purple-400"
            onClick={() => router.push("/bank-level/sundry-creditors")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Sundry Creditors</CardTitle>
              <Wallet className="h-4 w-4 text-purple-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Payable due from us</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-orange-200 hover:border-orange-400"
            onClick={() => router.push("/bank-level/expenses")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Expenses</CardTitle>
              <Receipt className="h-4 w-4 text-orange-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Expense Management</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-green-200 hover:border-green-400"
            onClick={() => router.push("/bank-level/income")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Income</CardTitle>
              <DollarSign className="h-4 w-4 text-green-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Income Tracking</p>
            </CardContent>
          </Card>

          <Card
            className="cursor-pointer transition-shadow hover:shadow-lg border-blue-200 hover:border-blue-400"
            onClick={() => router.push("/fas/verify-vouchers")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Verify Vouchers</CardTitle>
              <ShieldCheck className="h-4 w-4 text-blue-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">
                {"Verify Vouchers & Cancel Vouchers"}
              </p>
            </CardContent>
          </Card>

          <Card
            className="cursor-pointer transition-shadow hover:shadow-lg border-indigo-200 hover:border-indigo-400"
            onClick={() => router.push("/fas/day-end")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">DayEnd</CardTitle>
              <Calculator className="h-4 w-4 text-indigo-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">
                Close the current Financial Day
              </p>
            </CardContent>
          </Card>

          {/* Journal Entries is for audit: shown only to roles with audit access, as the Audit card below */}
          {showAudit && (
          <Card className="cursor-pointer transition-shadow hover:shadow-lg">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Journal Entries</CardTitle>
              <Calculator className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">
                Record financial transactions
              </p>
            </CardContent>
          </Card>
          )}

          {showAudit && (
          <Card className="cursor-pointer transition-shadow hover:shadow-lg" onClick={() => router.push("/audit")}>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Audit</CardTitle>
              <Calculator className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Audit Module</p>
            </CardContent>
          </Card>
          )}

          {/* <Card className="cursor-pointer transition-shadow hover:shadow-lg">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Trial Balance</CardTitle>
              <Calculator className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">View account balances</p>
            </CardContent>
          </Card> */}

          <Card className="hidden cursor-pointer transition-shadow hover:shadow-lg">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Financial Reports</CardTitle>
              <Calculator className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">
                Generate financial statements
              </p>
            </CardContent>
          </Card>

          <Card className="hidden cursor-pointer transition-shadow hover:shadow-lg">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Budget Management</CardTitle>
              <Calculator className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Plan and track budgets</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </DashboardWrapper>
  )
}
