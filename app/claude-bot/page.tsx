"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Eraser, History, Loader2, Settings2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AccessDenied } from "@/components/access-denied"
import { popup } from "@/lib/popup"
import { cn } from "@/lib/utils"
import type { ClaudeBotClientInfo, ConversationSummary, StreamEvent } from "@/lib/claude-bot/types"
import type { ExportFormat, ReportPayload } from "@/lib/claude-bot/report/report-types"
import { useBranchInfo } from "@/app/reports/_components/use-branch-info"
import { DashboardWrapper } from "../_components/dashboard-wrapper"
import { ApiError, claudeBotApi, streamTurn } from "./_components/api"
import { Composer } from "./_components/composer"
import { ConversationList } from "./_components/conversation-list"
import { MessageItem, type UiMessage } from "./_components/message-item"
import type { Exporter } from "./_components/report-card"

// Claude Bot: the ERP Database Intelligence and Reporting Assistant. Claude understands the
// question and plans the report; the server runs it read-only against the ERP database with the
// user's permissions and the ERP's own calculations (lib/claude-bot/report/).
// Separate from the Report Bot (/report-bot): its own route, API, tables and permissions.
// Conversations live on the server; report rows only in this page's memory.

const STARTERS = [
  "Branch-wise gold loan outstanding with interest and penal as on today",
  "List NPA loans above ₹2 lakh with member name, village and overdue days",
  "Village-wise count of members without PAN",
  "Savings deposits and withdrawals month-wise for this financial year",
]

type AccessState = { status: "loading" } | { status: "denied" } | { status: "ready"; info: ClaudeBotClientInfo }

const tempId = () => "tmp-" + Math.random().toString(36).slice(2)

export default function ClaudeBotPage() {
  const [state, setState] = useState<AccessState>({ status: "loading" })

  useEffect(() => {
    fetch("/api/claude-bot/access", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setState(d?.access?.view ? { status: "ready", info: d as ClaudeBotClientInfo } : { status: "denied" }))
      .catch(() => setState({ status: "denied" }))
  }, [])

  return (
    <DashboardWrapper>
      {state.status === "loading" ? (
        <div className="flex h-full items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : state.status === "denied" ? (
        <AccessDenied />
      ) : (
        <ClaudeBotChat info={state.info} />
      )}
    </DashboardWrapper>
  )
}

