"use client"

import { useState } from "react"
import { AlertTriangle, Check, Copy, FileText, ImageIcon, Loader2, RotateCcw, Sparkles, User } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatBytes } from "@/lib/claude-bot/attachment-validate"
import type { ChatMessageDTO } from "@/lib/claude-bot/types"
import type { BranchInfo } from "@/app/reports/_components/use-branch-info"
import type { MemberProfile, ReportPayload, StoredReport } from "@/lib/claude-bot/report/report-types"
import { Markdown } from "./markdown"
import { ProfileCard, ReportCard, ScreenLinks, type Exporter } from "./report-card"

export type UiMessage = ChatMessageDTO & {
  /** Still being written by Claude. */
  streaming?: boolean
  /** Error text shown under the message (not stored). */
  errorText?: string
  /** The step in progress ("Running the report on the database…") */
  statusText?: string
  /** Rows of the reports run in this browser session, by report id (never stored) */
  reportRows?: Record<string, Record<string, unknown>[]>
  /** A report run again or revealed: its new metadata, by report id */
  reportUpdates?: Record<string, StoredReport>
  /** Reports for which the user asked for full personal data (purpose form open) */
  askPurpose?: string[]
  /** Member profiles shown in this browser session */
  profilesLive?: MemberProfile[]
}

type Props = {
  message: UiMessage
  canRetry: boolean
  onRetry: () => void
  conversationId: string | null
  branchInfo: BranchInfo | null
  canRunReports: boolean
  onReportResult: (messageId: string, report: ReportPayload) => void
  registerExporter: (id: string, fn: Exporter | null) => void
}

export function MessageItem({ message: m, canRetry, onRetry, conversationId, branchInfo, canRunReports, onReportResult, registerExporter }: Props) {
  const [copied, setCopied] = useState(false)
  const isUser = m.role === "user"

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    <div className={cn("group flex gap-3", isUser && "flex-row-reverse")}>
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          isUser ? "bg-primary text-primary-foreground" : "bg-amber-100 text-amber-700",
        )}
        aria-hidden
      >
        {isUser ? <User className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
      </div>
      <div className={cn("flex min-w-0 flex-col gap-1", isUser ? "max-w-[85%] items-end" : hasArtifacts(m) ? "flex-1" : "max-w-[85%]")}>
        <div
          className={cn(
            "rounded-2xl px-4 py-2.5",
            isUser ? "rounded-tr-sm bg-primary text-primary-foreground" : "rounded-tl-sm border bg-card text-card-foreground",
          )}
        >
          {m.attachments.length > 0 && (
            <ul className="mb-2 flex flex-wrap gap-1.5">
              {m.attachments.map((a) => (
                <li
                  key={a.id}
                  className={cn(
                    "flex items-center gap-1 rounded px-1.5 py-0.5 text-xs",
                    isUser ? "bg-primary-foreground/15" : "bg-muted",
                  )}
                  title={`${a.fileName} · ${formatBytes(a.sizeBytes)}`}
                >
                  {a.mediaType.startsWith("image/") ? <ImageIcon className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
                  <span className="max-w-[200px] truncate">{a.fileName}</span>
                </li>
              ))}
            </ul>
          )}
          {isUser ? (
            m.content && <p className="whitespace-pre-wrap break-words text-sm">{m.content}</p>
          ) : m.content ? (
            <Markdown text={m.content} />
          ) : m.streaming ? (
            <TypingDots />
          ) : null}
          {!isUser && m.streaming && m.content && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-foreground/60 align-middle" />}
          {!isUser && m.streaming && m.statusText && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
              <Loader2 className="h-3 w-3 animate-spin" /> {m.statusText}
            </p>
          )}
        </div>

        {!isUser && conversationId &&
          m.artifacts?.reports.map((r) => (
            <ReportCard
              key={r.id}
              conversationId={conversationId}
              report={m.reportUpdates?.[r.id] ?? r}
              rows={m.reportRows?.[r.id]}
              askPurpose={m.askPurpose?.includes(r.id)}
              branchInfo={branchInfo}
              canRun={canRunReports}
              onResult={(rep) => onReportResult(m.id, rep)}
              registerExporter={registerExporter}
            />
          ))}
        {!isUser && m.profilesLive?.map((p) => <ProfileCard key={p.membershipNo} profile={p} branchInfo={branchInfo} />)}
        {!isUser && !m.profilesLive?.length && m.artifacts?.profiles.length ? (
          <p className="text-xs text-muted-foreground">
            Member profile{m.artifacts.profiles.length > 1 ? "s" : ""} shown: {m.artifacts.profiles.join(", ")} — ask again to see current figures.
          </p>
        ) : null}
        {!isUser && m.artifacts?.links.length ? <ScreenLinks links={m.artifacts.links} /> : null}

        {!isUser && (m.status === "stopped" && !m.streaming ? (
          <p className="text-xs text-muted-foreground">Stopped{m.content ? "" : " before Ask Genie replied"}.</p>
        ) : null)}
        {!isUser && (m.errorText || m.status === "error") && !m.streaming && (
          <p className="flex items-center gap-1 text-xs text-destructive">
            <AlertTriangle className="h-3 w-3" />
            {m.errorText ?? "This reply failed."}
          </p>
        )}

        {!m.streaming && (
          <div className={cn("flex items-center gap-1 text-xs text-muted-foreground opacity-70 transition-opacity group-hover:opacity-100")}>
            {m.content && (
              <button type="button" onClick={copy} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground" aria-label="Copy message">
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            )}
            {canRetry && (
              <button type="button" onClick={onRetry} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground" aria-label="Retry">
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            )}
            {!isUser && m.outputTokens != null && (
              <span className="px-1" title={`Input ${m.inputTokens ?? "?"} tokens · output ${m.outputTokens} tokens`}>
                {m.outputTokens.toLocaleString("en-IN")} tokens
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export function TypingDots() {
  return (
    <span className="flex items-center gap-1 py-1" role="status" aria-label="Ask Genie is thinking">
      {[0, 150, 300].map((d) => (
        <span key={d} className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60" style={{ animationDelay: `${d}ms` }} />
      ))}
    </span>
  )
}

const hasArtifacts = (m: UiMessage) =>
  !!(m.artifacts && (m.artifacts.reports.length || m.artifacts.links.length || m.artifacts.profiles.length)) || !!m.profilesLive?.length
