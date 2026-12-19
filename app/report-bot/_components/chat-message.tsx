"use client"

import { useCallback, useRef, useState } from "react"
import Link from "next/link"
import { Bot, ChevronRight, Eye, FileSpreadsheet, FileText, Loader2, Lock, Printer, RotateCw, ShieldCheck, SpellCheck, User, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { BranchInfo } from "@/app/reports/_components/use-branch-info"
import { ReportResultTable } from "./report-result-table"
import { downloadExcel, downloadProfileExcel, downloadProfilePdf, downloadReportPdf, printProfile, printReport } from "./export"
import { MemberProfileView } from "./member-profile-view"
import type { ChatMessage, Chip, ReportLink, ReportResult } from "./types"

const timeFormat = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" })

function Avatar({ role }: { role: ChatMessage["role"] }) {
  const Icon = role === "bot" ? Bot : User
  return (
    <div
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
        role === "bot" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
      )}
    >
      <Icon className="h-4 w-4" />
    </div>
  )
}

function ReportLinks({ links }: { links: ReportLink[] }) {
  // grouped only when the list spans several groups ("all reports")
  const groups = [...new Set(links.map((l) => l.group))]
  const grouped = groups.length > 1 && links.length > 4
  return (
    <div className="mt-3 space-y-3">
      {(grouped ? groups : [null]).map((g) => (
        <div key={g ?? "all"}>
          {g && <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</p>}
          <div className="grid gap-1.5 sm:grid-cols-2">
            {links
              .filter((l) => !g || l.group === g)
              .map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className="group flex items-center gap-2.5 rounded-md border border-border bg-background px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                >
                  <FileText className="h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{l.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{l.description}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </Link>
              ))}
          </div>
        </div>
      ))}
    </div>
  )
}

const CHIP_STYLE: Record<Chip["kind"], string> = {
  dataset: "border-primary/40 bg-primary/10 font-semibold text-primary",
  group: "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200",
  summary: "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200",
  filter: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
  date: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  sort: "border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-200",
  column: "border-border bg-background text-muted-foreground",
  reveal: "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200",
}

/** What this answer shows of Aadhaar / PAN / address, decided on the server for the user's access */
function KycNotice({ message }: { message: ChatMessage }) {
  const k = message.kyc
  if (!k) return null
  const hasPersonal = message.result?.headers.some((h) => ["aadhaar", "pan", "address", "permanent_address"].includes(h.key))
  if (k.withheld.length) {
    return (
      <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-300">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Restricted for your role: {k.withheld.join(", ")}. The rest of the report is shown.
      </p>
    )
  }
  if (!hasPersonal) return null
  return k.revealed ? (
    <p className="mt-2 flex items-start gap-1.5 text-xs text-red-700 dark:text-red-300">
      <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      Unmasked for the stated purpose — recorded in the audit log. These rows are not kept when you leave the page.
    </p>
  ) : (
    <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      Aadhaar / PAN masked, address shows the locality. Viewing is recorded in the audit log.
    </p>
  )
}

/** "Why do you need the full numbers?" — sent with the same request again */
function PurposeForm({ onSubmit, disabled }: { onSubmit: (purpose: string) => void; disabled?: boolean }) {
  const [purpose, setPurpose] = useState("")
  const ok = purpose.trim().length >= 10
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={(e) => { e.preventDefault(); if (ok) onSubmit(purpose.trim()) }}
    >
      <Input
        value={purpose}
        onChange={(e) => setPurpose(e.target.value)}
        maxLength={300}
        placeholder="Purpose, e.g. KYC re-verification for gold loan renewal"
        className="h-8 min-w-[240px] flex-1 bg-background text-xs"
        aria-label="Purpose for viewing unmasked data"
      />
      <Button type="submit" size="sm" className="h-8" disabled={!ok || disabled}>Continue</Button>
    </form>
  )
}

/** What the bot understood, as chips. ✕ re-runs the report without that part. */
function UnderstoodChips({ chips, onRemove, disabled }: { chips: Chip[]; onRemove?: (c: Chip) => void; disabled?: boolean }) {
  const main = chips.filter((c) => c.kind !== "column")
  const cols = chips.filter((c) => c.kind === "column")
  const chip = (c: Chip, i: number) => (
    <span key={`${c.kind}-${i}`} className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs", CHIP_STYLE[c.kind])}>
      {c.label}
      {c.removable && onRemove && (
        <button
          type="button"
          onClick={() => onRemove(c)}
          disabled={disabled}
          className="-mr-1 rounded-full p-0.5 opacity-60 hover:bg-black/10 hover:opacity-100 disabled:pointer-events-none"
          aria-label={`Remove ${c.label}`}
          title="Remove and run again"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  )
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground">Understood as:</span>
        {main.map(chip)}
      </div>
      {cols.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Columns:</span>
          {cols.map(chip)}
        </div>
      )}
    </div>
  )
}

export type ExportKind = "xls" | "pdf" | "print"

/** Title and subtitle a report answer is exported with */
export function exportTitle(message: ChatMessage) {
  return {
    title: message.chips?.find((c) => c.kind === "dataset")?.label ?? (message.result ? "Member Search" : "Report"),
    subtitle: message.understood ?? "",
  }
}

