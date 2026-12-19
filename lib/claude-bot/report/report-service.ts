import "server-only"
// Claude Bot — ReportExecutionService / ReportPermissionService.
//
// Runs a report request (a ReportSpec: dataset + field keys + filters) against the ERP database:
//   1. shape check (spec-schema.ts) — Claude's input is untrusted
//   2. branch scope: the user's own branch only, as in the ERP's other reports
//   3. personal data: the user's existing ERP KYC permissions (REPORT_KYC_VIEW / _UNMASK), read
//      live from the database; full values only with a purpose the user typed (never Claude)
//   4. buildSQL — the ERP's catalog-driven query builder: every identifier from the catalog,
//      every value a $n parameter, branch-scoped, at most 5,000 rows
//   5. SELECT-only guard, then a READ ONLY transaction with a 15 s statement timeout
//   6. loan interest / penal / total outstanding filled in with the Loan Collection screen's own
//      calculation (loadLoanOutstanding), never recomputed here
//   7. totals, notes, the KYC audit (fails closed for unmasked data) and the run log
//
// Nothing here writes ERP data. The only writes are to claude_bot_report_runs and the audit log.
import pool from "@/lib/connection/db"
import { COMPUTE_KEY, applyPost, buildSQL, type BuiltQuery } from "@/lib/report-bot/builder"
import { getDataset } from "@/lib/report-bot/catalog"
import type { Dataset } from "@/lib/report-bot/catalog-types"
import { applyAccess, decideLevel, redactSpec, sensitiveShown, type ReportAccess } from "@/lib/report-bot/access"
import { describe } from "@/lib/report-bot/describe"
import { findMembers, loadMemberProfile, type MemberProfile } from "@/lib/report-bot/member-profile"
import { matchReportScreens, REPORT_SCREENS } from "@/lib/report-bot/directory"
import { loadLoanOutstanding } from "@/lib/loan-dues-context"
import type { ReportSpec } from "@/lib/report-bot/spec"
import type { KycLevel, ReportPayload, ReportPlan, ReportScreenLink } from "./report-types"

export const MAX_ROWS = 5000
const STATEMENT_TIMEOUT = "15s"

export interface ReportUser {
  userId: string
  role: string
  branchId: string
  branchName: string
  /** Session business date, YYYY-MM-DD */
  asOf: string
  access: ReportAccess
  ip?: string | null
}

export type RunOutcome =
  | { ok: true; report: ReportPayload; needPurpose: boolean }
  | { ok: false; kind: "invalid" | "denied" | "failed"; error: string }

const ymd = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : new Date().toISOString().slice(0, 10))
export const asOfDate = ymd
const fmtDate = (d: string) => d.split("-").reverse().join("-")
const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Defence in depth: whatever the builder returns must be a single SELECT. */
export function assertSelectOnly(sql: string): void {
  const s = sql.trim()
  // string literals and quoted identifiers can't hide a statement
  const bare = s.replace(/'(?:[^']|'')*'/g, "''").replace(/"[^"]*"/g, '""')
  if (!/^(SELECT|WITH)\b/i.test(bare)) throw new Error("Only SELECT queries can be run.")
  if (bare.includes(";")) throw new Error("Only a single SELECT query can be run.")
  if (/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|CALL|VACUUM|LOCK)\b/i.test(bare)) {
    throw new Error("Only SELECT queries can be run.")
  }
}

/** A branch filter naming another branch: refused, never silently returned empty. */
function otherBranchFilter(spec: ReportSpec, user: ReportUser): string | null {
  const f = spec.filters.find(
    (x) =>
      x.field === "branch" &&
      (x.op === "=" || x.op === "ILIKE") &&
      String(x.value).replace(/%/g, "").trim().toUpperCase() !== user.branchName.trim().toUpperCase(),
  )
  return f ? String(f.value).replace(/%/g, "") : null
}

