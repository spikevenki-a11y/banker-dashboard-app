// Claude Bot reporting layer: what Claude may ask for (schema), what may run (SELECT only,
// catalog-built, branch-scoped, read-only), personal data (the ERP's KYC permissions, never
// unmasked by Claude, never sent to Claude), the ERP's own loan calculation, totals and audit.
// The database is an in-memory fake; nothing here touches a real database or the network.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

type Row = Record<string, any>
const fake = {
  log: [] as { sql: string; params: any[] }[],
  rows: [] as Row[],
  audit: [] as any[][],
  runs: [] as any[][],
  auditFails: false,
  queryFails: null as string | null,
}
async function query(sql: string, params: any[] = []) {
  const s = sql.replace(/\s+/g, " ").trim()
  fake.log.push({ sql: s, params })
  if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/.test(s)) return { rows: [], rowCount: 0 }
  if (s.startsWith("INSERT INTO user_audit_logs")) {
    if (fake.auditFails) throw new Error("audit table locked")
    fake.audit.push(params)
    return { rows: [], rowCount: 1 }
  }
  if (s.startsWith("INSERT INTO claude_bot_report_runs")) {
    fake.runs.push(params)
    return { rows: [], rowCount: 1 }
  }
  if (fake.queryFails) throw new Error(fake.queryFails)
  return { rows: fake.rows.map((r) => ({ ...r })), rowCount: fake.rows.length }
}
vi.mock("@/lib/connection/db", () => ({ default: { query, connect: async () => ({ query, release() {} }) } }))

// the Loan Collection screen's calculation (lib/loan-dues-context) — the executor must use it, not its own
const loadLoanOutstanding = vi.fn()
vi.mock("@/lib/loan-dues-context", () => ({ loadLoanOutstanding: (...a: unknown[]) => loadLoanOutstanding(...a) }))

const svc = await import("./report-service")
const { runTool, reportForModel, REPORT_TOOLS } = await import("./tools")
const { parseSpec, runReportInput } = await import("./spec-schema")
const { catalogForPrompt, describeDataset, MODULES, DATASET_KEYS } = await import("./metadata")
const { getDataset } = await import("@/lib/report-bot/catalog")

const AADHAAR_FULL_SQL = getDataset("loans").fields.find((f) => f.key === "aadhaar")!.sensitive!.full

const user = (access: { canViewKyc: boolean; canUnmask: boolean }) => ({
  userId: "u1",
  role: "banker",
  branchId: "7",
  branchName: "Bhavani",
  asOf: "2026-12-17",
  access,
  ip: "10.0.0.1",
})
const NO_KYC = user({ canViewKyc: false, canUnmask: false })
const VIEW = user({ canViewKyc: true, canUnmask: false })
const UNMASK = user({ canViewKyc: true, canUnmask: true })

const loanSpec = (over: Row = {}) => ({ dataset: "loans", groupBy: [], columns: ["loan_no", "membership_no", "member_name", "outstanding"], filters: [], ...over })
const opts = { allowFull: false, source: "run_report", conversationId: null, title: "Loans", plan: { understanding: "All loans" } }
const reportQuery = () => fake.log.find((l) => l.sql.startsWith("SELECT") || l.sql.startsWith("WITH"))

beforeEach(() => {
  fake.log = []
  fake.rows = []
  fake.audit = []
  fake.runs = []
  fake.auditFails = false
  fake.queryFails = null
  loadLoanOutstanding.mockReset()
  loadLoanOutstanding.mockResolvedValue(new Map())
})

