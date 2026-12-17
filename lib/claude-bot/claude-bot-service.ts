import "server-only"
import { buildHistory, buildSystemPrompt, titleFrom } from "./prompt"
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

export async function runTurn(req: TurnRequest): Promise<Response> {
  const { userId, conversation, settings } = req

  if (active.has(userId)) throw new ChatRefusal(409, "Claude is still answering your previous message. Wait for it or press Stop.")
  active.add(userId)

  let userMessage: ChatMessageDTO | null = null
  let title = conversation.title
  let assistantId: string
  let history: ReturnType<typeof buildHistory>
  try {
    if (req.message) {
      userMessage = await addUserMessage(conversation.id, userId, req.message.text, req.message.attachments)
      if (title === "New chat") title = titleFrom(req.message.text, req.message.attachments.map((a) => a.fileName))
    } else if (!(await dropReplyAfterLastUserMessage(conversation.id))) {
      throw new ChatRefusal(400, "There is no message to answer again.")
    }
    history = buildHistory(await loadHistoryRows(conversation.id, settings.historyMessages), settings.historyMessages)
    await recordRequest(userId, conversation.id)
    assistantId = await startAssistantMessage(conversation.id, userId, settings.model)
    await touchConversation(conversation.id, { title, model: settings.model })
  } catch (e) {
    active.delete(userId)
    throw e
  }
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
        await finishAssistantMessage(assistantId, {
          content: reply.text,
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

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  })
}
