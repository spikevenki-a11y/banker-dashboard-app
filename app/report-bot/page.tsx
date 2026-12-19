"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Bot, GraduationCap, LayoutList, Sparkles, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/lib/auth-context"
import { removeChip } from "@/lib/report-bot/describe"
import { useBranchInfo } from "../reports/_components/use-branch-info"
import { DashboardWrapper } from "../_components/dashboard-wrapper"
import { ChatInput } from "./_components/chat-input"
import { ChatMessageBubble, TypingIndicator, exportMessage, exportTitle, type ExportKind } from "./_components/chat-message"
import type { ChatMessage, Chip, ReportResult, ReportSpec } from "./_components/types"

const SUGGESTIONS = [
  "All reports",
  "Active members with savings and loan details",
  "Members who have loans but no savings account",
  "Complete member financial summary",
  "Member no 1 details",
  "Scheme wise loan outstanding",
  "Gold loan outstanding with jewel weight",
  "Gold loan outstanding with Aadhaar, PAN and address",
  "Members with overdue gold loans and contact details",
  "FD maturing next month",
  "Village wise member count",
  "Pending loan dues this month",
  "Trial balance as on 31-03-2026",
]

// "export to excel", "download pdf", "print it" — acts on the last report in the conversation
const EXPORT_COMMAND = /^\s*(?:please\s+|pls\s+)?(?:(?:export|download|save|send|give me|get)\s+)?(?:it|this|that|them|the report|this report|report|the result|results|the list)?\s*(?:to|as|in|into)?\s*(?:an?\s+)?(excel|xls|xlsx|spreadsheet|sheet|pdf)(?:\s+(?:file|format|please))?\s*[.!]?\s*$|^\s*(?:please\s+)?(print)(?:\s+(?:it|this|that|the report|this report|report|the list))?\s*[.!]?\s*$/i

// ---- keep the conversation while the user opens a report screen and comes Back (this tab only)
const STORE_PREFIX = "report-bot-chat:"
const KEEP_ROWS = 1000 // bigger answers are kept without rows and can be run again
const KEEP_MESSAGES = 40

function storeKey(user: { userId?: string; branch?: string } | null) {
  return user?.userId ? `${STORE_PREFIX}${user.userId}:${user.branch ?? ""}` : null
}

function saveChat(key: string, messages: ChatMessage[]) {
  // unmasked personal data is never stored in the browser: those answers are kept without rows
  const slim = messages.slice(-KEEP_MESSAGES).map((m) =>
    m.result && (m.result.rows.length > KEEP_ROWS || m.kyc?.revealed) ? { ...m, result: undefined, stale: true } : m,
  )
  try {
    sessionStorage.setItem(key, JSON.stringify(slim))
  } catch {
    // storage full: keep the conversation text and reports, drop all rows
    try {
      sessionStorage.setItem(key, JSON.stringify(slim.map((m) => (m.result ? { ...m, result: undefined, stale: true } : m))))
    } catch { /* storage unavailable */ }
  }
}

function loadChat(key: string): ChatMessage[] | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const list = JSON.parse(raw) as ChatMessage[]
    return list.length ? list.map((m) => ({ ...m, at: new Date(m.at) })) : null
  } catch {
    return null
  }
}

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now() + Math.random()))

const welcomeMessage = (): ChatMessage => ({
  id: "welcome",
  role: "bot",
  text:
    "Hello! I'm the Report Bot. Ask me for a report in plain words — for example \"scheme wise loan outstanding\" — " +
    "and I'll fetch it from your branch's data: loans, collections, dues, gold securities, members, shares, savings, deposits, " +
    "RD, pigmy, day book, trial balance, day-end balances, interest accruals, savings interest runs, other ledgers, " +
    "nominees, KYC, sureties, property / vehicle / insurance securities, lockers and locker history, fixed assets, " +
    "schemes & rates, gold rate, appraisers and member change history.\n\n" +
    "After an answer you can change it in a few words — \"now for Bhavani\", \"only npa\", \"village wise\", \"as on 31-03-2026\" — " +
    "or click ✕ on any chip to remove it. Search, sort, choose columns, then download as Excel / PDF or print — or just type \"export to excel\".\n\n" +
    "Borrowers: \"gold loan outstanding with aadhaar, pan and address\" gives each loan with principal, interest, penal and total outstanding " +
    "as on the Loan Collection screen. Aadhaar / PAN / address follow your KYC access (masked by default).\n\n" +
    "Members: \"active members with savings and loan details\", \"members who have loans but no savings\", " +
    "\"members with savings balance above 50000\", \"complete member financial summary\", or one member's full profile: \"member no 101 details\" / \"profile of Ravi Kumar\".\n\n" +
    "You can also open any report screen by name — \"day book\", \"balance sheet\", \"loan demand notice\" — or type \"all reports\" to see them all.",
  at: new Date(),
})

