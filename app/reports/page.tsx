"use client"

// Reports (main menu): every report the user may see, grouped by category code across modules, from the Report Registry
// (scripts/107_report_registry.sql) through GET /api/reports/registry. The list is already
// filtered by the user's role, permissions and branch; add, hide or restrict a report in the
// registry, not here. Each report opens in its existing screen, whose Back returns here.

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Input } from "@/components/ui/input"
import { AlertCircle, ChevronRight, ChevronsDownUp, ChevronsUpDown, FileText, Loader2, Search } from "lucide-react"
import { DashboardWrapper } from "../_components/dashboard-wrapper"
import { reportColor, reportIcon } from "@/components/module-reports/report-icons"
import { useReportRegistry, type RegistryModule, type RegistryReport } from "@/components/module-reports/use-report-registry"

type CategoryGroup = {
  key: string
  code: string
  title: string
  icon: string
  color: string
  moduleNames: string[]
  reports: (RegistryReport & { moduleCode: string; moduleName: string })[]
}

/** "INCOME_EXPENSES" → "Income Expenses" */
const titleFromCode = (code: string) =>
  code
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(" ")

function groupByCategoryCode(modules: RegistryModule[]): CategoryGroup[] {
  const byCode = new Map<string, CategoryGroup & { titles: Set<string> }>()
  for (const m of modules) {
    for (const c of m.categories) {
      let g = byCode.get(c.code)
      if (!g) {
        g = { key: c.code, code: c.code, title: c.title, icon: c.icon, color: c.color, moduleNames: [], reports: [], titles: new Set() }
        byCode.set(c.code, g)
      }
      g.titles.add(c.title)
      if (!g.moduleNames.includes(m.name)) g.moduleNames.push(m.name)
      g.reports.push(...c.reports.map((r) => ({ ...r, moduleCode: m.code, moduleName: m.name })))
    }
  }
  return [...byCode.values()].map(({ titles, ...g }) => ({
    ...g,
    title: titles.size === 1 ? g.title : titleFromCode(g.code),
  }))
}

export default function ReportsPage() {
  const router = useRouter()
  const [searchQuery, setSearchQuery] = useState("")
  const [openItems, setOpenItems] = useState<string[] | null>(null)
  const { modules: allModules, error, isLoading, retry } = useReportRegistry(null)

  // One group per category_code (e.g. MIS, BOOKS), merged across modules, in order of first
  // appearance (module order, then category order). When the modules sharing a code give it
  // different titles, the group is titled from the code itself.
  const groups = groupByCategoryCode(allModules ?? [])
  const query = searchQuery.trim().toLowerCase()

  const filteredGroups = groups
    .map((g) => ({
      ...g,
      reports: g.reports.filter(
        (r) =>
          !query ||
          r.name.toLowerCase().includes(query) ||
          r.description.toLowerCase().includes(query) ||
          g.title.toLowerCase().includes(query) ||
          g.code.toLowerCase().includes(query) ||
          r.moduleName.toLowerCase().includes(query),
      ),
    }))
    .filter((g) => g.reports.length > 0)

  // First category open until the user opens or closes one; while searching, every match is open.
  const open = openItems ?? (groups[0] ? [groups[0].key] : [])
  const expanded = query ? filteredGroups.map((g) => g.key) : open
  const totalReports = groups.reduce((n, g) => n + g.reports.length, 0)

  return (
    <DashboardWrapper>
    <div className="flex-1 space-y-6 p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-balance text-3xl font-bold tracking-tight text-foreground">Reports</h1>
          <p className="text-pretty text-muted-foreground">
            Generate and download comprehensive banking reports
            {allModules && <> &middot; {totalReports} reports in {groups.length} categories</>}
          </p>
        </div>
        {!query && groups.length > 0 && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpenItems(groups.map((g) => g.key))}>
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
          placeholder="Search reports by name, category or module..."
          className="pl-10"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading reports...
          </CardContent>
        </Card>
      ) : error ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <AlertCircle className="h-12 w-12 text-destructive" />
            <p className="text-lg font-medium text-foreground">Reports could not be loaded</p>
            <p className="text-pretty text-sm text-muted-foreground">{error.message}</p>
            <Button variant="outline" size="sm" onClick={retry}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : filteredGroups.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <FileText className="mb-4 h-12 w-12 text-muted-foreground" />
            <p className="text-lg font-medium text-foreground">No reports found</p>
            <p className="text-pretty text-sm text-muted-foreground">
              {query ? "Try adjusting your search query" : "No reports are available to you"}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden py-0">
          <Accordion
            type="multiple"
            value={expanded}
            onValueChange={(v) => { if (!query) setOpenItems(v) }}
          >
            {filteredGroups.map((group) => {
              const GroupIcon = reportIcon(group.icon)
              const { color, bgColor } = reportColor(group.color)
              const count = group.reports.length
              return (
                <AccordionItem key={group.key} value={group.key} className="last:border-b-0">
                  <AccordionTrigger className="px-6 hover:bg-muted/50 hover:no-underline">
                    <div className="flex items-center gap-3">
                      <div className={`rounded-lg p-2 ${bgColor}`}>
                        <GroupIcon className={`h-5 w-5 ${color}`} />
                      </div>
                      <div>
                        <p className="text-base font-semibold text-foreground">{group.title}</p>
                        <p className="text-xs font-normal text-muted-foreground">
                          {group.moduleNames.join(", ")} &middot; {count} report{count !== 1 ? "s" : ""} available
                        </p>
                      </div>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="px-6">
                    <div className="divide-y divide-border rounded-lg border border-border">
                      {group.reports.map((report) => {
                        const Icon = reportIcon(report.icon)
                        return (
                          <button
                            key={`${report.moduleCode}:${report.code}`}
                            onClick={() => router.push(report.href)}
                            className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
                          >
                            <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                            <div className="flex-1">
                              <p className="text-sm font-medium text-foreground">
                                {report.name}
                                {group.moduleNames.length > 1 && (
                                  <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                                    {report.moduleName}
                                  </span>
                                )}
                              </p>
                              <p className="text-pretty text-xs text-muted-foreground">{report.description}</p>
                            </div>
                            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                          </button>
                        )
                      })}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              )
            })}
          </Accordion>
        </Card>
      )}

    </div>
    </DashboardWrapper>
  )
}
