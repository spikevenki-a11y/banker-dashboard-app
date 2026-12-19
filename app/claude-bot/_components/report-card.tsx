"use client"

// A report Claude Bot ran: the plan, the table (search, sort, column choice, paging, totals),
// notes, and Excel / PDF / Print — the ERP's existing report table and export generators,
// used as they are. Rows exist only in the browser's memory: a report restored from history
// is run again from its stored spec (with the same checks on the server).

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ChevronDown, ExternalLink, FileSpreadsheet, FileText, Info, Loader2, LockKeyhole, Printer, RefreshCw, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ReportResultTable } from "@/app/report-bot/_components/report-result-table"
import { MemberProfileView } from "@/app/report-bot/_components/member-profile-view"
import {
  downloadExcel,
  downloadProfileExcel,
  downloadProfilePdf,
  downloadReportPdf,
  printProfile,
  printReport,
} from "@/app/report-bot/_components/export"
import type { ReportResult } from "@/app/report-bot/_components/types"
import type { BranchInfo } from "@/app/reports/_components/use-branch-info"
import type { ExportFormat, MemberProfile, ReportPayload, ReportScreenLink, StoredReport } from "@/lib/claude-bot/report/report-types"
import { claudeBotApi } from "./api"

const MIN_PURPOSE = 10
const fmtDate = (d: string) => d.slice(0, 10).split("-").reverse().join("-")

export type Exporter = (format: ExportFormat) => Promise<boolean>

type Props = {
  conversationId: string
  report: StoredReport
  /** Rows of this report, when it was run in this browser session */
  rows?: Record<string, unknown>[]
  /** The user asked for full personal data and may see it: ask for the purpose */
  askPurpose?: boolean
  branchInfo: BranchInfo | null
  canRun: boolean
  onResult: (report: ReportPayload) => void
  /** Registers this card's export function, so "export Excel" in the chat can use it */
  registerExporter?: (id: string, fn: Exporter | null) => void
}

