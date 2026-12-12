"use client"

import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Settings, Users, BookOpen, Percent, FileSpreadsheet, ShieldCheck, Terminal, Landmark, ArrowLeftRight } from "lucide-react"
import { DashboardWrapper } from "../_components/dashboard-wrapper"

const settingsCards = [
  {
    id: "configurations",
    title: "Configurations",
    description: "Manage system-wide configurations for all banking modules",
    icon: Settings,
    color: "text-blue-600",
    bgColor: "bg-blue-50",
    href: "/settings/configurations",
  },
  {
    id: "management",
    title: "Management",
    description: "Manage users, roles, branches, and organizational settings",
    icon: Users,
    color: "text-emerald-600",
    bgColor: "bg-emerald-50",
    href: "/settings/management",
  },
  {
    id: "scheme-maintenance",
    title: "Scheme Maintenance",
    description: "Create and maintain deposit, loan, and savings schemes",
    icon: BookOpen,
    color: "text-amber-600",
    bgColor: "bg-amber-50",
    href: "/settings/scheme-maintenance",
  },
  {
    id: "interest-maintenance",
    title: "Interest Maintenance",
    description: "Configure interest rates, slabs, and calculation parameters",
    icon: Percent,
    color: "text-rose-600",
    bgColor: "bg-rose-50",
    href: "/settings/interest-maintenance",
  },
  {
    id: "fd-interest-policy",
    title: "Interest Policy Configuration",
    description: "Interest policies by deposit category (Locker, Term Deposit Non-Cumulative / Cumulative): rates by tenure and age, compounding, interest rounding, premature rules",
    icon: Landmark,
    color: "text-teal-600",
    bgColor: "bg-teal-50",
    href: "/settings/fd-interest-policy",
  },
  {
    id: "chart-of-accounts",
    title: "Chart of Accounts",
    description: "View and manage your general ledger chart of accounts hierarchy",
    icon: FileSpreadsheet,
    color: "text-indigo-600",
    bgColor: "bg-indigo-50",
    href: "/settings/chart-of-accounts",
  },
  {
    id: "security",
    title: "Security",
    description: "Manage two-factor authentication and account security preferences",
    icon: ShieldCheck,
    color: "text-violet-600",
    bgColor: "bg-violet-50",
    href: "/settings/security",
  },
  {
    id: "admin-console",
    title: "Admin Console",
    description: "Access advanced administrative tools, system diagnostics, and backend controls",
    icon: Terminal,
    color: "text-slate-600",
    bgColor: "bg-slate-100",
    href: "/settings/admin-console",
  },
  {
    id: "porting-utilities",
    title: "Porting Utilities",
    description: "Tools for porting data from the previous system, such as updating opening balances",
    icon: ArrowLeftRight,
    color: "text-orange-600",
    bgColor: "bg-orange-50",
    href: "/settings/porting-utilities",
  },
]

export default function SettingsPage() {
  const router = useRouter()

  return (
    <DashboardWrapper>
      <div className="flex-1 space-y-8 p-8">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-foreground text-balance">
            Settings
          </h2>
          <p className="text-muted-foreground mt-1">
            Configure and manage your banking system preferences
          </p>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {settingsCards.map((card) => (
            <Card
              key={card.id}
              className="cursor-pointer transition-all hover:shadow-lg hover:border-primary/50 group"
              onClick={() => router.push(card.href)}
            >
              <CardHeader className="pb-3">
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-lg ${card.bgColor} transition-transform group-hover:scale-110`}
                >
                  <card.icon className={`h-6 w-6 ${card.color}`} />
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <CardTitle className="text-lg">{card.title}</CardTitle>
                <CardDescription className="text-sm leading-relaxed">
                  {card.description}
                </CardDescription>
                <Button
                  variant="outline"
                  className="w-full bg-transparent mt-2"
                >
                  Open
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </DashboardWrapper>
  )
}
