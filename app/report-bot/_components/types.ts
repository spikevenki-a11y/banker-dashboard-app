// Shapes shared by the Report Bot page and its components.
// They mirror the response of POST /api/report-chat.
import type { ReportSpec } from "@/lib/report-bot/spec"
import type { Chip } from "@/lib/report-bot/describe"
import type { MemberProfile } from "@/lib/report-bot/member-profile"

export type { ReportSpec, Chip, MemberProfile }

export type ReportHeader = {
  key: string
  label: string
  type: string
  /** number columns: money | g | days | pct | num */
  unit?: string
  /** value belongs to the member, not the row (share capital in a loan list) */
  perMember?: boolean
}

export type ReportResult = {
  headers: ReportHeader[]
  rows: Record<string, unknown>[]
  totals: Record<string, number>
  rowCount: number
}

/** A report screen the bot offers to open (see lib/report-bot/directory.ts) */
export type ReportLink = { name: string; description: string; group: string; href: string }

/** Mirrors the route's `kyc` field */
export type KycInfo = { level: "none" | "masked" | "full"; withheld: string[]; revealed: boolean }

export type ChatMessage = {
  id: string
  role: "user" | "bot"
  text: string
  /** Present when the bot ran a report */
  result?: ReportResult
  /** One member's consolidated profile, in sections */
  profile?: MemberProfile
  /** The report that was run — for chips, follow-up questions, export titles and "Run again" */
  spec?: ReportSpec
  /** "Loans · Village-wise · Gold Loan is YES · As on 31-03-2026" */
  understood?: string
  chips?: Chip[]
  /** Spelling fixes the bot applied */
  corrections?: { from: string; to: string }[]
  /** Report screens to open */
  links?: ReportLink[]
  /** Restored from an earlier visit without its rows (too large to keep) — can be run again */
  stale?: boolean
  /** Personal data in this answer: the user's access level and what was withheld */
  kyc?: KycInfo
  /** Unmasked data was asked for: the request to send again once a purpose is stated */
  needPurpose?: Record<string, unknown>
  /** The bot could not answer (network / server error) */
  error?: boolean
  at: Date
}
