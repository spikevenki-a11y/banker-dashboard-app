// POST /api/report-chat
//   { message: "branch wise jewel loan outstanding" }        → parse + run
//   { spec: ReportSpec }                                       → run an edited / saved spec as-is
//   { message: "all reports" / "day book" }                   → links to the app's report screens
// Response: { reply, understood, chips, ignored, corrections, alternatives, spec, headers, rows, totals, rowCount, links? }
//           or { ask, links? } or { reply, links } (report screens only)
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { parseQuestion, type KnownValues } from "@/lib/report-bot/parser"
import { loadTeach } from "@/lib/report-bot/teach"
import { describe } from "@/lib/report-bot/describe"
import { buildSQL } from "@/lib/report-bot/builder"
import { getDataset } from "@/lib/report-bot/catalog"
import { isFormScreen, listRequest, matchReportScreens, type ReportLink } from "@/lib/report-bot/directory"
import type { ReportSpec } from "@/lib/report-bot/spec"
import { findMembers, loadMemberProfile, profileRequest, type ProfileRequest } from "@/lib/report-bot/member-profile"
import { memberOnlyNote } from "@/lib/report-bot/member-parse"

// ---- distinct values per branch (scheme names, villages…) so "Bhavani" or "Crop Loan" become filters
const knownCache = new Map<string, { at: number; values: KnownValues }>()
async function knownValues(branchId: string): Promise<KnownValues> {
  const hit = knownCache.get(branchId)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.values
  const q = async (sql: string) => (await pool.query(sql, [branchId])).rows.map(r => String(r.v)).filter(Boolean)
  const values: KnownValues = {
    scheme: [
      ...(await q(`SELECT DISTINCT scheme_name AS v FROM loan_schemes WHERE branch_id = $1`)),
      ...(await q(`SELECT DISTINCT scheme_name AS v FROM savings_schemes WHERE branch_id = $1`)),
      ...(await q(`SELECT DISTINCT scheme_name AS v FROM deposit_schemes WHERE branch_id = $1`)),
    ],
    village: await q(`SELECT DISTINCT ca.village AS v FROM memberships m JOIN customer_address ca ON ca.customer_code = m.customer_code WHERE m.branch_id = $1 AND ca.village IS NOT NULL`),
    taluk: await q(`SELECT DISTINCT ca.thaluk AS v FROM memberships m JOIN customer_address ca ON ca.customer_code = m.customer_code WHERE m.branch_id = $1 AND ca.thaluk IS NOT NULL`),
  }
  knownCache.set(branchId, { at: Date.now(), values })
  return values
}

