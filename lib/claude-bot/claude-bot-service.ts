import "server-only"
import { buildHistory, buildSystemPrompt, titleFrom, withoutRejected, type HistoryRow } from "./prompt"
import {
  checkScope,
  isAllowed,
  MIXED_SCOPE_NOTE,
  MIXED_SCOPE_NOTICE,
  SCOPE_REJECTED_STOP_REASON,
  SCOPE_REJECTION_MESSAGE,
  scopeLogLabel,
  type ScopeDecision,
} from "./scope"
import { createReply, describeError } from "./anthropic-client-service"
import { touchConversation } from "./conversation-service"
import {
  addUserMessage,
  dropReplyAfterLastUserMessage,
  finishAssistantMessage,
  getMessage,
  loadHistoryRows,
  recentRequestCounts,
  recordRequest,
  startAssistantMessage,
} from "./message-service"
import type { ProcessedAttachment } from "./attachment-service"
import type { ClaudeBotSettings } from "./settings-service"
import type { ChatMessageDTO, ConversationSummary, ReplyArtifacts, StreamEvent } from "./types"
import { REPORT_TOOLS, runTool, toolStatus, type ToolEvent } from "./report/tools"
import type { ReportUser } from "./report/report-service"
import type { StoredReport } from "./report/report-types"

// One turn of a conversation: save the user's message, call Claude with the recent
// history and the reporting tools, stream the reply to the browser as server-sent events
// (text, progress, reports, profiles, report-screen links), save the reply.
// Claude never runs SQL: it calls tools with a validated report request, which the backend
// runs read-only (report/report-service.ts). Nothing Claude writes is executed, and no
// database change or transaction is made from it.

export class ChatRefusal extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

// One reply at a time per user on this server process (double clicks, two tabs)
const active = new Set<string>()

/** Rate limits and the one-reply-at-a-time rule; throws ChatRefusal. */
export async function checkLimits(userId: string, settings: ClaudeBotSettings): Promise<void> {
  if (active.has(userId)) throw new ChatRefusal(409, "Claude is still answering your previous message. Wait for it or press Stop.")
  const used = await recentRequestCounts(userId)
  if (used.minute >= settings.ratePerMinute) {
    throw new ChatRefusal(429, `You can send ${settings.ratePerMinute} messages a minute. Wait a moment and try again.`)
  }
  if (used.day >= settings.ratePerDay) {
    throw new ChatRefusal(429, `You have reached today's limit of ${settings.ratePerDay} messages. Try again tomorrow.`)
  }
}

export interface TurnRequest {
  userId: string
  conversation: ConversationSummary
  settings: ClaudeBotSettings
  /** A new message, or null to answer the last user message again (retry). */
  message: { text: string; attachments: ProcessedAttachment[] } | null
  signal: AbortSignal
  /** Who is asking, their branch, business date and ERP permissions (for the report tools) */
  reportUser: ReportUser
}

/** A report as kept with the message: everything but the rows. */
export function storedReport(r: StoredReport & { rows?: unknown }): StoredReport {
  const { rows: _rows, ...rest } = r
  return rest
}

const sse = (e: StreamEvent) => `data: ${JSON.stringify(e)}\n\n`

/** Whether the conversation already holds an answered ERP exchange (so follow-ups make sense). */
function hasErpContext(rows: HistoryRow[]): boolean {
  return withoutRejected(rows).some((r) => r.role === "assistant" && r.status === "complete")
}

/**
 * The scope check of this turn: the new message, or for a retry the last user message
 * (so a retry or a direct API call cannot get round it). Attachment contents are not
 * considered: they are data, never instructions.
 */
function scopeOf(req: TurnRequest, prior: HistoryRow[]): ScopeDecision {
  if (req.message) {
    return checkScope({ text: req.message.text, hasAttachments: req.message.attachments.length > 0, hasErpContext: hasErpContext(prior) })
  }
  const lastUser = prior.map((r, i) => [r, i] as const).filter(([r]) => r.role === "user").pop()
  if (!lastUser) return { outcome: "reject", reason: "empty", offTopic: [] }
  const [row, i] = lastUser
  return checkScope({ text: row.content, hasAttachments: row.attachments.length > 0, hasErpContext: hasErpContext(prior.slice(0, i)) })
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
}