describe("what Claude may ask for", () => {
  it("accepts a catalog spec and rejects anything that is not one", () => {
    expect(parseSpec(loanSpec()).ok).toBe(true)
    expect(parseSpec({ ...loanSpec(), sql: "DELETE FROM loans" }).ok).toBe(false) // no extra keys
    expect(parseSpec({ ...loanSpec(), columns: ["loan_no; DROP TABLE x"] }).ok).toBe(false)
    expect(parseSpec({ ...loanSpec(), from: "17-12-2026" }).ok).toBe(false)
    expect(parseSpec({ ...loanSpec(), filters: [{ field: "outstanding", op: "BETWEEN", value: 1 }] }).ok).toBe(false)
    expect(parseSpec({ ...loanSpec(), filters: [{ field: "x", op: "OR 1=1", value: 1 }] }).ok).toBe(false)
    expect(runReportInput.safeParse({ title: "t", plan: { understanding: "u" }, spec: loanSpec() }).success).toBe(true)
  })

  it("no tool takes SQL or writes data", () => {
    expect(REPORT_TOOLS.map((t) => t.name).sort()).toEqual(
      ["describe_dataset", "export_report", "find_report_screens", "lookup_values", "member_profile", "run_report"].sort(),
    )
    expect(JSON.stringify(REPORT_TOOLS)).not.toMatch(/"sql"|query_sql|execute_sql/i)
    for (const t of REPORT_TOOLS) expect((t as { eager_input_streaming?: boolean }).eager_input_streaming).toBe(true)
  })

  it("the SELECT guard refuses anything but one SELECT", () => {
    expect(() => svc.assertSelectOnly("SELECT 1")).not.toThrow()
    expect(() => svc.assertSelectOnly("SELECT 'a;b' AS x")).not.toThrow()
    expect(() => svc.assertSelectOnly("DELETE FROM loans")).toThrow()
    expect(() => svc.assertSelectOnly("SELECT 1; DROP TABLE loans")).toThrow()
    expect(() => svc.assertSelectOnly("WITH d AS (DELETE FROM loans RETURNING *) SELECT * FROM d")).toThrow()
    expect(() => svc.assertSelectOnly("SELECT * FROM loans FOR UPDATE")).toThrow()
  })
})

