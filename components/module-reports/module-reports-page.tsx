"use client"

// Shared "<Module> › Reports" page (first built for Savings Management).
// The reports listed come from the Report Registry (scripts/107_report_registry.sql) through
// GET /api/reports/registry?module=<code>, already filtered by the user's role, permissions
// and branch. Each opens in its existing report screen: filters, preview, print and PDF are
// those screens' own. Report data comes from the existing APIs, scoped to the user's branch.

import { useState } from "react"
import { useRouter } from "next/navigation"
import { AlertCircle, ArrowLeft, FileText, Loader2, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { reportColor, reportIcon } from "./report-icons"
import { useReportRegistry } from "./use-report-registry"

type ModuleReportsPageProps = {
  /** report_modules.module_code, e.g. "LOANS" */
  moduleCode: string
}

export function ModuleReportsPage({ moduleCode }: ModuleReportsPageProps) {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const { modules, error, isLoading, retry } = useReportRegistry(moduleCode)
  const mod = modules?.find((m) => m.code === moduleCode)

  const allCategories = mod?.categories ?? []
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

  const moduleName = mod?.name ?? "the module"

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => (mod ? router.push(mod.backRoute) : router.back())}
            className="h-10 w-10 shrink-0 bg-transparent"
            aria-label={`Back to ${moduleName}`}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-balance text-3xl font-bold tracking-tight text-foreground">{mod?.title ?? "Reports"}</h1>
            {mod?.subtitle && <p className="text-pretty text-muted-foreground">{mod.subtitle}</p>}
          </div>
        </div>

        {isLoading ? (
          <Card>
            <CardContent className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
              Loading reports...
            </CardContent>
          </Card>
        ) : error || !mod ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
              <AlertCircle className="h-12 w-12 text-destructive" />
              <p className="text-lg font-medium text-foreground">Reports could not be loaded</p>
              <p className="text-pretty text-sm text-muted-foreground">{error?.message ?? "This module has no reports page."}</p>
              <Button variant="outline" size="sm" onClick={retry}>
                Try again
              </Button>
            </CardContent>
          </Card>
        ) : !hasReports ? (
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
              <Input
                placeholder={`Search ${mod.title.toLowerCase()}...`}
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
                {categories.map((category) => {
                  const CategoryIcon = reportIcon(category.icon)
                  const { color, bgColor } = reportColor(category.color)
                  return (
                    <Card key={category.code}>
                      <CardHeader>
                        <div className="flex items-center gap-3">
                          <div className={`rounded-lg p-2 ${bgColor}`}>
                            <CategoryIcon className={`h-5 w-5 ${color}`} />
                          </div>
                          <div>
                            <CardTitle className="text-balance">{category.title}</CardTitle>
                            <CardDescription className="text-pretty">{category.description}</CardDescription>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {category.reports.map((report) => {
                            const Icon = reportIcon(report.icon)
                            return (
                              <button
                                key={report.code}
                                type="button"
                                onClick={() => router.push(report.href)}
                                className="flex items-start gap-3 rounded-lg border border-border bg-card p-4 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
                              >
                                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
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
                            )
                          })}
                        </div>
                      </CardContent>
                    </Card>
                  )
                })}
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
