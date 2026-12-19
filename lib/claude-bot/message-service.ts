import "server-only"
import pool from "@/lib/connection/db"
import type { AttachmentInfo, ChatMessageDTO, MessageStatus, ReplyArtifacts } from "./types"
import type { HistoryRow } from "./prompt"
import type { ProcessedAttachment } from "./attachment-service"
import { isUuid } from "./conversation-service"
import { SCOPE_REJECTED_STOP_REASON } from "./scope"

// Messages and their attachments. Callers check that the conversation belongs to the
// user first (conversation-service); every function here also filters by conversation.

interface MsgRow {
  id: string
  role: "user" | "assistant"
  content: string
  status: MessageStatus
  model: string | null
  input_tokens: number | null
  output_tokens: number | null
  reports: ReplyArtifacts | null
  stop_reason: string | null
  created_at: Date
}

interface AttRow {
  id: string
  message_id: string
  file_name: string
  media_type: string
  size_bytes: number
}

const toDTO = (r: MsgRow, atts: AttachmentInfo[]): ChatMessageDTO => ({
  id: r.id,
  role: r.role,
  content: r.content,
  status: r.status,
  model: r.model,
  inputTokens: r.input_tokens,
  outputTokens: r.output_tokens,
  createdAt: new Date(r.created_at).toISOString(),
  attachments: atts,
  artifacts: r.reports ?? null,
})

const MSG_COLS = "id, role, content, status, model, input_tokens, output_tokens, reports, stop_reason, created_at"

/** Attachment names and sizes of many messages in one query (no file contents). */
async function attachmentInfo(messageIds: string[]): Promise<Map<string, AttachmentInfo[]>> {
  const map = new Map<string, AttachmentInfo[]>()
  if (!messageIds.length) return map
  const { rows } = await pool.query<AttRow>(
    `SELECT id, message_id, file_name, media_type, size_bytes
     FROM claude_bot_attachments WHERE message_id = ANY($1::uuid[]) ORDER BY created_at, id`,
    [messageIds],
  )
  for (const r of rows) {
    const list = map.get(r.message_id) ?? []
    list.push({ id: r.id, fileName: r.file_name, mediaType: r.media_type, sizeBytes: r.size_bytes })
    map.set(r.message_id, list)
  }
  return map
}

/**
 * One page of a conversation, oldest first. Without `before` it is the latest page;
 * with `before` (a message id) the page just older than that message.
 */
export async function listMessages(conversationId: string, opts: { before?: string | null; limit?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200)
  const params: unknown[] = [conversationId]
  let cond = ""
  if (opts.before && isUuid(opts.before)) {
    params.push(opts.before)
    cond = `AND (created_at, id) < (SELECT created_at, id FROM claude_bot_messages WHERE id = $2 AND conversation_id = $1)`
  }
  params.push(limit + 1)
  const { rows } = await pool.query<MsgRow>(
    `SELECT ${MSG_COLS} FROM claude_bot_messages
     WHERE conversation_id = $1 ${cond}
     ORDER BY created_at DESC, id DESC
     LIMIT $${params.length}`,
    params,
  )
  const page = rows.slice(0, limit).reverse()
  const atts = await attachmentInfo(page.map((r) => r.id))
  return { messages: page.map((r) => toDTO(r, atts.get(r.id) ?? [])), hasMore: rows.length > limit }
}

export async function getMessage(conversationId: string, id: string): Promise<ChatMessageDTO | null> {
  const { rows } = await pool.query<MsgRow>(
    `SELECT ${MSG_COLS} FROM claude_bot_messages WHERE id = $1 AND conversation_id = $2`,
    [id, conversationId],
  )
  if (!rows[0]) return null
  const atts = await attachmentInfo([id])
  return toDTO(rows[0], atts.get(id) ?? [])
}