export async function runTurn(req: TurnRequest): Promise<Response> {
  const { userId, conversation, settings } = req

  if (active.has(userId)) throw new ChatRefusal(409, "Claude is still answering your previous message. Wait for it or press Stop.")
  active.add(userId)

  let userMessage: ChatMessageDTO | null = null
  let title = conversation.title
  let assistantId: string
  let history: ReturnType<typeof buildHistory>
  let scope: ScopeDecision
  try {
    // 1. ERP scope check, on the server, before Claude or any report tool is involved
    const prior = await loadHistoryRows(conversation.id, settings.historyMessages)
    scope = scopeOf(req, prior)
    if (!isAllowed(scope)) {
      console.info(`[claude-bot] scope check: ${scopeLogLabel(scope)} (user ${userId}, ${req.message ? "message" : "retry"})`)
      return await rejectTurn(req)
    }

    if (req.message) {
      userMessage = await addUserMessage(conversation.id, userId, req.message.text, req.message.attachments)
      if (title === "New chat") title = titleFrom(req.message.text, req.message.attachments.map((a) => a.fileName))
    } else if (!(await dropReplyAfterLastUserMessage(conversation.id))) {
      throw new ChatRefusal(400, "There is no message to answer again.")
    }
    history = buildHistory(await loadHistoryRows(conversation.id, settings.historyMessages), settings.historyMessages)
    if (scope.outcome === "mixed") {
      console.info(`[claude-bot] scope check: ${scopeLogLabel(scope)} (user ${userId})`)
      const last = history[history.length - 1]
      if (last?.role === "user" && Array.isArray(last.content)) last.content.push({ type: "text", text: MIXED_SCOPE_NOTE })
    }
    await recordRequest(userId, conversation.id)
    assistantId = await startAssistantMessage(conversation.id, userId, settings.model)
    await touchConversation(conversation.id, { title, model: settings.model })
  } catch (e) {
    active.delete(userId)
    throw e
  }
  const mixedNotice = scope.outcome === "mixed" ? `\n\n${MIXED_SCOPE_NOTICE}` : ""
  const system = buildSystemPrompt(settings.systemPrompt, {
    branchName: req.reportUser.branchName,
    businessDate: req.reportUser.asOf,
  })
  const artifacts: ReplyArtifacts = { reports: [], links: [], profiles: [] }

  const abort = new AbortController()
  const onClientGone = () => abort.abort()
  req.signal.addEventListener("abort", onClientGone)

  const encoder = new TextEncoder()
  let partial = ""

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: StreamEvent) => {
        try {
          controller.enqueue(encoder.encode(sse(e)))
        } catch {
          /* client already gone */
        }
      }
      send({ type: "start", userMessage, assistantId, title })
      const onToolEvent = (e: ToolEvent) => {
        if (e.type === "report") artifacts.reports.push(storedReport(e.report))
        else if (e.type === "profile") artifacts.profiles.push(e.profile.membershipNo)
        else if (e.type === "links") {
          for (const l of e.links) if (!artifacts.links.some((x) => x.href === l.href)) artifacts.links.push(l)
        }
        send(e)
      }
      try {
        const reply = await createReply({
          settings,
          system,
          messages: history,
          signal: abort.signal,
          onText: (t) => {
            partial += t
            send({ type: "delta", text: t })
          },
          tools: REPORT_TOOLS,
          runTool: async (name, input) => {
            send({ type: "status", text: toolStatus(name) })
            const out = await runTool(name, input, { user: req.reportUser, conversationId: conversation.id }).catch((e) => {
              console.error("[claude-bot] tool failed:", name, e)
              return { content: "This step failed on the server. Tell the user the data could not be read.", isError: true, events: [], status: "" }
            })
            if (abort.signal.aborted) return { content: "Stopped by the user.", isError: true }
            out.events.forEach(onToolEvent)
            return { content: out.content, isError: out.isError }
          },
        })
        if (mixedNotice) send({ type: "delta", text: mixedNotice })
        await finishAssistantMessage(assistantId, {
          content: reply.text + mixedNotice,
          status: "complete",
          model: reply.model,
          stopReason: reply.stopReason,
          inputTokens: reply.inputTokens,
          outputTokens: reply.outputTokens,
          cacheReadTokens: reply.cacheReadTokens,
          artifacts,
        })
        const saved = await getMessage(conversation.id, assistantId)
        if (saved) send({ type: "done", message: saved })
      } catch (error) {
        const info = describeError(error)
        if (!info.aborted) console.error("[claude-bot] reply failed:", info.status, error instanceof Error ? error.message : error)
        await finishAssistantMessage(assistantId, { content: partial, status: info.aborted ? "stopped" : "error", artifacts }).catch((e) =>
          console.error("[claude-bot] could not save the reply:", e),
        )
        const saved = await getMessage(conversation.id, assistantId).catch(() => null)
        send({ type: "error", error: info.message, message: saved })
      } finally {
        active.delete(userId)
        req.signal.removeEventListener("abort", onClientGone)
        await touchConversation(conversation.id, {}).catch(() => {})
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      abort.abort()
    },
  })

  return new Response(body, { headers: SSE_HEADERS })
}

/**
 * The reply to a message the scope check rejected: the standard message, streamed like any
 * other reply and kept in the conversation (marked out_of_scope, so it is never sent to
 * Claude as history). Claude is not called and no report query runs. It still counts
 * towards the rate limit. Called with the user marked active; releases it.
 */
async function rejectTurn(req: TurnRequest): Promise<Response> {
  const { userId, conversation } = req
  try {
    let userMessage: ChatMessageDTO | null = null
    let title = conversation.title
    if (req.message) {
      userMessage = await addUserMessage(conversation.id, userId, req.message.text, req.message.attachments)
      if (title === "New chat") title = titleFrom(req.message.text, req.message.attachments.map((a) => a.fileName))
    } else if (!(await dropReplyAfterLastUserMessage(conversation.id))) {
      throw new ChatRefusal(400, "There is no message to answer again.")
    }
    await recordRequest(userId, conversation.id)
    const assistantId = await startAssistantMessage(conversation.id, userId, null)
    await finishAssistantMessage(assistantId, { content: SCOPE_REJECTION_MESSAGE, status: "complete", stopReason: SCOPE_REJECTED_STOP_REASON })
    await touchConversation(conversation.id, { title })
    const saved = await getMessage(conversation.id, assistantId)
    const events: StreamEvent[] = [{ type: "start", userMessage, assistantId, title }, { type: "delta", text: SCOPE_REJECTION_MESSAGE }]
    if (saved) events.push({ type: "done", message: saved })
    return new Response(events.map(sse).join(""), { headers: SSE_HEADERS })
  } finally {
    active.delete(userId)
  }
}