/** SUM / COUNT columns totalled; a member's own value (share balance in a loan list) once per member. */
export function totalsOf(ds: Dataset, spec: ReportSpec, headers: { key: string }[], rows: Record<string, unknown>[]) {
  const totals: Record<string, number> = {}
  for (const h of headers) {
    const f = ds.fields.find((x) => x.key === h.key)
    if (f?.aggregate !== "SUM" && f?.aggregate !== "COUNT") continue
    if (f.perMember && !spec.groupBy.length && !spec.summary) {
      if (!headers.some((x) => x.key === "membership_no")) continue
      const seen = new Map<string, number>()
      for (const r of rows) seen.set(String(r.membership_no), Number(r[h.key] ?? 0))
      totals[h.key] = [...seen.values()].reduce((a, b) => a + b, 0)
    } else {
      totals[h.key] = rows.reduce((sum, r) => sum + Number(r[h.key] ?? 0), 0)
    }
  }
  return totals
}

interface ExecOptions {
  /** May full Aadhaar / PAN / address be shown? Only with a purpose the user typed in the purpose form. */
  purpose?: string | null
  /** Claude's own runs never unmask: unmasked personal data is never sent to the Anthropic API. */
  allowFull: boolean
  conversationId?: string | null
  source: string
  title: string
  plan: ReportPlan | null
}

