// POST /api/report-chat
//   { message: "branch wise jewel loan outstanding", previous?: ReportSpec } → parse + run
//   { spec: ReportSpec }                                       → run an edited / saved spec as-is
//   { …, purpose: "…" }                                        → stated purpose for unmasked personal data
//   { exportLog: { format, spec, columns, rows } }             → record an Excel / PDF / print of a report
//   { message: "all reports" / "day book" }                   → links to the app's report screens
// Response: { reply, understood, chips, ignored, corrections, alternatives, spec, headers, rows, totals, rowCount, links?,
//             kyc: { level, withheld, revealed } }
//           or { ask, links?, needPurpose? } or { reply, links } (report screens only)
//
// Personal data (Aadhaar, PAN, address): the user's access is read from the database on every
// request (access-server.ts); columns they may not see are withheld in the query itself (builder.ts),
// so the browser — and any export made from it — only ever holds what the user may see.
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { parseQuestion, type KnownValues } from "@/lib/report-bot/parser"
import { loadTeach } from "@/lib/report-bot/teach"
import { describe } from "@/lib/report-bot/describe"
import { COMPUTE_KEY, applyPost, buildSQL } from "@/lib/report-bot/builder"
import { getDataset } from "@/lib/report-bot/catalog"
import { isFormScreen, listRequest, matchReportScreens, type ReportLink } from "@/lib/report-bot/directory"
import type { ReportSpec } from "@/lib/report-bot/spec"
import { findMembers, loadMemberProfile, profileRequest, type ProfileRequest } from "@/lib/report-bot/member-profile"
import { memberOnlyNote } from "@/lib/report-bot/member-parse"
import { applyAccess, decideLevel, redactSpec, redactText, sensitiveShown, type KycLevel, type ReportAccess } from "@/lib/report-bot/access"
import { auditKycAccess, loadReportAccess } from "@/lib/report-bot/access-server"
import { loadLoanOutstanding } from "@/lib/loan-dues-context"

type Session = { userId: string; branch: string; branch_name?: string; businessDate?: string; role: string }

// ---- distinct values per branch (scheme names, villages…) so "Bhavani" or "Crop Loan" become filters
const knownCache = new Map<string, { at: number; values: KnownValues }>()
async function knownValues(branchId: string): Promise<KnownValues> {
  const hit = knownCache.get(branchId)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.values
  const q = async (sql: string, params: unknown[] = [branchId]) => (await pool.query(sql, params)).rows.map(r => String(r.v)).filter(Boolean)
  const values: KnownValues = {
    scheme: [
      ...(await q(`SELECT DISTINCT scheme_name AS v FROM loan_schemes WHERE branch_id = $1`)),
      ...(await q(`SELECT DISTINCT scheme_name AS v FROM savings_schemes WHERE branch_id = $1`)),
      ...(await q(`SELECT DISTINCT scheme_name AS v FROM deposit_schemes WHERE branch_id = $1`)),
    ],
    village: await q(`SELECT DISTINCT ca.village AS v FROM memberships m JOIN customer_address ca ON ca.customer_code = m.customer_code WHERE m.branch_id = $1 AND ca.village IS NOT NULL`),
    taluk: await q(`SELECT DISTINCT ca.thaluk AS v FROM memberships m JOIN customer_address ca ON ca.customer_code = m.customer_code WHERE m.branch_id = $1 AND ca.thaluk IS NOT NULL`),
    // every branch NAME (no data): "only Gobichettipalayam branch" is understood, then checked against the user's access
    branch: await q(`SELECT DISTINCT branch_name AS v FROM branchparameters WHERE branch_name IS NOT NULL`, []),
  }
  knownCache.set(branchId, { at: Date.now(), values })
  return values
}

const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ymd = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : new Date().toISOString().slice(0, 10))
const fmtDate = (d: string) => d.split("-").reverse().join("-")
const ipOf = (req: NextRequest) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null

/** Branches the user's reports cover: the session's branch (head-office consolidation would add child branches here). */
function allowedBranches(session: Session) {
  return { ids: [session.branch], names: [session.branch_name ?? ""].filter(Boolean) }
}

