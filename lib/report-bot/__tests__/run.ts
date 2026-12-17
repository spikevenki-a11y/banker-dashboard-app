// Runs every question in questions.ts: parse → check expectations → build SQL → (optionally) execute.
//   npx tsx lib/report-bot/__tests__/run.ts                 (parse + build only)
//   DATABASE_URL=postgres://… npx tsx lib/report-bot/__tests__/run.ts   (also runs each query, READ ONLY)
import { CASES, FOLLOWUPS } from "./questions"
import { parseQuestion } from "../parser"
import { buildSQL } from "../builder"
import { describe } from "../describe"

const KNOWN = { scheme: ["JEWEL LOAN", "CROP LOAN", "SB GENERAL"], village: ["Bhavani", "Kodumudi"], branch: ["Gobichettipalayam", "Erode Main"] }
const TODAY = new Date("2026-11-25")
const TEACH = {
  rewrites: [{ from: "நகை கடன்", to: "gold loan" }, { from: "நிலுவை", to: "outstanding" }],
}

function check(r: any, expect: string): string[] {
  const errs: string[] = []
  const s = r.spec
  for (const e of expect.split(" ").reduce<string[]>((a, t) => (/^(ds=|g:|c:|f:|like:|from:|to:|df:|sum$|sort:|lim:|nolim$|reveal$|noreveal$|clean$|fix:|follow$|nofollow$|nofilter:|ask$|nogroup$)/.test(t) || !a.length ? [...a, t] : [...a.slice(0, -1), a[a.length - 1] + " " + t]), [])) {
    const [k, ...rest] = e.split(/[:=]/); const v = e.slice(k.length + 1)
    if (k === "ds" && s.dataset !== v) errs.push(`dataset ${s.dataset} ≠ ${v}`)
    if (k === "g" && !s.groupBy.includes(v)) errs.push(`no group ${v} (got ${s.groupBy})`)
    if (k === "c" && !s.columns.includes(v)) errs.push(`no column ${v} (got ${s.columns})`)
    if (k === "from" && s.from !== v) errs.push(`from ${s.from} ≠ ${v}`)
    if (k === "to" && s.to !== v) errs.push(`to ${s.to} ≠ ${v}`)
    if (k === "df" && s.dateField !== v) errs.push(`dateField ${s.dateField} ≠ ${v}`)
    if (k === "sum" && !s.summary) errs.push("not a totals report")
    if (k === "lim" && s.limit !== Number(v)) errs.push(`limit ${s.limit} ≠ ${v}`)
    if (k === "nolim" && s.limit !== undefined) errs.push(`limited to ${s.limit}`)
    if (k === "reveal" && !s.reveal) errs.push("not asked to unmask")
    if (k === "noreveal" && s.reveal) errs.push("still unmasked")
    if (k === "sort") { const [f, d] = v.split(":"); if (s.sort?.field !== f || s.sort?.dir !== d) errs.push(`sort ${JSON.stringify(s.sort)} ≠ ${v}`) }
    if (k === "clean" && r.ignored.length) errs.push(`ignored: ${r.ignored.join(", ")}`)
    if (k === "fix" && !r.corrections.some((c: any) => c.from === v)) errs.push(`no correction for ${v}`)
    if (k === "follow" && !r.followUp) errs.push("not treated as a follow-up")
    if (k === "nofollow" && r.followUp) errs.push("wrongly treated as a follow-up")
    if (k === "nofilter" && s.filters.some((f: any) => f.field === v)) errs.push(`still filtered on ${v}`)
    if (k === "nogroup" && (s.groupBy.length || s.summary)) errs.push(`grouped: ${s.groupBy} ${s.summary ? "(totals)" : ""}`)
    if (k === "like") { // like:field:text → ILIKE '%text%'
      const [fl, ...t] = v.split(":")
      if (!s.filters.some((f: any) => f.field === fl && f.op === "ILIKE" && String(f.value).toLowerCase() === `%${t.join(":").toLowerCase()}%`)) errs.push(`no search ${v} (got ${JSON.stringify(s.filters)})`)
    }
    if (k === "f") {
      if (/^[a-z_]+:[A-Z]+$/.test(v)) { // f:field:PREFIX → ILIKE 'PREFIX%'
        const [fl, pre] = v.split(":")
        if (!s.filters.some((f: any) => f.field === fl && String(f.value).toUpperCase().startsWith(pre))) errs.push(`no filter ${v}`)
        continue
      }
      const m = v.match(/^([a-z_]+)(:BETWEEN:([\d.]+):([\d.]+)|(!=|>=|<=|=|>|<)(.+))$/)!
      const ok = s.filters.some((f: any) => f.field === m[1] && (m[2].startsWith(":BETWEEN")
        ? f.op === "BETWEEN" && Number(f.value) === Number(m[3]) && Number(f.value2) === Number(m[4])
        : f.op === m[5] && String(f.value).toUpperCase() === m[6].toUpperCase()))
      if (!ok) errs.push(`no filter ${v} (got ${JSON.stringify(s.filters)})`)
    }
    void rest
  }
  return errs
}