/** Runs one report request for this user. */
export async function executeReport(user: ReportUser, spec: ReportSpec, opts: ExecOptions): Promise<RunOutcome> {
  const started = Date.now()
  let ds: Dataset
  try {
    ds = getDataset(spec.dataset)
  } catch {
    return { ok: false, kind: "invalid", error: `Unknown dataset "${spec.dataset}".` }
  }
  // "as on" reports (trial balance, assets) default to the session's business date, as the ERP's screens do
  if (ds.dateMode === "param" && !spec.to) spec = { ...spec, to: user.asOf }

  const other = otherBranchFilter(spec, user)
  if (other) {
    await logRun(user, opts, spec, ds, "DENIED: branch", 0, started)
    return {
      ok: false,
      kind: "denied",
      error: `The user's reports cover ${user.branchName || "their own branch"} only — "${other}" is outside their access. Reports for other branches need head-office access.`,
    }
  }

  // ---- personal data: level from the user's ERP permissions
  let level: KycLevel
  let needPurpose = false
  const notes: string[] = []
  if (opts.allowFull) {
    const d = decideLevel(user.access, spec, opts.purpose ?? null)
    if ("needPurpose" in d) {
      return { ok: false, kind: "denied", error: d.ask }
    }
    level = d.level
    if (d.note) notes.push(d.note)
  } else {
    level = user.access.canViewKyc ? "masked" : "none"
    if (spec.reveal && user.access.canUnmask) needPurpose = true
    else if (spec.reveal && user.access.canViewKyc) notes.push("Full Aadhaar / PAN / address needs unmask permission — showing masked values.")
  }
  const { spec: runSpec, withheld, blocked } = applyAccess(spec, ds, level)
  if (blocked) {
    await logRun(user, opts, spec, ds, "DENIED: kyc", 0, started)
    return { ok: false, kind: "denied", error: blocked }
  }

  let built: BuiltQuery
  try {
    built = buildSQL(runSpec, [user.branchId], { kyc: level })
    assertSelectOnly(built.sql)
  } catch (e) {
    return { ok: false, kind: "invalid", error: e instanceof Error ? e.message : String(e) }
  }

  const client = await pool.connect()
  let rows: Record<string, unknown>[]
  let notWorkedOut = 0
  try {
    await client.query("BEGIN READ ONLY")
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`)
    rows = (await client.query(built.sql, built.params)).rows
    if (built.compute) {
      // the Loan Collection screen's figures, loan by loan, in one batch
      const dues = await loadLoanOutstanding(client, rows.map((r) => String(r[COMPUTE_KEY])), String(user.branchId), user.asOf)
      for (const r of rows) {
        const d = dues.get(String(r[COMPUTE_KEY]))
        if (d) {
          if ("outstanding" in r) r.outstanding = d.principal
          if ("interest_outstanding" in r) r.interest_outstanding = d.interest
          if ("penal_outstanding" in r) r.penal_outstanding = d.penal
          if ("total_outstanding" in r) r.total_outstanding = d.total
        } else if (Number(r.outstanding ?? 0) !== 0 || !("outstanding" in r)) {
          notWorkedOut++ // no interest settings: left blank, never guessed
        } else {
          for (const k of built.compute.fields) r[k] = 0
        }
        delete r[COMPUTE_KEY]
      }
      if (built.post) rows = applyPost(rows, built.post)
    }
    await client.query("COMMIT")
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {})
    const msg = e instanceof Error ? e.message : String(e)
    await logRun(user, opts, runSpec, ds, "ERROR: " + msg, 0, started)
    const timeout = /statement timeout/i.test(msg)
    return {
      ok: false,
      kind: "failed",
      error: timeout ? "The report took too long (over 15 seconds). Narrow it with a date range, a filter or grouping." : "The database could not run this report.",
    }
  } finally {
    client.release()
  }

  const headers = built.compute
    ? built.headers.map((h) => (h.key === "outstanding" ? { ...h, label: "Principal Outstanding" } : h))
    : built.headers

  // ---- audit: personal data shown (unmasked data is not returned unless the access is recorded)
  const shown = rows.length ? sensitiveShown(ds, headers.map((h) => h.key)) : []
  if (shown.length && level !== "none") {
    const ok = await auditKyc(user, level === "full" ? "CLAUDE_BOT_KYC_UNMASK" : "CLAUDE_BOT_KYC_VIEW", shown, rows.length, level === "full" ? opts.purpose : null)
    if (!ok && level === "full") {
      await logRun(user, opts, runSpec, ds, "ERROR: audit log unavailable", 0, started)
      return { ok: false, kind: "failed", error: "Unmasked data can't be shown right now because the access could not be recorded in the audit log." }
    }
  }

  const totals = totalsOf(ds, runSpec, headers, rows)
  if (built.compute) {
    notes.push(`Interest and penal interest are as on ${fmtDate(user.asOf)}, worked out with the Loan Collection screen's calculation.`)
    if (notWorkedOut) notes.push(`${notWorkedOut} loan${notWorkedOut > 1 ? "s have" : " has"} no interest settings (loan scheme GL account missing): interest, penal and total are left blank, not estimated.`)
  }
  if (withheld.length) notes.push(`${withheld.join(", ")} withheld: the user's role has no KYC access.`)
  else if (shown.length && level === "masked") notes.push("Aadhaar and PAN are masked (last 4 characters) and addresses show the locality only.")
  else if (shown.length && level === "full") notes.push("Full Aadhaar / PAN / address shown for the stated purpose; recorded in the audit log.")
  if (rows.length >= MAX_ROWS) notes.push(`Only the first ${MAX_ROWS.toLocaleString("en-IN")} rows were read — add a filter or group the report.`)

  await logRun(user, opts, runSpec, ds, "OK", rows.length, started, shown.length ? { level, fields: shown } : undefined)

  return {
    ok: true,
    needPurpose,
    report: {
      id: crypto.randomUUID(),
      title: opts.title,
      plan: opts.plan,
      spec: { ...runSpec, ...(spec.reveal && user.access.canUnmask ? { reveal: true } : {}) },
      understood: describe(runSpec).text,
      headers,
      rows,
      totals,
      rowCount: rows.length,
      notes,
      kyc: { level, withheld, revealed: level === "full" && shown.length > 0 },
      canReveal: user.access.canUnmask && level !== "full" && shown.length > 0,
      ranAt: new Date().toISOString(),
      asOf: user.asOf,
    },
  }
}