export async function POST(req: NextRequest) {
  const session = (await getSession()) as Session | null
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  // live role + KYC permissions; fail closed
  let access: (ReportAccess & { role: string }) | null
  try {
    access = await loadReportAccess(session.userId)
  } catch (e) {
    console.error("[report-bot] access lookup failed:", e)
    return NextResponse.json({ error: "Could not check your access. Try again." }, { status: 500 })
  }
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

  const body = await req.json().catch(() => ({}))
  if (body.exportLog) return logExport(session, body.exportLog, req)

  const scope = allowedBranches(session)
  const purpose = typeof body.purpose === "string" ? body.purpose.trim().slice(0, 300) : null

  let spec: ReportSpec
  let ignored: string[] = [], corrections: { from: string; to: string }[] = [], alternatives: string[] = []
  let links: ReportLink[] = []
  let followUp = false
  const message = String(body.message ?? "").slice(0, 500)
  if (body.spec) {
    spec = body.spec as ReportSpec // edited chips / saved report — validated field-by-field inside buildSQL
  } else {
    if (!message.trim()) return NextResponse.json({ ask: "Type the report you need, e.g. \"scheme wise loan outstanding\"" })

    // "all reports" / "list of loan reports" → the report screens, nothing to query
    const listed = listRequest(message)
    if (listed) {
      await logRun(session, message, null, "LIST", listed.length)
      return NextResponse.json({
        reply: `Here ${listed.length === 1 ? "is the report" : `are the ${listed.length} reports`} you can open. ` +
          `Click one to open it, or ask me for figures in plain words, e.g. "scheme wise loan outstanding".`,
        links: listed,
      })
    }
    // one member's consolidated profile ("member no 101 details", "profile of Ravi Kumar", "aadhaar 1234 5678 9012")
    const wanted = profileRequest(message)
    if (wanted) return answerProfile(session, message, wanted, access.canViewKyc ? "masked" : "none", req)

    // a report screen named in the question ("day book", "balance sheet") is offered alongside the answer
    links = matchReportScreens(message)
    // a form / notice / voucher screen ("loan demand notice", "print voucher") is opened, not queried
    if (links.length && links.every(isFormScreen)) {
      await logRun(session, message, null, "SCREEN", links.length)
      return NextResponse.json({ reply: screenReply(links), links })
    }
    const today = session.businessDate ? new Date(session.businessDate) : new Date()
    // the previous answer's report, so "now for Bhavani" / "only npa" change it (validated again in buildSQL)
    const previous = body.previous && typeof body.previous === "object" && typeof body.previous.dataset === "string" ? (body.previous as ReportSpec) : undefined
    const parsed = parseQuestion(message, await knownValues(session.branch), today, await loadTeach(pool, session.branch), previous)
    if ("ask" in parsed) {
      if (links.length) {
        await logRun(session, message, null, "SCREEN", links.length)
        return NextResponse.json({ reply: screenReply(links), links })
      }
      await logRun(session, message, null, "UNMATCHED", 0, message.toLowerCase().split(/\s+/))
      return NextResponse.json({ ask: parsed.ask + ' Type "all reports" to see every report screen.', corrections: parsed.corrections ?? [] })
    }
    spec = parsed.spec; ignored = parsed.ignored; corrections = parsed.corrections; alternatives = parsed.alternatives
    followUp = !!parsed.followUp
  }

  let ds
  try { ds = getDataset(spec.dataset) } catch (e: any) { return NextResponse.json({ ask: e.message }) }

  // ---- branch scope: a branch outside the user's access is refused, not silently returned empty
  const otherBranch = spec.filters.find(f => f.field === "branch" && (f.op === "=" || f.op === "ILIKE") &&
    !scope.names.some(n => n.toUpperCase() === String(f.value).replace(/%/g, "").trim().toUpperCase()))
  if (otherBranch) {
    const asked = String(otherBranch.value).replace(/%/g, "")
    await logRun(session, message || null, spec, "DENIED: branch", 0, [], ds)
    return NextResponse.json({
      ask: `Your reports cover ${scope.names.join(", ") || "your own branch"} only — ${asked} is outside your access. ` +
        `Reports for other branches need head-office access.`,
      spec: previousSafe(spec),
    })
  }

  // ---- personal data: decide the level, withhold what the user may not see
  const decision = decideLevel(access, spec, purpose)
  if ("needPurpose" in decision) {
    return NextResponse.json({ ask: decision.ask, needPurpose: true, spec, understood: describe(spec).text })
  }
  const level: KycLevel = decision.level
  const { spec: runSpec, withheld, blocked } = applyAccess(spec, ds, level)
  if (blocked) {
    await logRun(session, message || null, spec, "DENIED: kyc", 0, [], ds)
    return NextResponse.json({ ask: blocked })
  }

  let built
  try {
    built = buildSQL(runSpec, scope.ids, { kyc: level })
  } catch (e: any) {
    if (links.length) return NextResponse.json({ reply: screenReply(links), links })
    return NextResponse.json({ ask: e.message, spec: runSpec, understood: describe(runSpec).text }, { status: 200 })
  }

  const asOf = ymd(session.businessDate)
  const client = await pool.connect()
  try {
    // read-only, time-boxed: a report can never change data or hang the DB
    await client.query("BEGIN READ ONLY")
    await client.query("SET LOCAL statement_timeout = '15s'")
    let { rows } = await client.query(built.sql, built.params)

    // ---- Loan Collection figures, loan by loan, in one batch (same calculation as the screen)
    let notWorkedOut = 0
    if (built.compute) {
      const dues = await loadLoanOutstanding(client, rows.map(r => String(r[COMPUTE_KEY])), String(session.branch), asOf)
      for (const r of rows) {
        const d = dues.get(String(r[COMPUTE_KEY]))
        if (d) {
          if ("outstanding" in r) r.outstanding = d.principal // the screen's principal (schedule's when not recorded)
          if ("interest_outstanding" in r) r.interest_outstanding = d.interest
          if ("penal_outstanding" in r) r.penal_outstanding = d.penal
          if ("total_outstanding" in r) r.total_outstanding = d.total
        } else if (Number(r.outstanding ?? 0) !== 0 || !("outstanding" in r)) {
          notWorkedOut++ // no interest settings: shown blank, never guessed
        } else {
          // nothing outstanding: nothing due
          for (const k of built.compute.fields) r[k] = 0
        }
        delete r[COMPUTE_KEY]
      }
      if (built.post) rows = applyPost(rows, built.post)
    }
    await client.query("COMMIT")

    const headers = built.compute
      ? built.headers.map(h => (h.key === "outstanding" ? { ...h, label: "Principal Outstanding" } : h))
      : built.headers

    // ---- audit: personal data shown (unmasked data is never returned unless the audit is recorded)
    const shown = rows.length ? sensitiveShown(ds, headers.map(h => h.key)) : []
    if (shown.length && level !== "none") {
      const ok = await auditKycAccess({
        userId: session.userId, action: level === "full" ? "REPORT_BOT_KYC_UNMASK" : "REPORT_BOT_KYC_VIEW",
        fields: shown, rows: rows.length, purpose: level === "full" ? purpose : null, ip: ipOf(req),
      })
      if (!ok && level === "full") {
        await logRun(session, message || null, runSpec, "ERROR: audit log unavailable", 0, ignored, ds)
        return NextResponse.json({ error: "Unmasked data can't be shown right now because the access could not be recorded in the audit log. Try again, or ask for the masked report." }, { status: 503 })
      }
    }

    const totals: Record<string, number> = {}
    for (const h of headers) {
      const f = ds.fields.find(x => x.key === h.key)
      if (f?.aggregate !== "SUM" && f?.aggregate !== "COUNT") continue
      if (f.perMember && !runSpec.groupBy.length && !runSpec.summary) {
        // detail rows repeat a member's value on each of their loans → total it once per member
        if (!headers.some(x => x.key === "membership_no")) continue
        const seen = new Map<string, number>()
        for (const r of rows) seen.set(String(r.membership_no), Number(r[h.key] ?? 0))
        totals[h.key] = [...seen.values()].reduce((a, b) => a + b, 0)
      } else {
        totals[h.key] = rows.reduce((sum, r) => sum + Number(r[h.key] ?? 0), 0)
      }
    }

    // the headline figure: Total Outstanding when it was worked out, else the first amount asked for
    const mainKey = headers.some(h => h.key === "total_outstanding") ? "total_outstanding" : (runSpec.columns[0] ?? ds.defaultMeasure)
    const main = headers.find(h => h.key === mainKey)
    const { text: understood, chips } = describe(runSpec)
    const lines = [
      ...(followUp ? ["Updated your last report."] : []),
      rows.length === 0 ? "No records found for this report."
        : `${rows.length} row${rows.length > 1 ? "s" : ""}` +
          (main && totals[main.key] !== undefined ? `, total ${main.label} ${/count|weight|items/.test(main.key) ? totals[main.key].toLocaleString("en-IN", { maximumFractionDigits: 3 }) + (/weight/.test(main.key) ? " g" : "") : inr(totals[main.key])}` : "") + ".",
    ]
    if (built.compute) {
      lines.push(`Interest and penal interest are as on ${fmtDate(asOf)}, worked out as on the Loan Collection screen.`)
      if (notWorkedOut) lines.push(`${notWorkedOut} loan${notWorkedOut > 1 ? "s have" : " has"} no interest settings (loan scheme GL account missing) — interest, penal and total are left blank for ${notWorkedOut > 1 ? "them" : "it"}.`)
    }
    if (withheld.length) {
      lines.push(`${withheld.join(", ")} ${withheld.length > 1 ? "are" : "is"} restricted: your role has no KYC access, so ${withheld.length > 1 ? "these columns are" : "this column is"} not included. The rest of the report is shown. Ask your administrator if you need KYC access.`)
    } else if (shown.length && level === "masked") {
      lines.push("Aadhaar and PAN are masked (last 4 characters) and addresses show the locality only.")
    } else if (shown.length && level === "full") {
      lines.push("Full Aadhaar / PAN / address shown for the stated purpose; this access is recorded in the audit log.")
    }
    if ("note" in decision && decision.note) lines.push(decision.note)
    if (corrections.length) lines.push(`Read "${corrections.map(c => c.from).join('", "')}" as "${corrections.map(c => c.to).join('", "')}".`)
    if (ignored.length) lines.push(`Not used: "${ignored.join('", "')}". If these matter, rephrase` +
      (access.role === "admin" ? " or teach them in Teach." : " or ask your admin to teach them."))
    if (alternatives.length) lines.push(`Did you mean ${alternatives.join(" or ")}? Ask again with that name to switch.`)
    if (rows.length === 5000) lines.push("Showing the first 5,000 rows — add a filter or group it.")
    if (links.length) lines.push(`For the formatted, printable report open ${links.map(l => l.name).join(" or ")} below.`)
    const note = memberOnlyNote(message.toLowerCase(), runSpec.dataset)
    if (note) lines.push(note)

    await logRun(session, message || null, runSpec, "OK", rows.length, ignored, ds, { level, fields: shown, purpose: level === "full" ? purpose : null })
    return NextResponse.json({
      reply: lines.join(" "), understood, chips, ignored, corrections, alternatives,
      // the spec returned keeps the user's request (e.g. reveal) so follow-ups build on it
      // only a user who may unmask carries the request on to follow-ups (others would be told "masked" every time)
      spec: { ...runSpec, ...(spec.reveal && access.canUnmask ? { reveal: true } : {}) },
      headers, rows, totals, rowCount: rows.length, links, followUp,
      kyc: { level, withheld, revealed: level === "full" && shown.length > 0 },
    })
  } catch (e: any) {
    await client.query("ROLLBACK").catch(() => {})
    await logRun(session, message || null, runSpec, "ERROR: " + e.message, 0, [], ds)
    return NextResponse.json({ error: "Report failed: " + e.message }, { status: 500 })
  } finally {
    client.release()
  }
}