/** Export a message's report (what is on view: chosen columns, searched + sorted rows) or its member profile. */
export async function exportMessage(message: ChatMessage, kind: ExportKind, branchInfo: BranchInfo | null, view?: ReportResult) {
  if (message.profile) {
    if (kind === "xls") downloadProfileExcel(message.profile)
    else if (kind === "pdf") await downloadProfilePdf(message.profile, branchInfo)
    else printProfile(message.profile, branchInfo)
    return
  }
  const result = view ?? message.result
  if (!result) return
  const { title, subtitle } = exportTitle(message)
  if (kind === "xls") downloadExcel(result, title, subtitle)
  else if (kind === "pdf") await downloadReportPdf(result, title, subtitle, branchInfo)
  else printReport(result, title, subtitle, branchInfo)
  recordExport(message, kind, result)
}

/** Audit trail of the export (the file holds only what the server already returned, masked as on screen) */
function recordExport(message: ChatMessage, kind: ExportKind, result: ReportResult) {
  if (!message.spec) return
  fetch("/api/report-chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exportLog: { format: kind, spec: message.spec, columns: result.headers.map((h) => h.key), rows: result.rows.length } }),
    keepalive: true,
  }).catch(() => { /* the export itself already happened */ })
}

function ExportButtons({ message, branchInfo, view }: { message: ChatMessage; branchInfo: BranchInfo | null; view: () => ReportResult | undefined }) {
  const [busy, setBusy] = useState<ExportKind | null>(null)
  const rows = view()?.rows.length ?? message.result?.rows.length ?? 0
  const run = async (kind: ExportKind) => {
    setBusy(kind)
    try {
      await exportMessage(message, kind, branchInfo, view())
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <Button variant="outline" size="sm" className="h-8 bg-background" onClick={() => run("xls")} disabled={!!busy}>
        {busy === "xls" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
        Excel
      </Button>
      <Button variant="outline" size="sm" className="h-8 bg-background" onClick={() => run("pdf")} disabled={!!busy}>
        {busy === "pdf" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
        PDF{rows > 1000 ? " (large)" : ""}
      </Button>
      <Button variant="outline" size="sm" className="h-8 bg-background" onClick={() => run("print")} disabled={!!busy}>
        <Printer className="h-4 w-4" />
        Print
      </Button>
    </div>
  )
}

type BubbleProps = {
  message: ChatMessage
  branchInfo?: BranchInfo | null
  /** remove one chip and run the report again */
  onRemoveChip?: (message: ChatMessage, chip: Chip) => void
  /** run a restored report again */
  onRerun?: (message: ChatMessage) => void
  busy?: boolean
  /** receives what the report table has on view, for Excel / PDF / Print and the "export to excel" command */
  onView?: (message: ChatMessage, view: ReportResult) => void
  /** a purpose was entered for unmasked data */
  onPurpose?: (message: ChatMessage, purpose: string) => void
}

export function ChatMessageBubble({ message, branchInfo = null, onRemoveChip, onRerun, busy, onView, onPurpose }: BubbleProps) {
  const isUser = message.role === "user"
  const hasTable = !!message.result && message.result.rows.length > 0
  const hasProfile = !!message.profile
  const viewRef = useRef<ReportResult | undefined>(undefined)
  const handleView = useCallback((v: ReportResult) => { viewRef.current = v; onView?.(message, v) }, [message, onView])
  const hasLinks = !!message.links?.length
  const hasChips = !!message.chips?.length
  const wide = hasTable || hasLinks || hasChips || hasProfile

  return (
    <div className={cn("flex items-start gap-3", isUser && "flex-row-reverse")}>
      <Avatar role={message.role} />
      <div className={cn("flex min-w-0 flex-col", isUser ? "items-end" : "items-start", wide ? "flex-1" : "max-w-[85%] sm:max-w-[75%]")}>
        <div
          className={cn(
            "max-w-full rounded-2xl px-4 py-2.5 text-sm",
            isUser
              ? "rounded-tr-sm bg-primary text-primary-foreground"
              : message.error
                ? "rounded-tl-sm border border-destructive/30 bg-destructive/10 text-destructive"
                : "rounded-tl-sm bg-muted text-foreground",
            wide && "w-full",
          )}
        >
          <p className="whitespace-pre-wrap break-words">{message.text}</p>
          {!!message.corrections?.length && (
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <SpellCheck className="h-3.5 w-3.5" />
              Read {message.corrections.map((c) => `“${c.from}” as “${c.to}”`).join(", ")}
            </p>
          )}
          {hasChips && <UnderstoodChips chips={message.chips!} disabled={busy} onRemove={onRemoveChip && message.spec ? (c) => onRemoveChip(message, c) : undefined} />}
          {message.needPurpose && onPurpose && <PurposeForm disabled={busy} onSubmit={(p) => onPurpose(message, p)} />}
          <KycNotice message={message} />
          {message.stale && message.spec && (
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              Figures from your earlier visit were not kept.
              <Button variant="outline" size="sm" className="h-7 bg-background" onClick={() => onRerun?.(message)} disabled={busy}>
                <RotateCw className="h-3.5 w-3.5" />
                Run again
              </Button>
            </div>
          )}
          {hasTable && <ReportResultTable result={message.result!} onView={handleView} />}
          {hasProfile && <MemberProfileView profile={message.profile!} />}
          {(hasTable || hasProfile) && <ExportButtons message={message} branchInfo={branchInfo} view={() => viewRef.current} />}
          {hasLinks && <ReportLinks links={message.links!} />}
        </div>
        <span className="mt-1 px-1 text-[11px] text-muted-foreground">{timeFormat.format(message.at)}</span>
      </div>
    </div>
  )
}

export function TypingIndicator() {
  return (
    <div className="flex items-start gap-3" role="status" aria-label="Report bot is preparing a reply">
      <Avatar role="bot" />
      <div className="flex items-center gap-1 rounded-2xl rounded-tl-sm bg-muted px-4 py-3.5">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
    </div>
  )
}