/** Distinct values of a field with their counts (scheme names, villages…), for choosing filters. */
export async function lookupValues(user: ReportUser, dataset: string, field: string, contains?: string) {
  let ds: Dataset
  try {
    ds = getDataset(dataset)
  } catch {
    return { ok: false as const, error: `Unknown dataset "${dataset}".` }
  }
  const f = ds.fields.find((x) => x.key === field)
  if (!f) return { ok: false as const, error: `Unknown field "${field}" in ${dataset}.` }
  if (f.sensitive) return { ok: false as const, error: `${f.label} is personal data: its values can't be listed.` }
  if (f.aggregate || f.compute) return { ok: false as const, error: `${f.label} is an amount, not a category.` }
  const count = ds.fields.find((x) => x.aggregate === "COUNT")?.key ?? ds.defaultMeasure
  const spec: ReportSpec = {
    dataset,
    groupBy: [field],
    columns: [count],
    filters: contains ? [{ field, op: "ILIKE", value: `%${contains.replace(/[%_\\]/g, "")}%` }] : [],
    sort: { field: count, dir: "DESC" },
    limit: 60,
  }
  let built: BuiltQuery
  try {
    built = buildSQL(spec, [user.branchId], { kyc: "none" })
    assertSelectOnly(built.sql)
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
  }
  const client = await pool.connect()
  try {
    await client.query("BEGIN READ ONLY")
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`)
    const { rows } = await client.query(built.sql, built.params)
    await client.query("COMMIT")
    return { ok: true as const, values: rows.map((r) => ({ value: r[field], count: Number(r[count] ?? 0) })) }
  } catch {
    await client.query("ROLLBACK").catch(() => {})
    return { ok: false as const, error: "The database could not list these values." }
  } finally {
    client.release()
  }
}

/** Standard ERP report screens that match a question; links come back to Claude Bot. */
export function findReportScreens(query: string): ReportScreenLink[] {
  let links = matchReportScreens(query)
  if (!links.length) {
    const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !/^(report|reports|the|and|for|show|list)$/.test(w))
    links = REPORT_SCREENS.filter((s) => words.some((w) => `${s.name} ${s.description} ${s.group}`.toLowerCase().includes(w)))
      .slice(0, 6)
      .map((s) => ({ name: s.name, description: s.description, group: s.group, href: s.path }))
  }
  return links.map((l) => ({ ...l, href: claudeBotHref(l.href) }))
}

/** A report screen link whose Back button returns to Claude Bot (report-origin.ts). */
export function claudeBotHref(href: string): string {
  const [path, qs = ""] = href.split("?")
  const params = new URLSearchParams(qs)
  params.set("from", "claude-bot")
  return `${path}?${params}`
}

const KYC_ITEM_LABELS = new Set(["Address", "Aadhaar", "PAN", "Ration card", "Driving licence", "Passport"])

export type ProfileOutcome =
  | { ok: true; profile: MemberProfile }
  | { ok: true; matches: { membership_no: string; member_name: string; village: string | null; status: string | null }[] }
  | { ok: false; error: string }

/** One member's consolidated profile across modules, or the members matching a name / mobile. */
export async function memberProfile(user: ReportUser, req: { membership_no?: string; name?: string; mobile?: string }, conversationId?: string | null): Promise<ProfileOutcome> {
  const level: KycLevel = user.access.canViewKyc ? "masked" : "none"
  const client = await pool.connect()
  try {
    await client.query("BEGIN READ ONLY")
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`)
    let membershipNo = req.membership_no
    if (!membershipNo) {
      const matches = await findMembers(client, user.branchId, { name: req.name, mobile: req.mobile?.replace(/\D/g, "") })
      if (matches.length !== 1) {
        await client.query("COMMIT")
        return { ok: true, matches: matches.map((m) => ({ membership_no: m.membership_no, member_name: m.member_name, village: m.village, status: m.status })) }
      }
      membershipNo = matches[0].membership_no
    }
    const profile = await loadMemberProfile(client, user.branchId, membershipNo, { kyc: level, asOf: user.asOf })
    await client.query("COMMIT")
    if (!profile) return { ok: false, error: `Member no ${membershipNo} is not in the user's branch.` }
    if (profile.kycShown?.length) await auditKyc(user, "CLAUDE_BOT_KYC_VIEW", profile.kycShown, 1, null)
    await logRun(user, { source: "member_profile", conversationId }, null, undefined, "PROFILE", 1, Date.now(),
      profile.kycShown?.length ? { level, fields: profile.kycShown } : undefined)
    const { kycShown: _k, kycRestricted, ...rest } = profile
    return { ok: true, profile: { ...rest, kycRestricted } }
  } catch {
    await client.query("ROLLBACK").catch(() => {})
    return { ok: false, error: "The member profile could not be read." }
  } finally {
    client.release()
  }
}

