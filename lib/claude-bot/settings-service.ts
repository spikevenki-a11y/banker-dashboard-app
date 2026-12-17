import "server-only"
import { z } from "zod"
import pool from "@/lib/connection/db"
import { decryptSecret, encryptSecret, looksLikeApiKey, secretAvailable } from "./secrets"
import { EFFORT_LEVELS, type AdminSettings, type Effort } from "./types"
import { HARD_MAX_TOTAL_BYTES } from "./attachment-validate"

// Claude Bot settings: one row in claude_bot_settings (scripts/102_claude_bot.sql).
// Separate from every Report Bot setting. The API key resolves server-side only:
//   1. ANTHROPIC_API_KEY in the server environment, if set;
//   2. otherwise the key an administrator saved, stored AES-256-GCM encrypted
//      (lib/claude-bot/secrets.ts, key from CLAUDE_BOT_SECRET).
// The model resolves from the saved setting, then CLAUDE_BOT_MODEL; there is no
// built-in default, so an unconfigured bot says so instead of guessing a model.

export interface ClaudeBotSettings {
  model: string | null
  maxTokens: number
  effort: Effort | null
  systemPrompt: string
  streaming: boolean
  refusalFallback: boolean
  maxFileBytes: number
  maxFiles: number
  maxTotalBytes: number
  historyMessages: number
  ratePerMinute: number
  ratePerDay: number
  retentionDays: number
  requestTimeoutMs: number
  apiKey: string | null
}

interface SettingsRow {
  model: string | null
  max_tokens: number
  effort: string | null
  system_prompt: string
  streaming: boolean
  refusal_fallback: boolean
  max_file_mb: number
  max_files: number
  history_messages: number
  rate_per_minute: number
  rate_per_day: number
  retention_days: number
  request_timeout_sec: number
  api_key_enc: string | null
  api_key_last4: string | null
  updated_at: Date | null
}

export class ClaudeBotNotInstalledError extends Error {
  constructor() {
    super("Claude Bot is not set up yet: run scripts/102_claude_bot.sql on the database.")
  }
}

const CACHE_MS = 15_000
let cache: { at: number; row: SettingsRow } | null = null

async function loadRow(): Promise<SettingsRow> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.row
  try {
    const { rows } = await pool.query<SettingsRow>(`SELECT * FROM claude_bot_settings WHERE id = 1`)
    const row = rows[0]
    if (!row) throw new ClaudeBotNotInstalledError()
    cache = { at: Date.now(), row }
    return row
  } catch (e) {
    if ((e as { code?: string })?.code === "42P01") throw new ClaudeBotNotInstalledError() // undefined_table
    throw e
  }
}

/** Forget the cached settings row (after a change; also used by tests). */
export function clearSettingsCache() {
  cache = null
}

const envKey = () => process.env.ANTHROPIC_API_KEY?.trim() || null
const envModel = () => process.env.CLAUDE_BOT_MODEL?.trim() || null

export async function getSettings(): Promise<ClaudeBotSettings> {
  const r = await loadRow()
  const maxFileBytes = r.max_file_mb * 1024 * 1024
  return {
    model: r.model?.trim() || envModel(),
    maxTokens: r.max_tokens,
    effort: (EFFORT_LEVELS as readonly string[]).includes(r.effort ?? "") ? (r.effort as Effort) : null,
    systemPrompt: r.system_prompt ?? "",
    streaming: r.streaming,
    refusalFallback: r.refusal_fallback,
    maxFileBytes,
    maxFiles: r.max_files,
    maxTotalBytes: Math.min(HARD_MAX_TOTAL_BYTES, Math.max(maxFileBytes, maxFileBytes * r.max_files)),
    historyMessages: r.history_messages,
    ratePerMinute: r.rate_per_minute,
    ratePerDay: r.rate_per_day,
    retentionDays: r.retention_days,
    requestTimeoutMs: r.request_timeout_sec * 1000,
    apiKey: envKey() ?? (r.api_key_enc ? decryptSecret(r.api_key_enc) : null),
  }
}

