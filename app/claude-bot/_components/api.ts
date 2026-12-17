// Browser side of the Claude Bot API. Everything goes to this app's own server
// (/api/claude-bot/...); the browser never talks to Anthropic and never sees a key.

import type { ChatMessageDTO, ConversationSummary, StreamEvent } from "@/lib/claude-bot/types"
import type { ExportFormat, ReportPayload, ReportPlan, ReportSpec } from "@/lib/claude-bot/report/report-types"

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`)
  return data as T
}

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
})

export const claudeBotApi = {
  list: (q: string, cursor?: string | null) => {
    const p = new URLSearchParams()
    if (q.trim()) p.set("q", q.trim())
    if (cursor) p.set("cursor", cursor)
    return call<{ conversations: ConversationSummary[]; nextCursor: string | null }>(`/api/claude-bot/conversations?${p}`)
  },
  create: () => call<{ conversation: ConversationSummary }>("/api/claude-bot/conversations", { method: "POST" }),
  rename: (id: string, title: string) =>
    call<{ conversation: ConversationSummary }>(`/api/claude-bot/conversations/${id}`, jsonInit("PATCH", { title })),
  remove: (id: string) => call<{ deleted: boolean }>(`/api/claude-bot/conversations/${id}`, { method: "DELETE" }),
  removeAll: () => call<{ deleted: number }>("/api/claude-bot/conversations", { method: "DELETE" }),
  clear: (id: string) => call<{ cleared: boolean }>(`/api/claude-bot/conversations/${id}/clear`, { method: "POST" }),
  messages: (id: string, before?: string | null) =>
    call<{ conversation: ConversationSummary; messages: ChatMessageDTO[]; hasMore: boolean }>(
      `/api/claude-bot/conversations/${id}/messages${before ? `?before=${encodeURIComponent(before)}` : ""}`,
    ),
  /** Runs a report of the conversation again (rows are never stored), optionally with a purpose for full KYC. */
  runReport: (id: string, body: { spec: ReportSpec; title: string; plan?: ReportPlan; purpose?: string }) =>
    call<{ report: ReportPayload; needPurpose: boolean }>(`/api/claude-bot/conversations/${id}/report`, jsonInit("POST", body)),
  /** Audit record of an Excel / PDF / print (fire and forget: the export already happened). */
  logExport: (id: string, body: { format: ExportFormat; spec: ReportSpec; columns: string[]; rows: number }) => {
    fetch(`/api/claude-bot/conversations/${id}/report/export`, { ...jsonInit("POST", body), credentials: "include", keepalive: true }).catch(() => {})
  },
}

/**
 * Sends a message (or a retry) and reads the streamed reply. `onEvent` gets every
 * server-sent event; the promise ends when the stream ends. Abort with `signal`.
 */
export async function streamTurn(
  conversationId: string,
  payload: { text: string; files: File[] } | { retry: true },
  onEvent: (e: StreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  let init: RequestInit
  if ("retry" in payload) {
    init = jsonInit("POST", { retry: true })
  } else {
    const form = new FormData()
    form.set("text", payload.text)
    for (const f of payload.files) form.append("files", f, f.name)
    init = { method: "POST", body: form }
  }
  const res = await fetch(`/api/claude-bot/conversations/${conversationId}/messages`, { ...init, credentials: "include", signal })
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null)
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut: number
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .join("\n")
      if (data) {
        try {
          onEvent(JSON.parse(data) as StreamEvent)
        } catch {
          /* ignore a malformed event */
        }
      }
    }
  }
}
