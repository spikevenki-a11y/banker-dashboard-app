"use client"

// Shared "<Module> › Reports" page (first built for Savings Management).
// Lists only the reports that already exist for a module, grouped, and opens each one
// in its existing report screen: filters, preview, print and PDF are those screens' own.
// Report data comes from the existing APIs, which are scoped to the signed-in user's branch.

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { LucideIcon } from "lucide-react"
import { ArrowLeft, FileText, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"

export type ModuleReport = {
  name: string
  description: string
  href: string
  icon: LucideIcon
  /** Filters the report screen offers, shown as hints on the card */
  filters: string[]
}

export type ModuleReportCategory = {
  title: string
  description: string
  icon: LucideIcon
  color: string
  bgColor: string
  reports: ModuleReport[]
}

type ModuleReportsPageProps = {
  /** e.g. "Savings Reports" */
  title: string
  subtitle: string
  /** The module's main page, for the Back button */
  backHref: string
  /** e.g. "Savings Management" (used for the Back button's label) */
  moduleName: string
  searchPlaceholder: string
  categories: ModuleReportCategory[]
}

export function ModuleReportsPage({
  title,
  subtitle,
  backHref,
  moduleName,
  searchPlaceholder,
  categories: allCategories,
}: ModuleReportsPageProps) {
  const router = useRouter()
  const [query, setQuery] = useState("")

  const hasReports = allCategories.some((c) => c.reports.length > 0)
  const q = query.trim().toLowerCase()
  const categories = allCategories
    .map((c) => ({
      ...c,
      reports: c.reports.filter(
        (r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)
      ),
    }))
    .filter((c) => c.reports.length > 0)

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push(backHref)}
            className="h-10 w-10 shrink-0 bg-transparent"
            aria-label={`Back to ${moduleName}`}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-balance text-3xl font-bold tracking-tight text-foreground">{title}</h1>
            <p className="text-pretty text-muted-foreground">{subtitle}</p>
          </div>
        </div>

        {!hasReports ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <FileText className="mb-4 h-12 w-12 text-muted-foreground" />
              <p className="text-lg font-medium text-foreground">No reports available yet</p>
              <p className="text-pretty text-sm text-muted-foreground">
                Reports for {moduleName} will be listed here once they are added.
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder={searchPlaceholder} className="pl-10" value={query} onChange={(e) => setQuery(e.target.value)} />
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
                            key={report.href}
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
          </>
        )}
      </main>
    </DashboardWrapper>
  )
}

/** The "Reports" button on a module's main page (same as Savings Management's). */
export function ModuleReportsButton({ href }: { href: string }) {
  const router = useRouter()
  return (
    <Button onClick={() => router.push(href)} className="gap-2">
      Reports
    </Button>
  )
}