;(async () => {
  let pg: any
  if (process.env.DATABASE_URL || process.env.PGHOST) {
    const { Client } = await import("pg")
    pg = new Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {})
    await pg.connect()
  }
  let pass = 0
  const fails: string[] = []
  for (const [q, expect] of CASES) {
    const r: any = parseQuestion(q, KNOWN, TODAY, TEACH)
    if (r.ask) { if (/(^| )ask$/.test(expect)) pass++; else fails.push(`✗ ${q}\n    → asked: ${r.ask.slice(0, 80)}`); continue }
    if (/(^| )ask$/.test(expect)) { fails.push(`✗ ${q}\n    → should have asked, got ${describe(r.spec).text}`); continue }
    const errs = check(r, expect)
    try {
      // a user with KYC view access (masked); access rules themselves are tested in access.test.ts
      const b = buildSQL(r.spec, [1], { kyc: "masked" })
      if (pg) { await pg.query("BEGIN READ ONLY"); await pg.query(b.sql, b.params); await pg.query("ROLLBACK") }
    } catch (e: any) { errs.push("SQL: " + e.message); if (pg) await pg.query("ROLLBACK").catch(() => {}) }
    if (errs.length) fails.push(`✗ ${q}\n    → ${describe(r.spec).text}\n    ${errs.join("\n    ")}`)
    else pass++
  }
  // follow-up conversations
  let fpass = 0, fcount = 0
  for (const convo of FOLLOWUPS) {
    let prev: any
    for (const [q, expect] of convo) {
      fcount++
      const r: any = parseQuestion(q, KNOWN, TODAY, TEACH, prev)
      if (r.ask) { if (/(^| )ask$/.test(expect)) fpass++; else fails.push(`✗ [follow-up] ${q}\n    → asked: ${r.ask.slice(0, 100)}`); continue }
      const errs = check(r, expect)
      try { const b = buildSQL(r.spec, [1], { kyc: "masked" }); if (pg) { await pg.query("BEGIN READ ONLY"); await pg.query(b.sql, b.params); await pg.query("ROLLBACK") } }
      catch (e: any) { errs.push("SQL: " + e.message); if (pg) await pg.query("ROLLBACK").catch(() => {}) }
      if (errs.length) fails.push(`✗ [follow-up] ${q}\n    → ${describe(r.spec).text}\n    ${errs.join("\n    ")}`)
      else fpass++
      prev = r.spec
    }
  }
  console.log(fails.join("\n"))
  console.log(`\n${pass}/${CASES.length} questions passed, ${fpass}/${fcount} follow-up steps passed`)
  if (pg) await pg.end()
  process.exit(fails.length ? 1 : 0)
})()