/** Settings as the admin screen sees them: never the key itself. */
export async function getAdminSettings(): Promise<AdminSettings> {
  const r = await loadRow()
  const s = await getSettings()
  const fromEnv = envKey()
  return {
    model: r.model?.trim() || null,
    maxTokens: r.max_tokens,
    effort: s.effort,
    systemPrompt: s.systemPrompt,
    streaming: r.streaming,
    refusalFallback: r.refusal_fallback,
    maxFileMb: r.max_file_mb,
    maxFiles: r.max_files,
    historyMessages: r.history_messages,
    ratePerMinute: r.rate_per_minute,
    ratePerDay: r.rate_per_day,
    retentionDays: r.retention_days,
    requestTimeoutSec: r.request_timeout_sec,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    apiKey: {
      source: fromEnv ? "environment" : r.api_key_enc && s.apiKey ? "stored" : "none",
      last4: fromEnv ? fromEnv.slice(-4) : r.api_key_enc && s.apiKey ? r.api_key_last4 : null,
      canStore: secretAvailable() && !fromEnv,
    },
    environmentModel: envModel(),
  }
}

export const settingsPatchSchema = z
  .object({
    model: z
      .string()
      .trim()
      .max(100)
      .regex(/^[A-Za-z0-9._:@\/-]*$/, "Model id has invalid characters")
      .nullable(),
    maxTokens: z.number().int().min(256).max(128000),
    effort: z.enum(EFFORT_LEVELS).nullable(),
    systemPrompt: z.string().max(20000),
    streaming: z.boolean(),
    refusalFallback: z.boolean(),
    maxFileMb: z.number().int().min(1).max(25),
    maxFiles: z.number().int().min(0).max(10),
    historyMessages: z.number().int().min(2).max(200),
    ratePerMinute: z.number().int().min(1).max(120),
    ratePerDay: z.number().int().min(1).max(10000),
    retentionDays: z.number().int().min(0).max(3650),
    requestTimeoutSec: z.number().int().min(10).max(3600),
  })
  .partial()
  .strict()

export type SettingsPatch = z.infer<typeof settingsPatchSchema>

const COLUMNS: Record<keyof SettingsPatch, string> = {
  model: "model",
  maxTokens: "max_tokens",
  effort: "effort",
  systemPrompt: "system_prompt",
  streaming: "streaming",
  refusalFallback: "refusal_fallback",
  maxFileMb: "max_file_mb",
  maxFiles: "max_files",
  historyMessages: "history_messages",
  ratePerMinute: "rate_per_minute",
  ratePerDay: "rate_per_day",
  retentionDays: "retention_days",
  requestTimeoutSec: "request_timeout_sec",
}

export async function updateSettings(patch: SettingsPatch, userId: string): Promise<string[]> {
  const keys = Object.keys(patch) as (keyof SettingsPatch)[]
  if (!keys.length) return []
  const sets = keys.map((k, i) => `${COLUMNS[k]} = $${i + 1}`)
  const values = keys.map((k) => (k === "model" ? patch.model || null : patch[k]))
  await pool.query(
    `UPDATE claude_bot_settings SET ${sets.join(", ")}, updated_by = $${keys.length + 1}, updated_at = now() WHERE id = 1`,
    [...values, userId],
  )
  clearSettingsCache()
  return keys.map((k) => COLUMNS[k])
}

export async function storeApiKey(key: string, userId: string): Promise<void> {
  const clean = key.trim()
  if (!looksLikeApiKey(clean)) throw new Error("That does not look like an Anthropic API key.")
  const enc = encryptSecret(clean)
  await pool.query(
    `UPDATE claude_bot_settings SET api_key_enc = $1, api_key_last4 = $2, updated_by = $3, updated_at = now() WHERE id = 1`,
    [enc, clean.slice(-4), userId],
  )
  clearSettingsCache()
}

export async function clearApiKey(userId: string): Promise<void> {
  await pool.query(
    `UPDATE claude_bot_settings SET api_key_enc = NULL, api_key_last4 = NULL, updated_by = $1, updated_at = now() WHERE id = 1`,
    [userId],
  )
  clearSettingsCache()
}

/** Records a settings change in user_audit_logs (best effort; the change is already saved). */
export async function auditSettingsChange(userId: string, action: string, request: Request): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO user_audit_logs (staff_id, action, entity, entity_id, ip_address)
       VALUES ($1, $2, 'claude_bot_settings', NULL, $3)`,
      [userId, action.slice(0, 500), request.headers.get("x-forwarded-for")],
    )
  } catch (error) {
    console.error("[claude-bot] failed to audit settings change:", error)
  }
}
