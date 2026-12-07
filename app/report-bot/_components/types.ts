// Shapes shared by the Report Bot page and its components.
// They mirror the response of POST /api/report-chat.

export type ReportHeader = { key: string; label: string; type: string }

export type ReportResult = {
  headers: ReportHeader[]
  rows: Record<string, unknown>[]
  totals: Record<string, number>
  rowCount: number
}

/** A report screen the bot offers to open (see lib/report-bot/directory.ts) */
export type ReportLink = { name: string; description: string; group: string; href: string }

export type ChatMessage = {
  id: string
  role: "user" | "bot"
  text: string
  /** Present when the bot ran a report */
  result?: ReportResult
  /** Report screens to open */
  links?: ReportLink[]
  /** The bot could not answer (network / server error) */
  error?: boolean
  at: Date
}
