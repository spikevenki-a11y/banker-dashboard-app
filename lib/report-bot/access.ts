// Who may see personal data in the Report Bot, and what a report may do with it.
// Pure functions: the permission lookup is in access-server.ts, enforcement in builder.ts.
//
// Levels (KycLevel):
//   none    no REPORT_KYC_VIEW — Aadhaar / PAN / address columns are withheld, searches by them refused
//   masked  REPORT_KYC_VIEW   — Aadhaar XXXX-XXXX-1234, PAN XXXXXX234F, address = locality only
//   full    REPORT_KYC_UNMASK + the report asks to reveal (spec.reveal) + a purpose is stated
// Personal data is never grouped or sorted on, and searched only by an exact number — no
// "Aadhaar starting with 12…" enumeration.
import type { Dataset, Field, KycLevel } from "./catalog-types"
import type { ReportSpec } from "./spec"

export type { KycLevel }

/** Permission codes (permissions / role_permissions, see scripts/101_report_bot_kyc_access.sql) */
export const KYC_VIEW = "REPORT_KYC_VIEW"
export const KYC_UNMASK = "REPORT_KYC_UNMASK"

export type ReportAccess = { canViewKyc: boolean; canUnmask: boolean }

/** A purpose shorter than this is not a purpose ("ok", "test") */
export const MIN_PURPOSE = 10

export type LevelDecision =
  | { level: KycLevel; note?: string }
  | { needPurpose: true; ask: string }

/** The KYC level for one run of a report. */
export function decideLevel(access: ReportAccess, spec: Pick<ReportSpec, "reveal">, purpose?: string | null): LevelDecision {
  if (!access.canViewKyc) return { level: "none" }
  if (!spec.reveal) return { level: "masked" }
  if (!access.canUnmask) {
    return { level: "masked", note: "Full Aadhaar / PAN / address needs unmask permission — showing masked values." }
  }
  if (!purpose || purpose.trim().length < MIN_PURPOSE) {
    return {
      needPurpose: true,
      ask: "Full Aadhaar, PAN and address numbers are shown only for a stated business purpose, which is recorded in the audit log. " +
        "Enter the purpose (for example \"KYC re-verification for gold loan renewal\") to continue.",
    }
  }
  return { level: "full" }
}

const sensitiveOf = (ds: Dataset, key: string) => ds.fields.find(f => f.key === key)?.sensitive
const canShow = (f: Field | undefined, level: KycLevel) => !f?.sensitive || level !== "none" || f.sensitive.none !== undefined

export type AccessResult = {
  spec: ReportSpec
  /** labels of the columns withheld from this user */
  withheld: string[]
  /** a reason the report cannot run at all (a search on data the user may not use) */
  blocked?: string
}

/**
 * The report as this user may run it: personal-data columns they may not see are taken out
 * (the rest of the report still runs), group / sort on personal data is dropped, and a search
 * by Aadhaar / PAN is refused when they have no KYC access — running it without the search
 * would list everyone.
 */
export function applyAccess(input: ReportSpec, ds: Dataset, level: KycLevel): AccessResult {
  const spec: ReportSpec = JSON.parse(JSON.stringify(input))
  const withheld: string[] = []
  const field = (k: string) => ds.fields.find(f => f.key === k)

  for (const f of spec.filters) {
    const s = sensitiveOf(ds, f.field)
    if (!s) continue
    const label = field(f.field)!.label
    if (level === "none") {
      return { spec, withheld, blocked: `Searching by ${label} needs KYC access. Search by member no, name or mobile instead, or ask your administrator for KYC access.` }
    }
    if (!s.search || f.op !== "=") {
      return { spec, withheld, blocked: `${label} can only be searched with the complete number (e.g. "loans of ${s.kind === "pan" ? "PAN ABCDE1234F" : "aadhaar 1234 5678 9012"}").` }
    }
    f.value = normalizeSearch(String(f.value), s.normalize)
  }

  spec.columns = spec.columns.filter(k => {
    const f = field(k)
    if (canShow(f, level)) return true
    withheld.push(f!.label)
    return false
  })
  const before = spec.groupBy.length
  spec.groupBy = spec.groupBy.filter(k => !sensitiveOf(ds, k))
  if (before && !spec.groupBy.length && !spec.summary) delete spec.summary
  if (spec.sort && sensitiveOf(ds, spec.sort.field)) { delete spec.sort; delete spec.limit }
  // a plain listing also shows the dataset's standard columns: withhold those too (builder enforces)
  if (!spec.groupBy.length && !spec.summary) {
    for (const k of ds.defaultColumns) {
      const f = field(k)
      if (!canShow(f, level) && !withheld.includes(f!.label)) withheld.push(f!.label)
    }
  }
  if (level !== "full") delete spec.reveal
  return { spec, withheld }
}

export function normalizeSearch(v: string, how?: "digits" | "upper"): string {
  if (how === "digits") return v.replace(/\D/g, "")
  if (how === "upper") return v.replace(/\s+/g, "").toUpperCase()
  return v
}

/** The SQL a field reads at a KYC level (null = withheld) */
export function fieldSql(f: Field, level: KycLevel): string | null {
  if (!f.sensitive) return f.sql
  if (level === "full") return f.sensitive.full
  if (level === "masked") return f.sensitive.masked
  return f.sensitive.none ?? null
}

/** Personal-data columns a run actually returned (for the audit log) */
export function sensitiveShown(ds: Dataset, keys: string[]): string[] {
  return keys.filter(k => sensitiveOf(ds, k))
}

// ---------------------------------------------------------------------------
// redaction: logs and chips never hold a full Aadhaar / PAN typed in a question
// ---------------------------------------------------------------------------
const AADHAAR_TEXT = /(?<!\d)(\d{4})[\s-]?(\d{4})[\s-]?(\d{4})(?!\d)/g
const PAN_TEXT = /\b([a-z]{5})(\d{4})([a-z])\b/gi

export function maskAadhaar(v: string): string {
  const d = v.replace(/\D/g, "")
  return d ? `XXXX-XXXX-${d.slice(-4)}` : v
}
export function maskPan(v: string): string {
  const p = v.replace(/\s+/g, "").toUpperCase()
  return p ? `XXXXXX${p.slice(-4)}` : v
}

/** A question as stored in report_bot_log: Aadhaar- and PAN-shaped numbers masked */
export function redactText(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null
  return text
    .replace(AADHAAR_TEXT, (_, _a, _b, c) => `XXXX-XXXX-${c}`)
    .replace(PAN_TEXT, (m) => maskPan(m))
}

/** A spec as stored in report_bot_log: values searched on personal data masked */
export function redactSpec(spec: ReportSpec, ds?: Dataset): ReportSpec {
  const s: ReportSpec = JSON.parse(JSON.stringify(spec))
  for (const f of s.filters) {
    const kind = ds ? sensitiveOf(ds, f.field)?.kind : f.field === "aadhaar" ? "aadhaar" : f.field === "pan" ? "pan" : undefined
    if (kind === "aadhaar") f.value = maskAadhaar(String(f.value))
    else if (kind === "pan") f.value = maskPan(String(f.value))
  }
  return s
}
