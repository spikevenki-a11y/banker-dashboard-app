// Claude Bot reports — shapes shared by the browser and the server.
import type { ReportSpec } from "@/lib/report-bot/spec"
import type { MemberProfile } from "@/lib/report-bot/member-profile"

export type { ReportSpec, MemberProfile }

export type KycLevel = "none" | "masked" | "full"

export interface ReportHeaderDTO {
  key: string
  label: string
  type: string
  unit?: string
  perMember?: boolean
}

/** What was understood and how it will be answered — shown above the report. */
export interface ReportPlan {
  understanding: string
  module?: string
  calculations?: string
}

/** A report as kept with the message (no rows: those are fetched again on "Run again"). */
export interface StoredReport {
  id: string
  title: string
  plan: ReportPlan | null
  spec: ReportSpec
  /** "Loans · Village-wise · As on 31-03-2026" */
  understood: string
  headers: ReportHeaderDTO[]
  totals: Record<string, number>
  rowCount: number
  notes: string[]
  kyc: { level: KycLevel; withheld: string[]; revealed: boolean }
  /** The user may unmask: full Aadhaar / PAN / address can be shown once a purpose is entered. */
  canReveal: boolean
  /** When the figures were read from the database (ISO time). */
  ranAt: string
  /** Business date the figures are as on (YYYY-MM-DD). */
  asOf: string
}

/** A report with its rows, as returned to the browser. */
export interface ReportPayload extends StoredReport {
  rows: Record<string, unknown>[]
}

export interface ReportScreenLink {
  name: string
  description: string
  group: string
  href: string
}

export type ExportFormat = "excel" | "pdf" | "print"