describe("running a report", () => {
  it("runs one parameterized SELECT, branch-scoped, in a read-only transaction with a timeout", async () => {
    fake.rows = [{ loan_no: "L1", membership_no: "M1", member_name: "Ravi", outstanding: "1000.50" }]
    const r = await svc.executeReport(VIEW, loanSpec({ filters: [{ field: "member_name", op: "ILIKE", value: "%ravi'; DROP TABLE x;--%" }] }) as any, opts)
    expect(r.ok).toBe(true)
    const sqls = fake.log.map((l) => l.sql)
    expect(sqls[0]).toBe("BEGIN READ ONLY")
    expect(sqls[1]).toBe("SET LOCAL statement_timeout = '15s'")
    const q = reportQuery()!
    expect(q.sql).not.toContain("DROP TABLE") // the value travels as a parameter
    expect(q.params).toContain("%ravi'; DROP TABLE x;--%")
    expect(q.params[0]).toEqual([7]) // the session branch
    expect(sqls).toContain("COMMIT")
  })

  it("refuses another branch without querying", async () => {
    const r = await svc.executeReport(VIEW, loanSpec({ filters: [{ field: "branch", op: "=", value: "Gobichettipalayam" }] }) as any, opts)
    expect(r).toMatchObject({ ok: false, kind: "denied" })
    expect(!r.ok && r.error).toMatch(/Bhavani only.*Gobichettipalayam.*head-office/)
    expect(reportQuery()).toBeUndefined()
    expect(fake.runs[0][5]).toBe("DENIED: branch")
    // the own branch is fine
    expect((await svc.executeReport(VIEW, loanSpec({ filters: [{ field: "branch", op: "=", value: "bhavani" }] }) as any, opts)).ok).toBe(true)
  })

  it("rejects unknown datasets and fields with a message Claude can act on", async () => {
    const a = await svc.executeReport(VIEW, { ...loanSpec(), dataset: "salaries" } as any, opts)
    expect(a).toMatchObject({ ok: false, kind: "invalid" })
    const b = await svc.executeReport(VIEW, loanSpec({ columns: ["password_hash"] }) as any, opts)
    expect(b).toMatchObject({ ok: false, kind: "invalid" })
    expect(reportQuery()).toBeUndefined()
  })

  it("explains a timeout instead of hanging", async () => {
    fake.queryFails = "canceling statement due to statement timeout"
    const r = await svc.executeReport(VIEW, loanSpec() as any, opts)
    expect(r).toMatchObject({ ok: false, kind: "failed" })
    expect(!r.ok && r.error).toMatch(/15 seconds/)
    expect(fake.log.map((l) => l.sql)).toContain("ROLLBACK")
  })

  it("fills interest / penal / total outstanding from the Loan Collection calculation, blank when it can't", async () => {
    fake.rows = [
      { __key: "101", loan_no: "L1", membership_no: "M1", member_name: "A", outstanding: 1000, total_outstanding: null },
      { __key: "102", loan_no: "L2", membership_no: "M2", member_name: "B", outstanding: 500, total_outstanding: null },
      { __key: "103", loan_no: "L3", membership_no: "M3", member_name: "C", outstanding: 0, total_outstanding: null },
    ]
    loadLoanOutstanding.mockResolvedValue(new Map([["101", { principal: 900, interest: 50, penal: 5, total: 955 }]]))
    const r = await svc.executeReport(VIEW, loanSpec({ columns: ["loan_no", "membership_no", "member_name", "outstanding", "total_outstanding"] }) as any, opts)
    if (!r.ok) throw new Error(r.error)
    expect(loadLoanOutstanding).toHaveBeenCalledWith(expect.anything(), ["101", "102", "103"], "7", "2026-12-17")
    const byLoan = Object.fromEntries(r.report.rows.map((x) => [x.loan_no, x]))
    expect(byLoan.L1).toMatchObject({ outstanding: 900, total_outstanding: 955 })
    expect(byLoan.L2.total_outstanding).toBeNull() // never guessed
    expect(byLoan.L3.total_outstanding).toBe(0)
    expect(r.report.rows.some((x) => "__key" in x)).toBe(false)
    expect(r.report.headers.find((h) => h.key === "outstanding")?.label).toBe("Principal Outstanding")
    expect(r.report.notes.join(" ")).toMatch(/Loan Collection screen/)
    expect(r.report.notes.join(" ")).toMatch(/1 loan has no interest settings/)
    expect(r.report.totals.total_outstanding).toBe(955)
  })

  it("'as on' reports default to the business date, not the calendar date", async () => {
    const r = await svc.executeReport({ ...VIEW, asOf: "2026-11-30" }, { dataset: "gl_balances", groupBy: ["account_code"], columns: ["closing"], filters: [] } as any, opts)
    if (!r.ok) throw new Error(r.error)
    expect(reportQuery()!.params).toContain("2026-11-30")
    expect(r.report.spec.to).toBe("2026-11-30")
  })

  it("totals a member's own value once per member in a listing", async () => {
    fake.rows = [
      { loan_no: "L1", membership_no: "M1", member_name: "A", outstanding: 100, share_balance: 1000 },
      { loan_no: "L2", membership_no: "M1", member_name: "A", outstanding: 200, share_balance: 1000 },
      { loan_no: "L3", membership_no: "M2", member_name: "B", outstanding: 300, share_balance: 500 },
    ]
    const r = await svc.executeReport(VIEW, loanSpec({ columns: ["loan_no", "membership_no", "member_name", "outstanding", "share_balance"] }) as any, opts)
    if (!r.ok) throw new Error(r.error)
    expect(r.report.totals).toMatchObject({ outstanding: 600, share_balance: 1500 })
    expect(r.report.rowCount).toBe(3)
  })
})

