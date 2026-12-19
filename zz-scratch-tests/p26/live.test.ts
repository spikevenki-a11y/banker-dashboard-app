import { it, vi, expect } from "vitest"
import { writeFileSync } from "node:fs"
const h = vi.hoisted(() => {
  const { createRequire } = require("node:module")
  const req = createRequire("D:/ZueTech/banker-dashboard-app/package.json")
  req("dotenv").config({ quiet: true, path: "D:/ZueTech/banker-dashboard-app/.env.local" })
  const { Pool } = req("pg")
  const u = new URL(process.env.POSTGRES_URL)
  const pool = new Pool({ host: u.hostname, port: Number(u.port) || 5432, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1), ssl: { rejectUnauthorized: false }, max: 3 })
  pool.on("connect", (c: any) => c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY; SET default_transaction_read_only = on"))
  const session = { branch: "23108001", userId: "430dccda-89d6-4afa-b692-64c749e2c799", businessDate: "2026-12-14" }
  return { pool, session }
})
vi.mock("@/lib/connection/db", () => ({ default: h.pool }))
vi.mock("@/lib/auth/session", () => ({ getSession: async () => h.session }))
import { NextRequest } from "next/server"
import { GET } from "@/app/api/reports/loans/proforma-26/route"

const call = async (q: string) => {
  const r = await GET(new NextRequest(`http://x/api/reports/loans/proforma-26?${q}`))
  return { status: r.status, body: await r.json() }
}

it("live read-only", async () => {
  const out: any = {}
  for (const b of ["23108001", "23117001"]) {
    h.session.branch = b
    const list = await call("list=schemes")
    console.log(b, "types", JSON.stringify(list.body.types), "schemes", list.body.schemes.length)
    for (const s of ["ALL", "T-LT", "T-GOLD", "T-OTHER", "T-MT"]) {
      const t0 = Date.now()
      const r = await call(`from=2026-11-01&to=2026-11-30&scheme=${s}`)
      if (r.status !== 200) { console.log(b, s, r.status, r.body.error); continue }
      const g = r.body.register
      const sum = g.groups.reduce((a: number, x: any) => a + x.total, 0)
      console.log(b, s, `${Date.now() - t0}ms`, "asOn", r.body.asOn, "count", g.count, "total", g.total, "groups", g.groups.map((x: any) => `${x.label}:${x.rows.length}:${x.total}`).join("|"),
        "sum ok", Math.round(sum * 100) === Math.round(g.total * 100), "rec", g.reconciled, "excl", g.excluded.length, "migr", g.migratedLoans, "credit", g.credit.length, "mismatch", g.mismatch.length)
      if (s === "ALL") { console.log(g.notes.join("\n")); out[b] = r.body }
    }
    // independent SQL: passed/no-voucher principal outstanding as on 31-03-2026
    const ind = await h.pool.query(`
      WITH t AS (
        SELECT t.loan_account_no, CASE WHEN t.transaction_type='DISBURSEMENT' THEN COALESCE(t.debit_amount,0) ELSE -COALESCE(t.credit_principal_amount,0) END v,
               (SELECT b.status FROM gl_batches b WHERE b.branch_id=t.branch_id AND b.business_date=t.transaction_date AND b.voucher_id=t.voucher_no ORDER BY (b.status='COMPLETED') DESC, b.batch_id DESC LIMIT 1) st
          FROM loan_transaction_details t JOIN loan_applications la ON la.branch_id=t.branch_id AND la.loan_application_id::text=t.loan_account_no
         WHERE t.branch_id=$1 AND t.transaction_date <= '2026-03-31' AND t.transaction_type IN ('DISBURSEMENT','REPAYMENT'))
      SELECT COUNT(*) n, COALESCE(SUM(bal),0) s FROM (SELECT loan_account_no, SUM(v) bal FROM t WHERE st IS NULL OR st='COMPLETED' GROUP BY 1) x WHERE bal > 0`, [b])
    console.log(b, "independent", JSON.stringify(ind.rows[0]))
    expect(Number(ind.rows[0].n)).toBe(out[b].register.count)
    expect(Math.round(Number(ind.rows[0].s) * 100)).toBe(Math.round(out[b].register.total * 100))
  }
  h.session.branch = "23108001"
  for (const q of ["from=2026-11-01&to=2026-11-30&scheme=99999", "from=2026-11-01&to=2026-11-30&scheme=abc", "from=2026-11-31&to=2026-11-30", "from=2026-11-01&to=2026-10-30", "from=2027-04-01&to=2027-04-30"]) {
    const r = await call(q); console.log("bad", q, r.status, r.body.error)
  }
  // a To Date in March: previous FY end
  const m = await call("from=2026-03-01&to=2026-03-30"); console.log("to 30-03-2026 asOn", m.body.asOn, m.body.register.count, m.body.register.total)
  writeFileSync("C:/Users/mthir/AppData/Local/Temp/claude/s/824052609572/scratchpad/p26live.json", JSON.stringify(out))
  await h.pool.end()
})
