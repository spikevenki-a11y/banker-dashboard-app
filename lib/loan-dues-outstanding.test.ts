// loadLoanOutstanding: many loans' outstanding as the Loan Collection screen shows it, in a
// fixed number of queries (no N+1), and figure-for-figure the same as the per-loan path
// (loadLoanContext + duesFor + collectionSummary) the screen uses.
import { describe, expect, it } from "vitest"
import { collectionSummary, type DuesScheduleRow } from "./loan-collection-dues"
import { duesFor, loadLoanContext, loadLoanOutstanding, outstandingFromDues, type Queryable } from "./loan-dues-context"
import { buildRepaymentSchedule } from "./loan-repayment-schedule"

const schedule = (loanNo: string, principal: number, start: string, months: number, method = "FIXED_PRINCIPAL"): DuesScheduleRow[] =>
  buildRepaymentSchedule({ principal, annualRate: 12, tenureMonths: months, method: method as any, frequency: "MONTHLY", startDate: start }).map((r) => ({
    loan_account_no: loanNo,
    installment_no: r.installment_no,
    due_date: r.due_date,
    principal_amount: r.principal,
    interest_amount: r.interest,
    installment_type: r.installment_type,
    payment_status: "PENDING",
  }) as DuesScheduleRow)

const ctxRow = (loanNo: string, outstanding: number | null, disbursed: string, extra: Record<string, unknown> = {}) => ({
  loan_application_id: Number(loanNo),
  application_status: "ACTIVE",
  loan_outstanding: outstanding,
  interest_rate: 12,
  repayment_method: "FIXED_PRINCIPAL",
  repayment_frequency: "MONTHLY",
  penal_interest_rate: 2,
  penalty_grace_days: 0,
  interest_calculation_method: "REDUCING",
  interest_rounding: "NEAREST",
  loan_gl_account: "LOAN-GL",
  interest_income_gl_account: "INT-GL",
  penal_interest_gl_account: "PEN-GL",
  disbursement_date: disbursed,
  ...extra,
})

// three loans: one overdue (penal), one running, one whose scheme has no loan GL (no context → not worked out)
const LOANS: Record<string, { ctx: ReturnType<typeof ctxRow>; rows: DuesScheduleRow[] }> = {
  "101": { ctx: ctxRow("101", 10000, "2026-01-15"), rows: schedule("101", 10000, "2026-01-15", 3) },
  "102": { ctx: ctxRow("102", 50000, "2026-03-01"), rows: schedule("102", 50000, "2026-03-01", 12) },
  "103": { ctx: ctxRow("103", 8000, "2026-02-01", { loan_gl_account: null }), rows: schedule("103", 8000, "2026-02-01", 6) },
}

/** Answers the two query shapes by what they ask for, and counts the queries. */
function fakeDb() {
  const calls: string[] = []
  const db: Queryable = {
    async query(text: string, params: any[] = []) {
      calls.push(text)
      if (/FROM loan_transaction_details ref/.test(text)) {
        const wanted: string[] = Array.isArray(params[0]) ? params[0] : [params[0]]
        const rows = wanted.filter((n) => LOANS[n]).map((n) => (Array.isArray(params[0]) ? { ctx_loan_no: n, ...LOANS[n].ctx } : { ...LOANS[n].ctx }))
        return { rows }
      }
      if (/FROM loan_repayment_schedule_details/.test(text)) {
        const wanted: string[] = params[0]
        return { rows: wanted.flatMap((n) => LOANS[n]?.rows ?? []) }
      }
      throw new Error("unexpected query: " + text.slice(0, 60))
    },
  }
  return { db, calls }
}

describe("loadLoanOutstanding", () => {
  const asOf = "2026-04-30"

  it("matches the per-loan Loan Collection figures exactly", async () => {
    const { db } = fakeDb()
    const batch = await loadLoanOutstanding(db, ["101", "102"], "1", asOf)
    for (const n of ["101", "102"]) {
      const ctx = (await loadLoanContext(db, n, "1"))!
      const screen = collectionSummary(duesFor(LOANS[n].rows, ctx, asOf), { principal: 0, interest: 0, penal: 0 })
      const got = batch.get(n)!
      expect(got.principal).toBe(screen.outstanding_principal)
      expect(got.interest).toBe(screen.applicable_interest)
      expect(got.penal).toBe(screen.other_charges)
      expect(got.total).toBe(screen.total_outstanding)
    }
  })

  it("total = principal + interest + penal, and the overdue loan carries penal", async () => {
    const { db } = fakeDb()
    const out = await loadLoanOutstanding(db, ["101", "102"], "1", asOf)
    for (const v of out.values()) expect(Math.round((v.principal + v.interest + v.penal) * 100)).toBe(Math.round(v.total * 100))
    expect(out.get("101")!.penal).toBeGreaterThan(0) // instalments due 15-02 / 15-03 unpaid on 30-04
    expect(out.get("101")!.principal).toBe(10000) // the loan account's outstanding, as on the screen
  })

  it("never outstanding = sanctioned − collections: principal comes from the loan account", async () => {
    const { db } = fakeDb()
    LOANS["102"].ctx.loan_outstanding = 41234.5 // part-paid: account balance differs from sanctioned 50,000
    const out = await loadLoanOutstanding(db, ["102"], "1", asOf)
    expect(out.get("102")!.principal).toBe(41234.5)
    LOANS["102"].ctx.loan_outstanding = 50000
  })

  it("a loan without interest settings is left out, not guessed", async () => {
    const { db } = fakeDb()
    const out = await loadLoanOutstanding(db, ["101", "103"], "1", asOf)
    expect(out.has("103")).toBe(false)
    expect(out.has("101")).toBe(true)
  })

  it("two queries for many loans, not two per loan (no N+1)", async () => {
    const { db, calls } = fakeDb()
    await loadLoanOutstanding(db, ["101", "102", "103", "101"], "1", asOf)
    expect(calls).toHaveLength(2)
  })

  it("no loans, no queries", async () => {
    const { db, calls } = fakeDb()
    expect((await loadLoanOutstanding(db, [], "1", asOf)).size).toBe(0)
    expect(calls).toHaveLength(0)
  })

  it("outstandingFromDues is the screen's summary with nothing collected", () => {
    const ctx = { ...LOANS["101"].ctx, periodMonths: 1 }
    const dues = duesFor(LOANS["101"].rows, ctx as any, asOf)
    const s = collectionSummary(dues, { principal: 0, interest: 0, penal: 0 })
    expect(outstandingFromDues(dues)).toEqual({ principal: s.outstanding_principal, interest: s.applicable_interest, penal: s.other_charges, total: s.total_outstanding })
  })
})
