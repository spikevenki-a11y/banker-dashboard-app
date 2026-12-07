"use client"

import Link from "next/link"
import { Bot, ChevronRight, FileText, User } from "lucide-react"
import { cn } from "@/lib/utils"
import { ReportResultTable } from "./report-result-table"
import type { ChatMessage, ReportLink } from "./types"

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

export function ChatMessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user"
  const hasTable = !!message.result && message.result.rows.length > 0
  const hasLinks = !!message.links?.length
  const wide = hasTable || hasLinks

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
          {hasTable && <ReportResultTable result={message.result!} />}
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