/** A spec safe to keep as "previous" after a refused branch: without the refused branch filter. */
function previousSafe(spec: ReportSpec): ReportSpec {
  return { ...spec, filters: spec.filters.filter(f => f.field !== "branch") }
}

/** One member's profile — or, for a name / mobile matching several members, the list to choose from. */
async function answerProfile(session: Session, message: string, wanted: ProfileRequest, level: KycLevel, req: NextRequest) {
  const byId = wanted.aadhaar ? "Aadhaar" : wanted.pan ? "PAN" : null
  if (byId && level === "none") {
    await logRun(session, message, null, "DENIED: kyc", 0)
    return NextResponse.json({ ask: `Searching members by ${byId} needs KYC access. Search by member no, name or mobile instead, or ask your administrator for KYC access.` })
  }
  const client = await pool.connect()
  try {
    await client.query("BEGIN READ ONLY")
    await client.query("SET LOCAL statement_timeout = '15s'")
    let membershipNo = wanted.membershipNo
    if (!membershipNo) {
      const matches = await findMembers(client, session.branch, wanted)
      const what = wanted.name ? `named "${wanted.name}"` : wanted.mobile ? `with mobile ${wanted.mobile}` : `with that ${byId}`
      if (matches.length !== 1) {
        await client.query("COMMIT")
        await logRun(session, message, null, matches.length ? "PROFILE-CHOOSE" : "PROFILE-NONE", matches.length)
        if (!matches.length) return NextResponse.json({ ask: `No member ${what} in your branch. Check the ${byId ? "number" : "spelling"}, or ask with the member number, e.g. "member no 101 details".` })
        return NextResponse.json({
          reply: `${matches.length}${matches.length === 50 ? "+" : ""} members ${what}. Ask for one of them by number, e.g. "member no ${matches[0].membership_no} details".`,
          headers: [
            { key: "membership_no", label: "Member No", type: "text" }, { key: "member_name", label: "Member Name", type: "text" },
            { key: "mobile", label: "Mobile", type: "text" }, { key: "village", label: "Village", type: "text" }, { key: "status", label: "Status", type: "text" },
          ],
          rows: matches, totals: {}, rowCount: matches.length,
        })
      }
      membershipNo = matches[0].membership_no
    }
    const profile = await loadMemberProfile(client, session.branch, membershipNo, { kyc: level, asOf: ymd(session.businessDate) })
    await client.query("COMMIT")
    await logRun(session, message, null, profile ? "PROFILE" : "PROFILE-NONE", profile ? 1 : 0, [], undefined, profile?.kycShown?.length ? { level, fields: profile.kycShown, purpose: null } : undefined)
    if (!profile) return NextResponse.json({ ask: `Member no ${membershipNo} is not in your branch.` })
    if (profile.kycShown?.length) {
      await auditKycAccess({ userId: session.userId, action: "REPORT_BOT_KYC_VIEW", fields: profile.kycShown, rows: 1, ip: ipOf(req) })
    }
    const restricted = profile.kycRestricted ? " Aadhaar, PAN, other ID numbers and the address are restricted: your role has no KYC access." : ""
    const { kycShown: _k, kycRestricted: _r, ...publicProfile } = profile
    return NextResponse.json({ reply: `Member no ${profile.membershipNo} — ${profile.name}: complete profile across all modules. Loan interest and penal are as on ${fmtDate(ymd(session.businessDate))}.${restricted}`, profile: publicProfile })
  } catch (e: any) {
    await client.query("ROLLBACK").catch(() => {})
    await logRun(session, message, null, "ERROR: " + e.message)
    return NextResponse.json({ error: "Member profile failed: " + e.message }, { status: 500 })
  } finally {
    client.release()
  }
}

