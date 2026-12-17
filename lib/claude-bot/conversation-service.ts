import "server-only"
import pool from "@/lib/connection/db"
import type { ConversationSummary } from "./types"

// Conversations. Every query is scoped by user_id, so a user only ever sees, changes
// or deletes their own; another user's id behaves exactly like a missing one (404).

interface ConvRow {
  id: string
  title: string
  model: string | null
  created_at: Date
  updated_at: Date
}

const toSummary = (r: ConvRow): ConversationSummary => ({
  id: r.id,
  title: r.title,
  model: r.model,
  createdAt: new Date(r.created_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s)

export interface ListOptions {
  search?: string
  /** Opaque cursor from the previous page. */
  cursor?: string | null
  limit?: number
}

function decodeCursor(cursor: string | null | undefined): { at: string; id: string } | null {
  if (!cursor) return null
  try {
    const [at, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|")
    if (!isUuid(id) || Number.isNaN(Date.parse(at))) return null
    return { at, id }
  } catch {
    return null
  }
}

const encodeCursor = (r: ConvRow) => Buffer.from(`${new Date(r.updated_at).toISOString()}|${r.id}`).toString("base64url")

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c)

/** Own conversations, newest first; search matches the title or any message text. */
export async function listConversations(userId: string, opts: ListOptions = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100)
  const params: unknown[] = [userId]
  const where = ["c.user_id = $1"]
  const q = opts.search?.trim().slice(0, 200)
  if (q) {
    params.push(`%${escapeLike(q)}%`)
    const p = `$${params.length}`
    where.push(
      `(c.title ILIKE ${p} OR EXISTS (SELECT 1 FROM claude_bot_messages m WHERE m.conversation_id = c.id AND m.content ILIKE ${p}))`,
    )
  }
  const cur = decodeCursor(opts.cursor)
  if (cur) {
    params.push(cur.at, cur.id)
    where.push(`(c.updated_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
  }
  params.push(limit + 1)
  const { rows } = await pool.query<ConvRow>(
    `SELECT c.id, c.title, c.model, c.created_at, c.updated_at
     FROM claude_bot_conversations c
     WHERE ${where.join(" AND ")}
     ORDER BY c.updated_at DESC, c.id DESC
     LIMIT $${params.length}`,
    params,
  )
  const page = rows.slice(0, limit)
  return {
    conversations: page.map(toSummary),
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
  }
}

export async function getConversation(userId: string, id: string): Promise<ConversationSummary | null> {
  if (!isUuid(id)) return null
  const { rows } = await pool.query<ConvRow>(
    `SELECT id, title, model, created_at, updated_at FROM claude_bot_conversations WHERE id = $1 AND user_id = $2`,
    [id, userId],
  )
  return rows[0] ? toSummary(rows[0]) : null
}

export async function createConversation(userId: string, title = "New chat"): Promise<ConversationSummary> {
  const { rows } = await pool.query<ConvRow>(
    `INSERT INTO claude_bot_conversations (user_id, title) VALUES ($1, $2)
     RETURNING id, title, model, created_at, updated_at`,
    [userId, title.slice(0, 200)],
  )
  return toSummary(rows[0])
}

export async function renameConversation(userId: string, id: string, title: string): Promise<ConversationSummary | null> {
  if (!isUuid(id)) return null
  const { rows } = await pool.query<ConvRow>(
    `UPDATE claude_bot_conversations SET title = $3, updated_at = updated_at
     WHERE id = $1 AND user_id = $2
     RETURNING id, title, model, created_at, updated_at`,
    [id, userId, title.trim().slice(0, 200)],
  )
  return rows[0] ? toSummary(rows[0]) : null
}

/** Deletes one own conversation with its messages and attachments (cascade). */
export async function deleteConversation(userId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const { rowCount } = await pool.query(`DELETE FROM claude_bot_conversations WHERE id = $1 AND user_id = $2`, [id, userId])
  return (rowCount ?? 0) > 0
}

/** Deletes all of the user's own conversations. */
export async function deleteAllConversations(userId: string): Promise<number> {
  const { rowCount } = await pool.query(`DELETE FROM claude_bot_conversations WHERE user_id = $1`, [userId])
  return rowCount ?? 0
}

/** Removes every message of one own conversation, keeping the conversation itself. */
export async function clearConversation(userId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const owned = await getConversation(userId, id)
  if (!owned) return false
  await pool.query(`DELETE FROM claude_bot_messages WHERE conversation_id = $1`, [id])
  await pool.query(`UPDATE claude_bot_conversations SET updated_at = now() WHERE id = $1`, [id])
  return true
}

export async function touchConversation(id: string, fields: { title?: string; model?: string | null }) {
  await pool.query(
    `UPDATE claude_bot_conversations
     SET updated_at = now(),
         title = COALESCE($2, title),
         model = COALESCE($3, model)
     WHERE id = $1`,
    [id, fields.title ?? null, fields.model ?? null],
  )
}

// ---- retention: conversations untouched for longer than retention_days are deleted.
// Runs at most once an hour per server process, from the list endpoint. 0 = keep forever.
let lastPurge = 0
export async function purgeExpired(retentionDays: number): Promise<void> {
  if (Date.now() - lastPurge < 60 * 60 * 1000) return
  lastPurge = Date.now()
  try {
    await pool.query(`DELETE FROM claude_bot_requests WHERE created_at < now() - interval '2 days'`)
    if (retentionDays <= 0) return
    const { rowCount } = await pool.query(
      `DELETE FROM claude_bot_conversations WHERE updated_at < now() - make_interval(days => $1)`,
      [retentionDays],
    )
    if (rowCount) console.info(`[claude-bot] retention: deleted ${rowCount} conversation(s) older than ${retentionDays} days`)
  } catch (error) {
    console.error("[claude-bot] retention purge failed:", error)
  }
}