/** Saves the user's message and its attachments in one transaction. */
export async function addUserMessage(
  conversationId: string,
  userId: string,
  content: string,
  attachments: ProcessedAttachment[],
): Promise<ChatMessageDTO> {
  const db = await pool.connect()
  try {
    await db.query("BEGIN")
    const { rows } = await db.query<MsgRow>(
      `INSERT INTO claude_bot_messages (conversation_id, user_id, role, content)
       VALUES ($1, $2, 'user', $3) RETURNING ${MSG_COLS}`,
      [conversationId, userId, content],
    )
    const msg = rows[0]
    const infos: AttachmentInfo[] = []
    for (const a of attachments) {
      const r = await db.query<{ id: string }>(
        `INSERT INTO claude_bot_attachments
           (message_id, conversation_id, user_id, file_name, media_type, kind, size_bytes, data, text_content)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [msg.id, conversationId, userId, a.fileName, a.mediaType, a.kind, a.sizeBytes, a.data, a.text],
      )
      infos.push({ id: r.rows[0].id, fileName: a.fileName, mediaType: a.mediaType, sizeBytes: a.sizeBytes })
    }
    await db.query("COMMIT")
    return toDTO(msg, infos)
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {})
    throw e
  } finally {
    db.release()
  }
}

/** The assistant's row, created before the reply starts so the client knows its id. */
export async function startAssistantMessage(conversationId: string, userId: string, model: string | null): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO claude_bot_messages (conversation_id, user_id, role, content, status, model)
     VALUES ($1, $2, 'assistant', '', 'stopped', $3) RETURNING id`,
    [conversationId, userId, model],
  )
  return rows[0].id
}

export async function finishAssistantMessage(
  id: string,
  r: {
    content: string
    status: MessageStatus
    model?: string | null
    stopReason?: string | null
    inputTokens?: number | null
    outputTokens?: number | null
    cacheReadTokens?: number | null
    artifacts?: ReplyArtifacts | null
  },
): Promise<void> {
  const artifacts = r.artifacts && (r.artifacts.reports.length || r.artifacts.links.length || r.artifacts.profiles.length) ? JSON.stringify(r.artifacts) : null
  await pool.query(
    `UPDATE claude_bot_messages
     SET content = $2, status = $3, model = COALESCE($4, model), stop_reason = $5,
         input_tokens = $6, output_tokens = $7, cache_read_tokens = $8, reports = $9::jsonb, updated_at = now()
     WHERE id = $1`,
    [id, r.content, r.status, r.model ?? null, r.stopReason ?? null, r.inputTokens ?? null, r.outputTokens ?? null, r.cacheReadTokens ?? null, artifacts],
  )
}

/**
 * For "retry": removes the assistant replies after the last user message.
 * Returns false when the conversation has no user message to answer.
 */
export async function dropReplyAfterLastUserMessage(conversationId: string): Promise<boolean> {
  const { rows } = await pool.query<{ created_at: Date; id: string }>(
    `SELECT created_at, id FROM claude_bot_messages WHERE conversation_id = $1 AND role = 'user'
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [conversationId],
  )
  if (!rows[0]) return false
  await pool.query(
    `DELETE FROM claude_bot_messages
     WHERE conversation_id = $1 AND role = 'assistant' AND (created_at, id) > ($2::timestamptz, $3::uuid)`,
    [conversationId, rows[0].created_at, rows[0].id],
  )
  return true
}

/**
 * The newest messages of a conversation with attachment contents, for the API call.
 * Fetches a few more than `limit` so the window can still start on a user message.
 */
export async function loadHistoryRows(conversationId: string, limit: number): Promise<HistoryRow[]> {
  const { rows } = await pool.query<MsgRow>(
    `SELECT ${MSG_COLS} FROM claude_bot_messages
     WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [conversationId, limit + 4],
  )
  const msgs = rows.reverse()
  const ids = msgs.filter((m) => m.role === "user").map((m) => m.id)
  const att = new Map<string, HistoryRow["attachments"]>()
  if (ids.length) {
    const { rows: arows } = await pool.query<{
      message_id: string
      file_name: string
      media_type: string
      kind: "pdf" | "image" | "text"
      data: Buffer | null
      text_content: string | null
    }>(
      `SELECT message_id, file_name, media_type, kind, data, text_content
       FROM claude_bot_attachments WHERE message_id = ANY($1::uuid[]) ORDER BY created_at, id`,
      [ids],
    )
    for (const a of arows) {
      const list = att.get(a.message_id) ?? []
      list.push({ fileName: a.file_name, mediaType: a.media_type, kind: a.kind, data: a.data, text: a.text_content })
      att.set(a.message_id, list)
    }
  }
  return msgs.map((m) => ({
    role: m.role,
    content: m.content,
    status: m.status,
    attachments: att.get(m.id) ?? [],
    artifacts: m.reports ?? null,
    scopeRejected: m.role === "assistant" && m.stop_reason === SCOPE_REJECTED_STOP_REASON,
  }))
}

/** API calls (retries included) in the last minute and the last 24 hours: the rate limit. */
export async function recentRequestCounts(userId: string): Promise<{ minute: number; day: number }> {
  const { rows } = await pool.query<{ minute: string; day: string }>(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 minute') AS minute,
            count(*) AS day
     FROM claude_bot_requests
     WHERE user_id = $1 AND created_at > now() - interval '1 day'`,
    [userId],
  )
  return { minute: Number(rows[0]?.minute ?? 0), day: Number(rows[0]?.day ?? 0) }
}

export async function recordRequest(userId: string, conversationId: string): Promise<void> {
  await pool.query(`INSERT INTO claude_bot_requests (user_id, conversation_id) VALUES ($1, $2)`, [userId, conversationId])
}