/**
 * An Excel / PDF / print of a report on screen. The file holds only rows the server already
 * returned (masked as for the screen); this records who exported which personal data.
 */
async function logExport(session: Session, exp: any, req: NextRequest) {
  const format = String(exp?.format ?? "").toUpperCase().slice(0, 10)
  const rows = Math.max(0, Math.floor(Number(exp?.rows) || 0))
  const columns: string[] = Array.isArray(exp?.columns) ? exp.columns.map(String).slice(0, 200) : []
  let spec: ReportSpec | null = exp?.spec && typeof exp.spec.dataset === "string" ? exp.spec : null
  let ds
  try { ds = spec ? getDataset(spec.dataset) : undefined } catch { spec = null }
  const shown = ds ? sensitiveShown(ds, columns) : []
  if (shown.length && rows) await auditKycAccess({ userId: session.userId, action: "REPORT_BOT_KYC_EXPORT", fields: shown, rows, ip: ipOf(req), purpose: format })
  await logRun(session, null, spec, `EXPORT: ${format}`, rows, [], ds, shown.length ? { level: spec?.reveal ? "full" : "masked", fields: shown, purpose: null } : undefined)
  return NextResponse.json({ ok: true })
}

function screenReply(links: ReportLink[]): string {
  return links.length === 1
    ? `${links[0].name}: ${links[0].description}. Open it below to choose the dates, view, print or download it.`
    : `These report screens match your question — open one below to view, print or download it.`
}

/**
 * report_bot_log: the question and spec with any Aadhaar / PAN typed masked; for personal data
 * shown, the access level, columns and purpose (scripts/101; written without them on an older table).
 */
async function logRun(
  session: Session, message: string | null, spec: ReportSpec | null, status: string, rowCount = 0, ignored: string[] = [],
  ds?: ReturnType<typeof getDataset>, kyc?: { level: KycLevel; fields: string[]; purpose: string | null },
) {
  const base = [session.branch, session.userId, redactText(message), spec ? JSON.stringify(redactSpec(spec, ds)) : null, status.slice(0, 500), rowCount, ignored]
  try {
    if (kyc) {
      await pool.query(
        `INSERT INTO report_bot_log (branch_id, user_id, question, spec, status, row_count, ignored_words, kyc_level, kyc_fields, purpose)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [...base, kyc.level, kyc.fields, kyc.purpose]
      )
      return
    }
  } catch { /* table without the KYC columns yet: log the run without them */ }
  try {
    await pool.query(
      `INSERT INTO report_bot_log (branch_id, user_id, question, spec, status, row_count, ignored_words) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      base
    )
  } catch { /* logging must never break a report */ }
}