/** The profile as sent to Claude: personal-data items removed (Claude never receives KYC values). */
export function profileForModel(p: MemberProfile) {
  return {
    membershipNo: p.membershipNo,
    name: p.name,
    sections: p.sections.map((s) =>
      s.kind === "fields"
        ? { title: s.title, items: s.items.filter((i) => !KYC_ITEM_LABELS.has(i.label)).map((i) => ({ [i.label]: i.value })) }
        : { title: s.title, columns: s.headers.map((h) => h.label), rows: s.rows.slice(0, 40).map((r) => s.headers.map((h) => r[h.key] ?? null)), rowCount: s.rows.length, totals: s.totals },
    ),
  }
}

// ---------------------------------------------------------------------------
// audit and run log
// ---------------------------------------------------------------------------

type KycAction = "CLAUDE_BOT_KYC_VIEW" | "CLAUDE_BOT_KYC_UNMASK" | "CLAUDE_BOT_KYC_EXPORT"

/** One line in user_audit_logs (entity 'claude_bot'). False when it could not be written. */
export async function auditKyc(user: ReportUser, action: KycAction, fields: string[], rows: number, purpose?: string | null): Promise<boolean> {
  const text = [action, `fields=${fields.join(",")}`, `rows=${rows}`, ...(purpose ? [`purpose=${purpose.replace(/\s+/g, " ").slice(0, 300)}`] : [])].join(" | ")
  try {
    await pool.query(`INSERT INTO user_audit_logs (staff_id, action, entity, entity_id, ip_address) VALUES ($1, $2, 'claude_bot', NULL, $3)`, [user.userId, text, user.ip ?? null])
    return true
  } catch (error) {
    console.error("[claude-bot] KYC audit log failed:", error)
    return false
  }
}

async function logRun(
  user: ReportUser,
  opts: Pick<ExecOptions, "source" | "conversationId" | "purpose">,
  spec: ReportSpec | null,
  ds: Dataset | undefined,
  status: string,
  rowCount: number,
  started: number,
  kyc?: { level: KycLevel; fields: string[] },
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO claude_bot_report_runs (user_id, branch_id, conversation_id, source, spec, status, row_count, kyc_level, kyc_fields, purpose, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        user.userId,
        user.branchId,
        opts.conversationId ?? null,
        opts.source.slice(0, 40),
        spec ? JSON.stringify(redactSpec(spec, ds)) : null,
        status.slice(0, 500),
        rowCount,
        kyc?.level ?? null,
        kyc?.fields ?? null,
        kyc?.level === "full" ? (opts.purpose ?? null) : null,
        Date.now() - started,
      ],
    )
  } catch {
    /* logging must never break a report */
  }
}

/** An Excel / PDF / print of a report on screen: records who exported which personal data. */
export async function logExport(user: ReportUser, input: { format: string; spec: unknown; columns: unknown; rows: unknown }, conversationId: string | null) {
  const format = String(input.format ?? "").toUpperCase().slice(0, 10)
  const rows = Math.max(0, Math.floor(Number(input.rows) || 0))
  const columns: string[] = Array.isArray(input.columns) ? input.columns.map(String).slice(0, 200) : []
  const spec = input.spec && typeof (input.spec as ReportSpec).dataset === "string" ? (input.spec as ReportSpec) : null
  let ds: Dataset | undefined
  try {
    ds = spec ? getDataset(spec.dataset) : undefined
  } catch {
    ds = undefined
  }
  const shown = ds ? sensitiveShown(ds, columns) : []
  if (shown.length && rows) await auditKyc(user, "CLAUDE_BOT_KYC_EXPORT", shown, rows, format)
  await logRun(user, { source: "export", conversationId }, ds ? spec : null, ds, `EXPORT: ${format}`, rows, Date.now(), shown.length ? { level: spec?.reveal ? "full" : "masked", fields: shown } : undefined)
}

export { inr, fmtDate }