function ClaudeBotChat({ info }: { info: ClaudeBotClientInfo }) {
  const { access } = info
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [search, setSearch] = useState("")
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [hasOlder, setHasOlder] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [busy, setBusy] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const branchInfo = useBranchInfo()
  // export functions of the report cards that have rows on screen, newest last
  const exporters = useRef(new Map<string, Exporter>())
  const registerExporter = useCallback((id: string, fn: Exporter | null) => {
    exporters.current.delete(id)
    if (fn) exporters.current.set(id, fn)
  }, [])
  const exportLatest = async (format: ExportFormat) => {
    const latest = [...exporters.current.values()].pop()
    if (!latest || !(await latest(format))) {
      void popup.error("There is no report on screen to export. Run the report again first.", { title: "Claude Bot" })
    }
  }
  const onReportResult = useCallback((messageId: string, report: ReportPayload) => {
    const { rows, ...stored } = report
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              reportRows: { ...m.reportRows, [report.id]: rows },
              reportUpdates: { ...m.reportUpdates, [report.id]: stored },
              askPurpose: m.askPurpose?.filter((x) => x !== report.id),
            }
          : m,
      ),
    )
  }, [])
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  const activeTitle = conversations.find((c) => c.id === activeId)?.title ?? (activeId ? "Conversation" : "New chat")

  // ---- history list (search is debounced)
  const loadList = useCallback(
    async (q: string, cursor: string | null) => {
      if (!access.history) return
      setListLoading(true)
      try {
        const page = await claudeBotApi.list(q, cursor)
        setConversations((prev) => (cursor ? [...prev, ...page.conversations] : page.conversations))
        setNextCursor(page.nextCursor)
      } catch (e) {
        if (!cursor) setConversations([])
        console.error(e)
      } finally {
        setListLoading(false)
      }
    },
    [access.history],
  )

  useEffect(() => {
    const t = setTimeout(() => void loadList(search, null), search ? 300 : 0)
    return () => clearTimeout(t)
  }, [search, loadList])

  // ---- scrolling: follow the reply unless the user has scrolled up
  const onScroll = () => {
    const el = scrollRef.current
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }
  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [messages])

  // ---- open a conversation
  const openConversation = async (id: string) => {
    if (busy) abortRef.current?.abort()
    setHistoryOpen(false)
    setActiveId(id)
    setMessages([])
    setLoadingMessages(true)
    try {
      const page = await claudeBotApi.messages(id)
      setMessages(page.messages)
      setHasOlder(page.hasMore)
      stickToBottom.current = true
    } catch (e) {
      void popup.error(e)
      setActiveId(null)
    } finally {
      setLoadingMessages(false)
    }
  }

  const loadOlder = async () => {
    if (!activeId || !messages.length) return
    const el = scrollRef.current
    const before = el ? el.scrollHeight - el.scrollTop : 0
    setLoadingMessages(true)
    try {
      const page = await claudeBotApi.messages(activeId, messages[0].id)
      stickToBottom.current = false
      setMessages((prev) => [...page.messages, ...prev])
      setHasOlder(page.hasMore)
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - before
      })
    } catch (e) {
      void popup.error(e)
    } finally {
      setLoadingMessages(false)
    }
  }

  const newChat = () => {
    if (busy) abortRef.current?.abort()
    setActiveId(null)
    setMessages([])
    setHasOlder(false)
    setHistoryOpen(false)
  }

  // ---- one streamed turn; resolves true once the server accepted the message
  const runTurn = (conversationId: string, payload: { text: string; files: File[] } | { retry: true }, optimistic: UiMessage[]) =>
    new Promise<boolean>((accepted) => {
      const controller = new AbortController()
      abortRef.current = controller
      setBusy(true)
      stickToBottom.current = true
      let assistantId = tempId()
      const placeholder: UiMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        status: "complete",
        model: null,
        inputTokens: null,
        outputTokens: null,
        createdAt: new Date().toISOString(),
        attachments: [],
        artifacts: null,
        streaming: true,
      }
      const tempIds = new Set([...optimistic.map((m) => m.id), assistantId])
      setMessages((prev) => [...prev, ...optimistic, placeholder])

      const patchAssistant = (fn: (m: UiMessage) => UiMessage) =>
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? fn(m) : m)))

      const onEvent = (e: StreamEvent) => {
        if (e.type === "start") {
          accepted(true)
          const oldId = assistantId
          assistantId = e.assistantId
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id === oldId) return { ...m, id: e.assistantId }
              if (e.userMessage && m.role === "user" && tempIds.has(m.id)) return e.userMessage
              return m
            }),
          )
          setConversations((prev) => {
            const now = new Date().toISOString()
            const found = prev.find((c) => c.id === conversationId)
            const updated = found ? { ...found, title: e.title, updatedAt: now } : null
            return updated ? [updated, ...prev.filter((c) => c.id !== conversationId)] : prev
          })
        } else if (e.type === "delta") {
          patchAssistant((m) => ({ ...m, content: m.content + e.text, statusText: undefined }))
        } else if (e.type === "status") {
          patchAssistant((m) => ({ ...m, statusText: e.text }))
        } else if (e.type === "report") {
          const { rows, ...stored } = e.report
          patchAssistant((m) => ({
            ...m,
            statusText: undefined,
            artifacts: { reports: [...(m.artifacts?.reports ?? []), stored], links: m.artifacts?.links ?? [], profiles: m.artifacts?.profiles ?? [] },
            reportRows: { ...m.reportRows, [stored.id]: rows },
            askPurpose: e.needPurpose ? [...(m.askPurpose ?? []), stored.id] : m.askPurpose,
          }))
        } else if (e.type === "profile") {
          patchAssistant((m) => ({
            ...m,
            statusText: undefined,
            profilesLive: [...(m.profilesLive ?? []), e.profile],
            artifacts: { reports: m.artifacts?.reports ?? [], links: m.artifacts?.links ?? [], profiles: [...(m.artifacts?.profiles ?? []), e.profile.membershipNo] },
          }))
        } else if (e.type === "links") {
          patchAssistant((m) => ({
            ...m,
            statusText: undefined,
            artifacts: {
              reports: m.artifacts?.reports ?? [],
              profiles: m.artifacts?.profiles ?? [],
              links: [...(m.artifacts?.links ?? []), ...e.links.filter((l) => !m.artifacts?.links.some((x) => x.href === l.href))],
            },
          }))
        } else if (e.type === "export") {
          // after the card has rendered
          setTimeout(() => void exportLatest(e.format), 0)
        } else if (e.type === "done") {
          // keep what only this page holds (rows, live profiles, purpose prompts)
          patchAssistant((m) => ({ ...e.message, reportRows: m.reportRows, reportUpdates: m.reportUpdates, askPurpose: m.askPurpose, profilesLive: m.profilesLive }))
        } else if (e.type === "error") {
          patchAssistant((m) => ({
            ...(e.message ?? m),
            artifacts: e.message?.artifacts ?? m.artifacts,
            reportRows: m.reportRows,
            reportUpdates: m.reportUpdates,
            askPurpose: m.askPurpose,
            profilesLive: m.profilesLive,
            streaming: false,
            statusText: undefined,
            errorText: e.message?.status === "stopped" ? undefined : e.error,
          }))
        }
      }

      streamTurn(conversationId, payload, onEvent, controller.signal)
        .catch((err) => {
          if (controller.signal.aborted) {
            patchAssistant((m) => ({ ...m, streaming: false, status: "stopped" }))
            accepted(true)
            return
          }
          if (err instanceof ApiError) {
            // refused before anything was saved: take the optimistic messages back
            setMessages((prev) => prev.filter((m) => !tempIds.has(m.id)))
            void popup.error(err.message, { title: "Claude Bot" })
            accepted(false)
            return
          }
          patchAssistant((m) => ({ ...m, streaming: false, errorText: "The connection was lost. Press Retry to try again." }))
          accepted(true)
        })
        .finally(() => {
          patchAssistant((m) => ({ ...m, streaming: false, statusText: undefined }))
          setBusy(false)
          if (abortRef.current === controller) abortRef.current = null
        })
    })

  const send = async (text: string, files: File[]): Promise<boolean> => {
    if (busy) return false
    let id = activeId
    if (!id) {
      if (!access.start) {
        void popup.error("You do not have permission to start a new conversation.")
        return false
      }
      try {
        const { conversation } = await claudeBotApi.create()
        id = conversation.id
        setActiveId(id)
        setConversations((prev) => [conversation, ...prev])
      } catch (e) {
        void popup.error(e)
        return false
      }
    }
    const optimistic: UiMessage = {
      id: tempId(),
      role: "user",
      content: text,
      status: "complete",
      model: null,
      inputTokens: null,
      outputTokens: null,
      createdAt: new Date().toISOString(),
      attachments: files.map((f, i) => ({ id: `f${i}`, fileName: f.name, mediaType: f.type, sizeBytes: f.size })),
      artifacts: null,
    }
    return runTurn(id, { text, files }, [optimistic])
  }

  const retry = () => {
    if (!activeId || busy) return
    // drop the reply (if any) after the last user message; the server does the same
    setMessages((prev) => {
      const lastUser = prev.map((m) => m.role).lastIndexOf("user")
      return prev.slice(0, lastUser + 1)
    })
    void runTurn(activeId, { retry: true }, [])
  }

  const stop = () => abortRef.current?.abort()

  // ---- conversation management
  const rename = async (id: string, title: string) => {
    try {
      const { conversation } = await claudeBotApi.rename(id, title)
      setConversations((prev) => prev.map((c) => (c.id === id ? conversation : c)))
    } catch (e) {
      void popup.error(e)
    }
  }

  const remove = async (id: string) => {
    const ok = await popup.confirm({
      title: "Delete conversation",
      message: "Delete this conversation and its attachments? This cannot be undone.",
      confirmText: "Delete",
      destructive: true,
      onConfirm: () => claudeBotApi.remove(id),
    })
    if (!ok) return
    setConversations((prev) => prev.filter((c) => c.id !== id))
    if (id === activeId) newChat()
  }

  const removeAll = async () => {
    const ok = await popup.confirm({
      title: "Delete all chats",
      message: "Delete all of your Claude Bot conversations and their attachments? This cannot be undone.",
      confirmText: "Delete all",
      destructive: true,
      onConfirm: () => claudeBotApi.removeAll(),
    })
    if (!ok) return
    setConversations([])
    setNextCursor(null)
    newChat()
  }

  const clearChat = async () => {
    if (!activeId) return
    const id = activeId
    const ok = await popup.confirm({
      title: "Clear conversation",
      message: "Remove all messages from this conversation? The conversation itself stays in your history.",
      confirmText: "Clear",
      destructive: true,
      onConfirm: () => claudeBotApi.clear(id),
    })
    if (ok) {
      setMessages([])
      setHasOlder(false)
    }
  }

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant")
  const lastIsUser = messages.length > 0 && messages[messages.length - 1].role === "user"
  const canSend = access.send && info.configured

  return (
    <div className="relative mx-auto flex h-full min-h-[460px] w-full max-w-6xl overflow-hidden rounded-lg border border-border bg-card shadow-sm">
      {/* History */}
      <aside
        className={cn(
          "w-64 shrink-0 border-r bg-muted/20",
          historyOpen ? "absolute inset-y-0 left-0 z-20 flex w-72 bg-card shadow-lg md:static md:w-64 md:shadow-none" : "hidden md:flex",
        )}
        aria-label="Conversation history"
      >
        <div className="flex w-full flex-col">
          <ConversationList
            access={access}
            conversations={conversations}
            activeId={activeId}
            search={search}
            loading={listLoading}
            hasMore={Boolean(nextCursor)}
            onSearch={setSearch}
            onSelect={(id) => void openConversation(id)}
            onNew={newChat}
            onRename={rename}
            onDelete={(id) => void remove(id)}
            onDeleteAll={() => void removeAll()}
            onLoadMore={() => void loadList(search, nextCursor)}
          />
        </div>
      </aside>

      {/* Chat */}
      <section className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button variant="ghost" size="icon" className="h-8 w-8 md:hidden" onClick={() => setHistoryOpen((v) => !v)} aria-label="Show conversation history">
              <History className="h-4 w-4" />
            </Button>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold">Claude Bot</h1>
              <p className="truncate text-xs text-muted-foreground">{activeTitle}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {access.delete && activeId && messages.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => void clearChat()} disabled={busy}>
                <Eraser className="h-4 w-4" />
                <span className="hidden sm:inline">Clear</span>
              </Button>
            )}
            {access.settings && (
              <Button variant="outline" size="sm" asChild>
                <Link href="/claude-bot/settings" title="Claude Bot settings">
                  <Settings2 className="h-4 w-4" />
                  <span className="hidden sm:inline">Settings</span>
                </Link>
              </Button>
            )}
          </div>
        </header>

        {!info.installed && (
          <div className="border-b bg-amber-50 px-4 py-2 text-xs text-amber-800">
            Claude Bot is not set up yet: the database script scripts/102_claude_bot.sql must be run first.
          </div>
        )}
        {info.installed && !info.configured && (
          <div className="border-b bg-amber-50 px-4 py-2 text-xs text-amber-800">
            Claude Bot is not configured yet: an administrator must add the Anthropic API key and choose a model
            {access.settings ? (
              <>
                {" "}in{" "}
                <Link href="/claude-bot/settings" className="underline">
                  Settings
                </Link>
              </>
            ) : null}
            .
          </div>
        )}

        <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6" aria-live="polite">
          {hasOlder && (
            <div className="flex justify-center">
              <Button variant="ghost" size="sm" className="text-xs" onClick={() => void loadOlder()} disabled={loadingMessages}>
                Load earlier messages
              </Button>
            </div>
          )}
          {loadingMessages && messages.length === 0 && (
            <div className="flex justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          )}
          {!loadingMessages && messages.length === 0 && (
            <div className="mx-auto max-w-xl py-10 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <Sparkles className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-semibold">Ask for any report on your branch&apos;s data</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Members, savings, deposits, loans, shares, lockers, ledgers, day book and more. Claude plans the report; the figures come
                straight from the ERP database with your permissions and the ERP&apos;s own calculations. Then refine it: add columns,
                filters, grouping or totals, or export it. Claude Bot only reads data — it never changes anything.
              </p>
              {canSend && (
                <div className="mt-5 grid gap-2 sm:grid-cols-2">
                  {STARTERS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void send(s, [])}
                      disabled={busy}
                      className="rounded-lg border bg-background px-3 py-2 text-left text-sm hover:bg-muted"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {messages.map((m) => (
            <MessageItem
              key={m.id}
              message={m}
              canRetry={
                access.send &&
                info.configured &&
                !busy &&
                ((m.role === "assistant" && m.id === lastAssistant?.id && !lastIsUser) || (lastIsUser && m.id === messages[messages.length - 1].id))
              }
              onRetry={retry}
              conversationId={activeId}
              branchInfo={branchInfo}
              canRunReports={access.send && !busy}
              onReportResult={onReportResult}
              registerExporter={registerExporter}
            />
          ))}
        </div>

        <div className="border-t bg-muted/30 px-4 py-3 sm:px-6">
          {access.send ? (
            <Composer info={info} busy={busy} disabled={!info.configured} onSend={send} onStop={stop} />
          ) : (
            <p className="text-center text-xs text-muted-foreground">You can read conversations but do not have permission to send messages.</p>
          )}
          <p className="mt-1.5 hidden text-[11px] text-muted-foreground sm:block">
            Figures come from the ERP database; Claude&apos;s summaries can make mistakes — check the report table. Do not paste passwords or OTPs.
          </p>
        </div>
      </section>
    </div>
  )
}