export default function ReportBotPage() {
  const { user } = useAuth()
  const branchInfo = useBranchInfo()
  const [messages, setMessages] = useState<ChatMessage[]>(() => [welcomeMessage()])
  const key = storeKey(user)
  const restored = useRef<string | null>(null)

  // restore once the user is known, then save on every change
  useEffect(() => {
    if (!key || restored.current === key) return
    restored.current = key
    const saved = loadChat(key)
    if (saved) setMessages(saved)
  }, [key])
  useEffect(() => {
    if (key && restored.current === key) saveChat(key, messages)
  }, [key, messages])
  const [loading, setLoading] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Keep the latest message in view
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
  }, [messages, loading])

  // Cancel an in-flight request when leaving the page
  useEffect(() => () => abortRef.current?.abort(), [])

  const addMessage = (m: Omit<ChatMessage, "id" | "at">) =>
    setMessages((prev) => [...prev, { ...m, id: newId(), at: new Date() }])

  // what each report table has on view (columns chosen, rows searched / sorted) — exported as seen
  const views = useRef(new Map<string, ReportResult>())
  const onView = useCallback((m: ChatMessage, v: ReportResult) => { views.current.set(m.id, v) }, [])

  /** "export to excel" / "download pdf" / "print" typed in the chat */
  const runExportCommand = async (kind: ExportKind) => {
    const target = [...messages].reverse().find((m) => m.role === "bot" && ((m.result && m.result.rows.length > 0) || m.profile))
    if (!target) {
      addMessage({ role: "bot", text: "There is no report in this conversation to export yet. Ask for one first, e.g. \"active members with savings details\"." })
      return
    }
    const name = target.profile ? `the profile of member ${target.profile.membershipNo}` : exportTitle(target).title
    try {
      await exportMessage(target, kind, branchInfo, views.current.get(target.id))
      const rows = views.current.get(target.id)?.rows.length ?? target.result?.rows.length
      addMessage({
        role: "bot",
        text: kind === "print" ? `Opened ${name} for printing.` : `Downloaded ${name} as ${kind === "xls" ? "Excel" : "PDF"}${rows !== undefined && !target.profile ? ` (${rows.toLocaleString("en-IN")} rows, as shown)` : ""}.`,
      })
    } catch {
      addMessage({ role: "bot", text: "The export failed. Try the Excel / PDF / Print buttons under the report.", error: true })
    }
  }

  // the last report answered — follow-up questions ("now for Bhavani", "only npa") change it
  const lastSpec = (): ReportSpec | undefined => [...messages].reverse().find((m) => m.role === "bot" && m.spec)?.spec

  // purpose stated for unmasked data: sent again only with follow-ups of that unmasked report
  const purposeRef = useRef<string | null>(null)

  const ask = async (payload: Record<string, unknown>) => {
    const carriesReveal = !!((payload.spec as ReportSpec | undefined)?.reveal || (payload.previous as ReportSpec | undefined)?.reveal)
    if (carriesReveal && purposeRef.current && !payload.purpose) payload = { ...payload, purpose: purposeRef.current }
    if (!carriesReveal && !payload.purpose) purposeRef.current = null
    setLoading(true)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const res = await fetch("/api/report-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const data = await res.json().catch(() => ({}))

      if (res.status === 401) {
        addMessage({ role: "bot", text: "Your session has expired. Please sign in again.", error: true })
      } else if (!res.ok || data.error) {
        addMessage({ role: "bot", text: data.error ?? "Something went wrong while running the report.", error: true })
      } else if (data.profile) {
        addMessage({ role: "bot", text: data.reply ?? "Member profile", profile: data.profile })
      } else if (data.ask && data.needPurpose) {
        addMessage({ role: "bot", text: data.ask, understood: data.understood, needPurpose: payload })
      } else if (data.ask) {
        addMessage({ role: "bot", text: data.ask, links: data.links, corrections: data.corrections?.length ? data.corrections : undefined })
      } else {
        addMessage({
          role: "bot",
          text: data.reply ?? "Here is your report.",
          result: data.headers ? { headers: data.headers, rows: data.rows ?? [], totals: data.totals ?? {}, rowCount: data.rowCount ?? 0 } : undefined,
          spec: data.spec,
          understood: data.understood,
          chips: data.chips,
          corrections: data.corrections?.length ? data.corrections : undefined,
          links: data.links?.length ? data.links : undefined,
          kyc: data.kyc,
        })
        if (payload.purpose && data.kyc?.revealed) purposeRef.current = String(payload.purpose)
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") return
      addMessage({ role: "bot", text: "Couldn't reach the server. Check your connection and try again.", error: true })
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setLoading(false)
      inputRef.current?.focus()
    }
  }

  const send = async (text: string) => {
    if (loading) return
    addMessage({ role: "user", text })
    const cmd = text.match(EXPORT_COMMAND)
    if (cmd) {
      const word = (cmd[1] ?? cmd[2] ?? "").toLowerCase()
      await runExportCommand(word === "print" ? "print" : word === "pdf" ? "pdf" : "xls")
      return
    }
    await ask({ message: text, previous: lastSpec() })
  }

  /** ✕ on a chip: run the same report without that part */
  const onRemoveChip = async (m: ChatMessage, chip: Chip) => {
    if (loading || !m.spec) return
    addMessage({ role: "user", text: `Remove “${chip.label}”` })
    await ask({ spec: removeChip(m.spec, chip) })
  }

  /** purpose entered for unmasked Aadhaar / PAN / address: send the same request with it */
  const onPurpose = async (m: ChatMessage, purpose: string) => {
    if (loading || !m.needPurpose) return
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, needPurpose: undefined } : x)))
    addMessage({ role: "user", text: `Purpose: ${purpose}` })
    await ask({ ...m.needPurpose, purpose })
  }

  const onRerun = async (m: ChatMessage) => {
    if (loading || !m.spec) return
    addMessage({ role: "user", text: "Run again" })
    await ask({ spec: m.spec })
  }

  const clear = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setLoading(false)
    setMessages([welcomeMessage()])
    purposeRef.current = null
    if (key) sessionStorage.removeItem(key)
    inputRef.current?.focus()
  }

  const showSuggestions = messages.length === 1 && !loading

  return (
    <DashboardWrapper>
      <div className="mx-auto flex h-full min-h-[420px] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Bot className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-foreground">Report Bot</h1>
              <p className="truncate text-xs text-muted-foreground">Ask for reports in plain language</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => send("All reports")} disabled={loading} title="List every report screen">
              <LayoutList className="h-4 w-4" />
              <span className="hidden sm:inline">All reports</span>
            </Button>
            {user?.role === "admin" && (
              <Button variant="outline" size="sm" asChild>
                <Link href="/report-bot/teach" title="Teach the bot new words and phrases">
                  <GraduationCap className="h-4 w-4" />
                  Teach
                </Link>
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={clear} disabled={messages.length === 1 && !loading}>
              <Trash2 className="h-4 w-4" />
              <span className="hidden sm:inline">Clear conversation</span>
              <span className="sm:hidden">Clear</span>
            </Button>
          </div>
        </div>

        {/* Messages */}
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6" aria-live="polite">
          {messages.map((m) => (
            <ChatMessageBubble key={m.id} message={m} branchInfo={branchInfo} onRemoveChip={onRemoveChip} onRerun={onRerun} busy={loading} onView={onView} onPurpose={onPurpose} />
          ))}
          {loading && <TypingIndicator />}

          {showSuggestions && (
            <div className="flex flex-wrap gap-2 pl-11">
              {SUGGESTIONS.map((s) => (
                <Button key={s} variant="outline" size="sm" className="h-auto rounded-full py-1.5 text-xs" onClick={() => send(s)}>
                  <Sparkles className="h-3 w-3 text-primary" />
                  {s}
                </Button>
              ))}
            </div>
          )}
        </div>

        {/* Input */}
        <div className="border-t border-border bg-muted/30 px-4 py-3 sm:px-6">
          <ChatInput ref={inputRef} onSend={send} disabled={loading} />
          <p className="mt-1.5 hidden text-[11px] text-muted-foreground sm:block">
            Press Enter to send, Shift + Enter for a new line.
          </p>
        </div>
      </div>
    </DashboardWrapper>
  )
}
