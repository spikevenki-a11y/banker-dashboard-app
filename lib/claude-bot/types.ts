// Claude Bot — types shared by the browser and the server. Nothing secret lives here:
// the API key and the system instructions are never part of any of these shapes
// except AdminSettings, which only the settings endpoint (admin) returns, and even
// there the key is reduced to whether it is set and its last 4 characters.

import type { ExportFormat, MemberProfile, ReportPayload, ReportScreenLink, StoredReport } from "./report/report-types"

export const CLAUDE_BOT_PERMISSIONS = {
  view: "CLAUDE_BOT_VIEW",
  start: "CLAUDE_BOT_START",
  send: "CLAUDE_BOT_SEND",
  upload: "CLAUDE_BOT_UPLOAD",
  history: "CLAUDE_BOT_HISTORY",
  delete: "CLAUDE_BOT_DELETE",
  settings: "CLAUDE_BOT_MANAGE_SETTINGS",
} as const

export type ClaudeBotAbility = keyof typeof CLAUDE_BOT_PERMISSIONS
export type ClaudeBotAccess = Record<ClaudeBotAbility, boolean>

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const
export type Effort = (typeof EFFORT_LEVELS)[number]

/** What the chat screen needs to know: permissions and upload limits. */
export interface ClaudeBotClientInfo {
  access: ClaudeBotAccess
  /** Whether scripts/102_claude_bot.sql has been run. */
  installed: boolean
  configured: boolean
  limits: { maxFiles: number; maxFileMb: number; maxTotalMb: number; maxMessageChars: number }
  accept: string
}

export interface ConversationSummary {
  id: string
  title: string
  model: string | null
  createdAt: string
  updatedAt: string
}

export interface AttachmentInfo {
  id: string
  fileName: string
  mediaType: string
  sizeBytes: number
}

export type MessageStatus = "complete" | "stopped" | "error"

export interface ChatMessageDTO {
  id: string
  role: "user" | "assistant"
  content: string
  status: MessageStatus
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  createdAt: string
  attachments: AttachmentInfo[]
  /** Reports, report screens and member profiles this reply showed (assistant messages) */
  artifacts: ReplyArtifacts | null
}

/** Kept with an assistant message. Report rows are not stored: "Run again" reads them afresh. */
export interface ReplyArtifacts {
  reports: StoredReport[]
  links: ReportScreenLink[]
  /** Membership numbers of the profiles shown */
  profiles: string[]
}

export interface AdminSettings {
  model: string | null
  maxTokens: number
  effort: Effort | null
  systemPrompt: string
  streaming: boolean
  refusalFallback: boolean
  maxFileMb: number
  maxFiles: number
  historyMessages: number
  ratePerMinute: number
  ratePerDay: number
  retentionDays: number
  requestTimeoutSec: number
  updatedAt: string | null
  apiKey: {
    source: "environment" | "stored" | "none"
    last4: string | null
    /** Whether a key can be saved from the settings screen (CLAUDE_BOT_SECRET is set). */
    canStore: boolean
  }
  /** The model from the environment (CLAUDE_BOT_MODEL), used when no model is saved. */
  environmentModel: string | null
}

/** Server-sent events of POST /api/claude-bot/conversations/[id]/messages. */
export type StreamEvent =
  | { type: "start"; userMessage: ChatMessageDTO | null; assistantId: string; title: string }
  | { type: "delta"; text: string }
  /** A step in progress ("Running the report on the database…") */
  | { type: "status"; text: string }
  | { type: "report"; report: ReportPayload; needPurpose: boolean }
  | { type: "profile"; profile: MemberProfile }
  | { type: "links"; links: ReportScreenLink[] }
  | { type: "export"; format: ExportFormat }
  | { type: "done"; message: ChatMessageDTO }
  | { type: "error"; error: string; message: ChatMessageDTO | null }