const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 })

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const branchIds = [session.branch] // head-office consolidation: pass child branch ids here

  let spec: ReportSpec
  let ignored: string[] = [], corrections: { from: string; to: string }[] = [], alternatives: string[] = []
  let links: ReportLink[] = []
  let followUp = false
  if (body.spec) {
    spec = body.spec as ReportSpec // edited chips / saved report — validated field-by-field inside buildSQL
  } else {
    const message = String(body.message ?? "").slice(0, 500)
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
    // one member's consolidated profile ("member no 101 details", "profile of Ravi Kumar")
    const wanted = profileRequest(message)
    if (wanted) return answerProfile(session, message, wanted)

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

  let built
  try {
    built = buildSQL(spec, branchIds)
  } catch (e: any) {
    if (links.length) return NextResponse.json({ reply: screenReply(links), links })
    return NextResponse.json({ ask: e.message, spec, understood: describe(spec).text }, { status: 200 })
  }

  const client = await pool.connect()
  try {
    // read-only, time-boxed: a report can never change data or hang the DB
    await client.query("BEGIN READ ONLY")
    await client.query("SET LOCAL statement_timeout = '15s'")
    const { rows } = await client.query(built.sql, built.params)
    await client.query("COMMIT")

    const totals: Record<string, number> = {}
    for (const h of built.headers) {
      const f = getDataset(spec.dataset).fields.find(x => x.key === h.key)
      if (f?.aggregate !== "SUM" && f?.aggregate !== "COUNT") continue
      if (f.perMember && !spec.groupBy.length && !spec.summary) {
        // detail rows repeat a member's value on each of their loans → total it once per member
        if (!built.headers.some(x => x.key === "membership_no")) continue
        const seen = new Map<string, number>()
        for (const r of rows) seen.set(String(r.membership_no), Number(r[h.key] ?? 0))
        totals[h.key] = [...seen.values()].reduce((a, b) => a + b, 0)
      } else {
        totals[h.key] = rows.reduce((sum, r) => sum + Number(r[h.key] ?? 0), 0)
      }
    }

    const ds = getDataset(spec.dataset)
    const main = built.headers.find(h => h.key === (spec.columns[0] ?? ds.defaultMeasure))
    const { text: understood, chips } = describe(spec)
    const lines = [
      ...(followUp ? ["Updated your last report."] : []),
      rows.length === 0 ? "No records found for this report."
        : `${rows.length} row${rows.length > 1 ? "s" : ""}` +
          (main && totals[main.key] !== undefined ? `, total ${main.label} ${/count|weight|items/.test(main.key) ? totals[main.key].toLocaleString("en-IN", { maximumFractionDigits: 3 }) + (/weight/.test(main.key) ? " g" : "") : inr(totals[main.key])}` : "") + ".",
    ]
    if (corrections.length) lines.push(`Read "${corrections.map(c => c.from).join('", "')}" as "${corrections.map(c => c.to).join('", "')}".`)
    if (ignored.length) lines.push(`Not used: "${ignored.join('", "')}". If these matter, rephrase` +
      (session.role === "admin" ? " or teach them in Teach." : " or ask your admin to teach them."))
    if (alternatives.length) lines.push(`Did you mean ${alternatives.join(" or ")}? Ask again with that name to switch.`)
    if (rows.length === 5000) lines.push("Showing the first 5,000 rows — add a filter or group it.")
    if (links.length) lines.push(`For the formatted, printable report open ${links.map(l => l.name).join(" or ")} below.`)
    const note = memberOnlyNote(String(body.message ?? "").toLowerCase(), spec.dataset)
    if (note) lines.push(note)

    await logRun(session, body.message ?? null, spec, "OK", rows.length, ignored)
    return NextResponse.json({
      reply: lines.join(" "), understood, chips, ignored, corrections, alternatives,
      spec, headers: built.headers, rows, totals, rowCount: rows.length, links, followUp,
    })
  } catch (e: any) {
    await client.query("ROLLBACK").catch(() => {})
    await logRun(session, body.message ?? null, spec, "ERROR: " + e.message)
    return NextResponse.json({ error: "Report failed: " + e.message }, { status: 500 })
  } finally {
    client.release()
  }
}

/** One member's profile — or, for a name / mobile matching several members, the list to choose from. */
async function answerProfile(session: { userId: string; branch: string }, message: string, wanted: ProfileRequest) {
  const client = await pool.connect()
  try {
    await client.query("BEGIN READ ONLY")
    await client.query("SET LOCAL statement_timeout = '15s'")
    let membershipNo = wanted.membershipNo
    if (!membershipNo) {
      const matches = await findMembers(client, session.branch, wanted)
      const what = wanted.name ? `named "${wanted.name}"` : `with mobile ${wanted.mobile}`
      if (matches.length !== 1) {
        await client.query("COMMIT")
        await logRun(session, message, null, matches.length ? "PROFILE-CHOOSE" : "PROFILE-NONE", matches.length)
        if (!matches.length) return NextResponse.json({ ask: `No member ${what} in your branch. Check the spelling, or ask with the member number, e.g. "member no 101 details".` })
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
    const profile = await loadMemberProfile(client, session.branch, membershipNo)
    await client.query("COMMIT")
    await logRun(session, message, null, profile ? "PROFILE" : "PROFILE-NONE", profile ? 1 : 0)
    if (!profile) return NextResponse.json({ ask: `Member no ${membershipNo} is not in your branch.` })
    return NextResponse.json({ reply: `Member no ${profile.membershipNo} — ${profile.name}: complete profile across all modules.`, profile })
  } catch (e: any) {
    await client.query("ROLLBACK").catch(() => {})
    await logRun(session, message, null, "ERROR: " + e.message)
    return NextResponse.json({ error: "Member profile failed: " + e.message }, { status: 500 })
  } finally {
    client.release()
  }
}

function screenReply(links: ReportLink[]): string {
  return links.length === 1
    ? `${links[0].name}: ${links[0].description}. Open it below to choose the dates, view, print or download it.`
    : `These report screens match your question — open one below to view, print or download it.`
}

async function logRun(session: { userId: string; branch: string }, message: string | null, spec: ReportSpec | null, status: string, rowCount = 0, ignored: string[] = []) {
  try {
    await pool.query(
      `INSERT INTO report_bot_log (branch_id, user_id, question, spec, status, row_count, ignored_words) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [session.branch, session.userId, message, spec ? JSON.stringify(spec) : null, status.slice(0, 500), rowCount, ignored]
    )
  } catch { /* logging must never break a report */ }
}