export function ReportCard({ conversationId, report, rows, askPurpose, branchInfo, canRun, onResult, registerExporter }: Props) {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showPlan, setShowPlan] = useState(false)
  const [purposeOpen, setPurposeOpen] = useState(!!askPurpose)
  const [purpose, setPurpose] = useState("")
  const viewRef = useRef<ReportResult | null>(null)

  const result: ReportResult | null = rows ? { headers: report.headers, rows, totals: report.totals, rowCount: rows.length } : null
  const subtitle = [report.understood, `As on ${fmtDate(report.asOf)}`].filter(Boolean).join(" · ")

  const run = async (withPurpose?: string) => {
    setRunning(true)
    setError(null)
    try {
      const out = await claudeBotApi.runReport(conversationId, { spec: report.spec, title: report.title, plan: report.plan ?? undefined, purpose: withPurpose })
      onResult({ ...out.report, id: report.id })
      if (withPurpose) {
        setPurposeOpen(false)
        setPurpose("")
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The report could not be run.")
    } finally {
      setRunning(false)
    }
  }

  const doExport = useCallback<Exporter>(
    async (format) => {
      const view = viewRef.current ?? result
      if (!view) return false
      if (format === "excel") downloadExcel(view, report.title, subtitle)
      else if (format === "pdf") await downloadReportPdf(view, report.title, subtitle, branchInfo)
      else printReport(view, report.title, subtitle, branchInfo)
      claudeBotApi.logExport(conversationId, { format, spec: report.spec, columns: view.headers.map((h) => h.key), rows: view.rows.length })
      return true
    },
    [result, report, subtitle, branchInfo, conversationId],
  )

  useEffect(() => {
    if (!registerExporter || !rows) return
    registerExporter(report.id, doExport)
    return () => registerExporter(report.id, null)
  }, [registerExporter, report.id, rows, doExport])

  return (
    <div className="mt-3 w-full rounded-lg border bg-background">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{report.title}</h3>
          <p className="text-xs text-muted-foreground">
            {subtitle}
            {rows ? ` · ${rows.length.toLocaleString("en-IN")} record${rows.length === 1 ? "" : "s"}` : ` · ${report.rowCount.toLocaleString("en-IN")} records when run`}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {report.kyc.level === "full" && report.kyc.revealed ? (
            <span className="flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-[11px] text-red-700">
              <ShieldAlert className="h-3 w-3" /> Full KYC · audited
            </span>
          ) : null}
          {report.plan && (
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setShowPlan((v) => !v)} aria-expanded={showPlan}>
              <Info className="h-3.5 w-3.5" /> How this was worked out <ChevronDown className={`h-3 w-3 transition-transform ${showPlan ? "rotate-180" : ""}`} />
            </Button>
          )}
        </div>
      </div>

      {showPlan && report.plan && (
        <dl className="grid gap-1 border-b bg-muted/30 px-3 py-2 text-xs sm:grid-cols-[120px_1fr]">
          <dt className="font-medium text-muted-foreground">Understood</dt>
          <dd>{report.plan.understanding}</dd>
          {report.plan.module && (
            <>
              <dt className="font-medium text-muted-foreground">Module</dt>
              <dd>{report.plan.module}</dd>
            </>
          )}
          {report.plan.calculations && (
            <>
              <dt className="font-medium text-muted-foreground">Calculations</dt>
              <dd>{report.plan.calculations}</dd>
            </>
          )}
          <dt className="font-medium text-muted-foreground">Data</dt>
          <dd>Read from the ERP database, your branch only, as on {fmtDate(report.asOf)}. Totals are the backend&apos;s, over every row.</dd>
        </dl>
      )}

      <div className="px-3 py-2">
        {result ? (
          <ReportResultTable result={result} onView={(v) => (viewRef.current = v)} />
        ) : (
          <div className="flex flex-wrap items-center gap-2 py-2 text-xs text-muted-foreground">
            <span>The rows are not kept with the conversation. Run the report again to see current figures.</span>
            {canRun && (
              <Button size="sm" variant="outline" className="h-7" onClick={() => void run()} disabled={running}>
                {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Run again
              </Button>
            )}
          </div>
        )}

        {report.notes.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
            {report.notes.map((n) => (
              <li key={n}>• {n}</li>
            ))}
          </ul>
        )}

        {error && <p className="mt-2 text-xs text-destructive">{error}</p>}

        {result && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ExportButton icon={FileSpreadsheet} label="Excel" onClick={() => doExport("excel")} />
            <ExportButton icon={FileText} label={`PDF${result.rows.length > 1000 ? " (large)" : ""}`} onClick={() => doExport("pdf")} />
            <ExportButton icon={Printer} label="Print" onClick={() => doExport("print")} />
            {report.canReveal && canRun && !purposeOpen && (
              <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setPurposeOpen(true)}>
                <LockKeyhole className="h-3.5 w-3.5" /> Show full Aadhaar / PAN / address
              </Button>
            )}
          </div>
        )}

        {purposeOpen && report.canReveal && canRun && (
          <form
            className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (purpose.trim().length >= MIN_PURPOSE) void run(purpose.trim())
            }}
          >
            <label htmlFor={`purpose-${report.id}`} className="text-xs font-medium text-amber-900">
              Full Aadhaar, PAN and address are shown only for a stated business purpose, recorded in the audit log.
            </label>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <Input
                id={`purpose-${report.id}`}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. KYC re-verification for gold loan renewal"
                maxLength={300}
                className="h-8 bg-white text-sm"
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="h-8" disabled={running || purpose.trim().length < MIN_PURPOSE}>
                  {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Show
                </Button>
                <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setPurposeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}

function ExportButton({ icon: Icon, label, onClick }: { icon: typeof Printer; label: string; onClick: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 bg-background"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await onClick()
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
      {label}
    </Button>
  )
}

export function ProfileCard({ profile, branchInfo }: { profile: MemberProfile; branchInfo: BranchInfo | null }) {
  return (
    <div className="mt-3 w-full rounded-lg border bg-background p-3">
      <MemberProfileView profile={profile} />
      <div className="mt-2 flex flex-wrap gap-2">
        <ExportButton icon={FileSpreadsheet} label="Excel" onClick={async () => downloadProfileExcel(profile)} />
        <ExportButton icon={FileText} label="PDF" onClick={() => downloadProfilePdf(profile, branchInfo)} />
        <ExportButton icon={Printer} label="Print" onClick={async () => printProfile(profile, branchInfo)} />
      </div>
    </div>
  )
}

export function ScreenLinks({ links }: { links: ReportScreenLink[] }) {
  if (!links.length) return null
  return (
    <div className="mt-3 w-full">
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">Standard ERP reports</p>
      <div className="flex flex-wrap gap-2">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs hover:bg-muted" title={l.description}>
            <ExternalLink className="h-3 w-3" />
            <span className="font-medium">{l.name}</span>
          </Link>
        ))}
      </div>
    </div>
  )
}