describe("personal data follows the ERP's KYC permissions", () => {
  const withAadhaar = (over: Row = {}) => loanSpec({ columns: ["loan_no", "membership_no", "member_name", "aadhaar"], ...over })

  it("no KYC access: Aadhaar is withheld from the query, the rest runs", async () => {
    fake.rows = [{ loan_no: "L1", membership_no: "M1", member_name: "A" }]
    const r = await svc.executeReport(NO_KYC, withAadhaar() as any, opts)
    if (!r.ok) throw new Error(r.error)
    expect(reportQuery()!.sql).not.toContain("aadhaar_no")
    expect(r.report.kyc).toMatchObject({ level: "none", withheld: ["Aadhaar No"] })
    expect(r.report.notes.join(" ")).toMatch(/withheld/)
    expect(fake.audit).toHaveLength(0)
  })

  it("no KYC access: a search by Aadhaar is refused, not run without the search", async () => {
    const r = await svc.executeReport(NO_KYC, loanSpec({ filters: [{ field: "aadhaar", op: "=", value: "1234 5678 9012" }] }) as any, opts)
    expect(r).toMatchObject({ ok: false, kind: "denied" })
    expect(reportQuery()).toBeUndefined()
    expect(JSON.stringify(fake.runs)).not.toContain("1234 5678 9012") // the run log is redacted
  })

  it("view access: masked values, audited as a view", async () => {
    fake.rows = [{ loan_no: "L1", membership_no: "M1", member_name: "A", aadhaar: "XXXX-XXXX-9012" }]
    const r = await svc.executeReport(VIEW, withAadhaar() as any, opts)
    if (!r.ok) throw new Error(r.error)
    expect(reportQuery()!.sql).not.toContain(AADHAAR_FULL_SQL)
    expect(r.report.kyc.level).toBe("masked")
    expect(fake.audit[0][1]).toMatch(/^CLAUDE_BOT_KYC_VIEW \| fields=aadhaar \| rows=1/)
    expect(r.report.canReveal).toBe(false)
  })

  it("Claude asking to reveal never unmasks: masked values, and the app asks the user for a purpose", async () => {
    fake.rows = [{ loan_no: "L1", membership_no: "M1", member_name: "A", aadhaar: "XXXX-XXXX-9012" }]
    const r = await svc.executeReport(UNMASK, withAadhaar({ reveal: true }) as any, opts)
    if (!r.ok) throw new Error(r.error)
    expect(reportQuery()!.sql).not.toContain(AADHAAR_FULL_SQL)
    expect(r.report.kyc.level).toBe("masked")
    expect(r.needPurpose).toBe(true)
    expect(r.report.canReveal).toBe(true)
    // a user without unmask permission is told, not asked
    const v = await svc.executeReport(VIEW, withAadhaar({ reveal: true }) as any, opts)
    expect(v.ok && v.needPurpose).toBe(false)
    expect(v.ok && v.report.notes.join(" ")).toMatch(/needs unmask permission/)
  })

  it("full values only with unmask permission and the user's purpose, recorded in the audit log", async () => {
    fake.rows = [{ loan_no: "L1", membership_no: "M1", member_name: "A", aadhaar: "1234-5678-9012" }]
    const full = { ...opts, allowFull: true, source: "reveal" }
    const noPurpose = await svc.executeReport(UNMASK, withAadhaar({ reveal: true }) as any, { ...full, purpose: "ok" })
    expect(noPurpose).toMatchObject({ ok: false, kind: "denied" })
    const r = await svc.executeReport(UNMASK, withAadhaar({ reveal: true }) as any, { ...full, purpose: "KYC re-verification for renewal" })
    if (!r.ok) throw new Error(r.error)
    expect(reportQuery()!.sql).toContain(AADHAAR_FULL_SQL)
    expect(r.report.kyc).toMatchObject({ level: "full", revealed: true })
    expect(fake.audit[0][1]).toMatch(/^CLAUDE_BOT_KYC_UNMASK \| fields=aadhaar \| rows=1 \| purpose=KYC re-verification for renewal/)
    expect(fake.audit[0][2]).toBe("10.0.0.1")
    // without unmask permission the purpose changes nothing
    fake.log = []
    const v = await svc.executeReport(VIEW, withAadhaar({ reveal: true }) as any, { ...full, purpose: "KYC re-verification for renewal" })
    expect(v.ok && v.report.kyc.level).toBe("masked")
    expect(reportQuery()!.sql).not.toContain(AADHAAR_FULL_SQL)
  })

  it("fails closed: no unmasked rows when the audit log can't be written", async () => {
    fake.rows = [{ loan_no: "L1", membership_no: "M1", member_name: "A", aadhaar: "1234-5678-9012" }]
    fake.auditFails = true
    const r = await svc.executeReport(UNMASK, withAadhaar({ reveal: true }) as any, { ...opts, allowFull: true, purpose: "KYC re-verification for renewal" })
    expect(r).toMatchObject({ ok: false, kind: "failed" })
  })

  it("Claude never receives personal-data values, only the user's screen does", async () => {
    fake.rows = [{ loan_no: "L1", membership_no: "M1", member_name: "A", aadhaar: "XXXX-XXXX-9012" }]
    const out = await runTool("run_report", { title: "Loans", plan: { understanding: "u" }, spec: withAadhaar() }, { user: VIEW, conversationId: "c1" })
    expect(out.isError).toBe(false)
    expect(out.content).not.toContain("9012")
    expect(out.content).not.toMatch(/"aadhaar/)
    expect(JSON.stringify(out.events)).toContain("XXXX-XXXX-9012")
  })
})

describe("what Claude is told", () => {
  it("the catalog outline names every dataset and module, with no SQL", () => {
    const outline = catalogForPrompt()
    for (const k of DATASET_KEYS) expect(outline).toContain(`- ${k} — `)
    expect(new Set(MODULES.flatMap((m) => m.datasets))).toEqual(new Set(DATASET_KEYS))
    expect(outline).not.toMatch(/\bJOIN\b|\bSELECT\b|loan_applications|regexp_replace/)
    expect(outline.length).toBeLessThan(20000)
    expect(JSON.stringify(describeDataset("loans"))).not.toMatch(/regexp_replace|\bJOIN\b/)
  })

  it("a report result: backend totals, at most 60 rows, notes", () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ loan_no: `L${i}`, outstanding: 10 }))
    const m = reportForModel(
      {
        id: "r", title: "T", plan: null, spec: loanSpec() as any, understood: "Loans", asOf: "2026-12-17", ranAt: "",
        headers: [{ key: "loan_no", label: "Loan No", type: "text" }, { key: "outstanding", label: "Outstanding", type: "number", unit: "money" }],
        rows, totals: { outstanding: 1000 }, rowCount: 100, notes: ["n"], kyc: { level: "masked", withheld: [], revealed: false }, canReveal: false,
      },
      false,
    )
    expect(m.rows).toHaveLength(60)
    expect(m.totals).toEqual({ Outstanding: 1000 })
    expect(m.rowsSent).toBe(60)
  })

  it("bad tool input goes back to Claude as an error to correct", async () => {
    const out = await runTool("run_report", { title: "x", spec: { dataset: "loans" } }, { user: VIEW, conversationId: "c1" })
    expect(out.isError).toBe(true)
    expect(out.content).toMatch(/plan/)
    expect((await runTool("drop_table", {}, { user: VIEW, conversationId: "c1" })).isError).toBe(true)
  })

  it("standard report screens link back to Claude Bot", () => {
    const links = svc.findReportScreens("day book")
    expect(links[0].name).toBe("Day Book")
    expect(links[0].href).toBe("/reports/accounting?type=day-book&from=claude-bot")
    expect(svc.findReportScreens("maturity")[0].href).toMatch(/from=claude-bot$/)
  })

  it("lookup_values lists categories, never personal data", async () => {
    fake.rows = [{ scheme: "JEWEL LOAN", count: 12 }]
    const ok = await svc.lookupValues(VIEW, "loans", "scheme", "jewel")
    expect(ok).toEqual({ ok: true, values: [{ value: "JEWEL LOAN", count: 12 }] })
    expect(reportQuery()!.params).toContain("%jewel%")
    expect((await svc.lookupValues(VIEW, "loans", "aadhaar")).ok).toBe(false)
    expect((await svc.lookupValues(VIEW, "loans", "outstanding")).ok).toBe(false)
  })
})

// The kinds of questions staff ask, as Claude would plan them. Each must pass the schema and
// build a valid query against the real catalog (the actual figures need the live database).
describe("typical report requests build on the catalog", () => {
  const S = (dataset: string, over: Row = {}) => ({ dataset, groupBy: [], columns: [], filters: [], ...over })
  const scenarios: [string, Row][] = [
    ["1. Branch-wise gold loan principal outstanding", S("loans", { groupBy: ["branch"], columns: ["count", "outstanding"], filters: [{ field: "gold_loan", op: "=", value: "YES" }, { field: "status", op: "=", value: "ACTIVE" }] })],
    ["2. Gold loans with interest, penal and total outstanding (Loan Collection)", S("loans", { columns: ["loan_no", "membership_no", "member_name", "outstanding", "interest_outstanding", "penal_outstanding", "total_outstanding"], filters: [{ field: "gold_loan", op: "=", value: "YES" }] })],
    ["3. Follow-up: add Aadhaar and PAN", S("loans", { columns: ["loan_no", "member_name", "outstanding", "aadhaar", "pan"], filters: [{ field: "gold_loan", op: "=", value: "YES" }] })],
    ["4. Follow-up: only loans above ₹2 lakh", S("loans", { columns: ["loan_no", "member_name", "outstanding"], filters: [{ field: "outstanding", op: ">", value: 200000 }] })],
    ["5. NPA loans with overdue days, worst first", S("loans", { columns: ["loan_no", "member_name", "village", "outstanding", "overdue_days"], filters: [{ field: "npa_status", op: "=", value: "NPA" }], sort: { field: "overdue_days", dir: "DESC" } })],
    ["6. Village-wise members without PAN", S("kyc", { groupBy: ["village"], columns: ["count"], filters: [{ field: "has_pan", op: "=", value: "NO" }] })],
    ["7. Savings deposits and withdrawals month-wise for the FY", S("savings_txns", { groupBy: ["month"], columns: ["credit", "debit"], from: "2026-04-01", to: "2027-03-31" })],
    ["8. FDs maturing next month", S("deposits", { columns: ["account_no", "member_name", "maturity_date", "maturity_amount"], dateField: "maturity_date", from: "2027-01-01", to: "2027-01-31", filters: [{ field: "deposit_type", op: "ILIKE", value: "T%" }] })],
    ["9. Share capital by member class", S("share_txns", { groupBy: ["member_class"], columns: ["net"] })],
    ["10. Lockers expiring this quarter with rent", S("lockers", { columns: ["locker_no", "member_name", "expiry_date", "annual_rent"], from: "2026-10-01", to: "2026-12-31" })],
    ["11. Income and expenditure account-wise", S("ledger", { groupBy: ["account_type", "account_name"], columns: ["debit", "credit"], filters: [{ field: "account_type", op: "ILIKE", value: "%E%" }], from: "2026-04-01", to: "2026-12-17" })],
    ["12. Trial balance as on a date", S("gl_balances", { groupBy: ["account_code", "account_name"], columns: ["closing_debit", "closing_credit"], to: "2026-12-17" })],
    ["13. Cash book (cash vouchers) for a day", S("ledger", { columns: ["date", "voucher_no", "account_name", "narration", "debit", "credit"], filters: [{ field: "voucher_type", op: "=", value: "CASH" }], from: "2026-12-17", to: "2026-12-17" })],
    ["14. Borrowings balance", S("ledgers", { groupBy: ["account_name"], columns: ["balance"], filters: [{ field: "module", op: "=", value: "BORROWING" }] })],
    ["15. Villages with loan outstanding above ₹10 lakh (group filter), top 10", S("loans", { groupBy: ["village"], columns: ["outstanding"], filters: [{ field: "outstanding", op: ">", value: 1000000, scope: "group" }], sort: { field: "outstanding", dir: "DESC" }, limit: 10 })],
    ["16. Instalments overdue this month", S("loan_demand", { columns: ["loan_no", "member_name", "due_date", "total_due"], filters: [{ field: "payment_status", op: "=", value: "OVERDUE" }], from: "2026-12-01", to: "2026-12-31" })],
  ]
  it.each(scenarios)("%s", async (_name, spec) => {
    const parsed = parseSpec(spec)
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true)
    fake.rows = []
    const r = await svc.executeReport(VIEW, spec as any, opts)
    expect(r.ok, r.ok ? "" : r.error).toBe(true)
    const q = reportQuery()!
    expect(() => svc.assertSelectOnly(q.sql)).not.toThrow()
    expect(q.params[0]).toEqual([7])
  })
})
