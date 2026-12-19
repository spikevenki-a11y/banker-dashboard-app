// Loan collections are applied to the repayment schedule and the loan application only when
// their voucher is verified, exactly once; a rejected collection changes nothing.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  postLoanCollectionsForBatch,
  rejectLoanCollectionsForBatch,
  settleStrandedLoanCollections,
} from "./loan-collection-posting"
import { buildRepaymentSchedule } from "./loan-repayment-schedule"
import { computeLoanDues, type DuesScheduleRow } from "./loan-collection-dues"

type Row = Record<string, any>

type Opts = {
  migrated?: boolean
  split?: { p: number; i: number; pen: number }
  date?: string
  installments?: number[] | null
  /** the collection's voucher status in gl_batches */
  voucherStatus?: string
  /** loan_applications.loan_outstanding before the collection (default 10,000) */
  outstanding?: number | null
  /** the collection was saved without a ledger balance */
  noLedgerBalance?: boolean
}

// ₹10,000 @ 12%, monthly Fixed Principal from 15 Jan (due 15 Feb, 15 Mar, 15 Apr);
// collection on 20 Mar unless given
function fakeDb(opts: Opts = {}) {
  const schedule: Row[] = buildRepaymentSchedule({
    principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY",
    startDate: "2026-01-15", wholeRupees: true,
  }).map((r) => ({
    installment_no: r.installment_no, due_date: r.due_date, principal_amount: r.principal, interest_amount: r.interest,
    installment_type: r.installment_type, payment_status: "PENDING",
    principal_paid: 0, interest_paid: 0, interest_charged: 0, interest_calculated_upto: null,
    penal_interest_charged: 0, penal_interest_paid: 0, penal_calculated_upto: null, last_payment_date: null,
  }))
  const loan: Row = {
    loan_application_id: 7, application_status: "ACTIVE",
    loan_outstanding: opts.outstanding === undefined ? 10000 : opts.outstanding,
  }
  // interest on the recorded outstanding: 10,000 × 12% × 31/365 = 101.92 → ₹102
  const split = opts.split ?? { p: 3333, i: 102, pen: 0 }
  const txns: Row[] = [{
    id: "d1", loan_account_no: "LN1", voucher_no: 3, branch_id: 1, gl_batch_id: 50, transaction_date: "2026-01-15",
    transaction_type: "DISBURSEMENT", debit_amount: 10000, credit_principal_amount: 0, credit_interest_amount: 0,
    credit_penal_interest_amount: 0, balance_after_transaction: 10000, posting_status: "POSTED",
    created_at: "2026-01-15T10:00:00",
  }, {
    id: "t1", transaction_type: "REPAYMENT", loan_account_no: "LN1", voucher_no: 12, branch_id: 1, gl_batch_id: 99, transaction_date: opts.date ?? "2026-03-20",
    credit_principal_amount: split.p, credit_interest_amount: split.i, credit_penal_interest_amount: split.pen,
    balance_after_transaction: opts.noLedgerBalance ? null : 10000 - split.p,
    collection_installments: opts.installments === undefined ? [1] : opts.installments,
    posting_status: "PENDING", created_at: "2026-03-20T10:00:00",
  }]
  const batch = { batch_id: 99, status: opts.voucherStatus ?? "PENDING" }
  const writes: string[] = []

  const db = {
    async query(text: string, params: any[] = []) {
      const sql = text.replace(/\s+/g, " ")
      if (sql.includes("information_schema.columns")) return { rows: opts.migrated === false ? [] : [{ "?column?": 1 }] }
      if (sql.startsWith("SELECT t.balance_after_transaction AS balance FROM loan_transaction_details t")) {
        expect(sql).toContain("posting_status") // only applied (verified), non-rejected transactions
        const inLedger = txns
          .filter((t) => t.loan_account_no === params[0] && t.posting_status === "POSTED")
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
        return { rows: inLedger.slice(0, 1).map((t) => ({ balance: t.balance_after_transaction })) }
      }
      if (sql.includes("JOIN gl_batches gb ON gb.batch_id = t.gl_batch_id")) {
        const pending = txns.filter((t) => t.loan_account_no === params[0] && t.posting_status === "PENDING")
        return { rows: batch.status.toUpperCase() === "PENDING" || pending.length === 0
          ? []
          : [{ gl_batch_id: batch.batch_id, voucher_status: batch.status.toUpperCase(), first_at: pending[0].created_at }] }
      }
      if (sql.includes("FROM loan_transaction_details WHERE gl_batch_id")) {
        return { rows: txns.filter((t) => t.gl_batch_id === params[0] && t.posting_status === "PENDING") }
      }
      if (sql.includes("FROM loan_transaction_details ref")) {
        return { rows: [{
          loan_application_id: 7, application_status: loan.application_status, loan_outstanding: loan.loan_outstanding,
          interest_rate: 12, repayment_method: "FIXED_PRINCIPAL", repayment_frequency: "MONTHLY",
          penal_interest_rate: 2, penalty_grace_days: 0, interest_calculation_method: "REDUCING_BALANCE",
          interest_rounding: "NEAREST", loan_gl_account: "1", interest_income_gl_account: "2",
          penal_interest_gl_account: "3", disbursement_date: "2026-01-15",
        }] }
      }
      if (sql.startsWith("SELECT application_status, loan_outstanding FROM loan_applications")) return { rows: [{ ...loan }] }
      if (sql.startsWith("SELECT * FROM loan_repayment_schedule_details")) return { rows: schedule.map((r) => ({ ...r })) }
      if (sql.startsWith("UPDATE loan_repayment_schedule_details")) {
        writes.push("schedule")
        const [nos, pp, ip, ic, iu, pc, ppd, pu, settled, paidNow] = params.slice(2)
        nos.forEach((no: number, k: number) => {
          const r = schedule.find((x) => x.installment_no === no)!
          Object.assign(r, {
            principal_paid: pp[k], interest_paid: ip[k], interest_charged: ic[k], interest_calculated_upto: iu[k],
            penal_interest_charged: pc[k], penal_interest_paid: ppd[k], penal_calculated_upto: pu[k] ?? r.penal_calculated_upto,
            payment_status: settled[k] ? "PAID" : r.payment_status, last_payment_date: paidNow[k] ? params[1] : r.last_payment_date,
          })
        })
        return { rows: [] }
      }
      if (sql.startsWith("UPDATE loan_applications SET loan_outstanding")) {
        writes.push("loan")
        loan.loan_outstanding = Number(params[0])
        return { rows: [] }
      }
      if (sql.startsWith("SELECT COUNT(*) AS pending")) {
        return { rows: [{ pending: String(schedule.filter((r) => ["PENDING", "OVERDUE"].includes(r.payment_status)).length) }] }
      }
      if (sql.startsWith("UPDATE loan_applications SET application_status")) {
        writes.push("loan")
        loan.application_status = "CLOSED"
        return { rows: [] }
      }
      if (sql.startsWith("UPDATE loan_transaction_details SET posting_status = 'POSTED'")) {
        const t = txns.find((x) => x.id === params[0] && x.posting_status === "PENDING")
        if (t) t.posting_status = "POSTED"
        return { rows: t ? [{ id: t.id }] : [] }
      }
      if (sql.startsWith("UPDATE loan_transaction_details SET posting_status = 'REJECTED'")) {
        const hit = txns.filter((t) => t.gl_batch_id === params[0] && t.posting_status === "PENDING")
        hit.forEach((t) => (t.posting_status = "REJECTED"))
        return { rows: hit.map((t) => ({ id: t.id })) }
      }
      throw new Error(`unexpected query: ${sql}`)
    },
  }
  return { db, schedule, loan, txns, writes, batch }
}

describe("loan collection posting on voucher verification", () => {
  it("verify: applies the collection to the schedule and the loan outstanding, once", async () => {
    const f = fakeDb()
    const posted = await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(posted).toEqual([{
      loan_account_no: "LN1", voucher_no: 12, installments_paid: [1], loan_closed: false,
      loan_outstanding: 6667, outstanding_corrected: false,
    }])
    expect(f.schedule[0]).toMatchObject({ payment_status: "PAID", principal_paid: 3333, interest_paid: 102, last_payment_date: "2026-03-20" })
    expect(f.schedule[1].payment_status).toBe("PENDING")
    expect(f.loan.loan_outstanding).toBe(6667)
    expect(f.txns[1].posting_status).toBe("POSTED")

    // verified again (e.g. a retried request): nothing pending, nothing applied twice
    f.writes.length = 0
    expect(await postLoanCollectionsForBatch(f.db, 99, 1)).toEqual([])
    expect(f.writes).toEqual([])
    expect(f.loan.loan_outstanding).toBe(6667)
  })

  it("reject: marks the collection rejected and never touches the schedule or the loan", async () => {
    const f = fakeDb()
    expect(await rejectLoanCollectionsForBatch(f.db, 99, 1)).toBe(1)
    expect(f.txns[1].posting_status).toBe("REJECTED")
    expect(f.writes).toEqual([])
    expect(f.schedule.every((r) => r.payment_status === "PENDING" && r.principal_paid === 0)).toBe(true)
    expect(f.loan.loan_outstanding).toBe(10000)
    // a rejected collection can't be verified afterwards
    expect(await postLoanCollectionsForBatch(f.db, 99, 1)).toEqual([])
    expect(f.writes).toEqual([])
  })

  it("verify fails (→ the whole verification rolls back) when the collection no longer fits the dues", async () => {
    const f = fakeDb({ split: { p: 3333, i: 500, pen: 0 } })
    await expect(postLoanCollectionsForBatch(f.db, 99, 1)).rejects.toThrow(/Loan collection LN1 \(voucher 12\): Interest .* exceeds/)
    expect(f.txns[1].posting_status).toBe("PENDING")
  })

  it("does nothing before scripts/106 is run", async () => {
    const f = fakeDb({ migrated: false })
    expect(await postLoanCollectionsForBatch(f.db, 99, 1)).toEqual([])
    expect(await rejectLoanCollectionsForBatch(f.db, 99, 1)).toBe(0)
    expect(f.writes).toEqual([])
  })

  it("verify: multiple overdue instalments, penal and a part payment are allocated oldest first", async () => {
    // 20 Apr: instalments 1, 2 and 3 have all fallen due. Collect all penal and interest,
    // instalment 1's principal in full and ₹1,000 of instalment 2's.
    const base = fakeDb()
    const dues = computeLoanDues(base.schedule as DuesScheduleRow[], {
      asOf: "2026-04-20", disbursementDate: "2026-01-15", annualRate: 12, penalRate: 2, penaltyGraceDays: 0,
      periodMonths: 1, interestMethod: "REDUCING_BALANCE", rounding: "NEAREST", outstandingPrincipal: 10000,
    })
    const [d1, d2, d3] = dues.installments
    expect([d1.stage, d2.stage, d3.stage]).toEqual(["DUE", "DUE", "DUE"])
    expect(dues.totals.penal_due).toBeGreaterThan(0)
    const principal = d1.principal_unpaid + 1000
    const f = fakeDb({
      date: "2026-04-20", installments: null,
      split: { p: principal, i: dues.totals.interest_due, pen: dues.totals.penal_due },
    })

    const posted = await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(posted[0].installments_paid).toEqual([1])

    const [s1, s2, s3] = f.schedule
    expect(s1).toMatchObject({
      payment_status: "PAID", principal_paid: d1.principal_unpaid, interest_paid: d1.interest_due,
      interest_charged: d1.interest_charged, interest_calculated_upto: d1.due_date,
      penal_interest_charged: d1.penal_charged, penal_interest_paid: d1.penal_due,
      penal_calculated_upto: "2026-04-20", last_payment_date: "2026-04-20",
    })
    // part-paid: principal partly paid, its interest and penal paid, still open
    expect(s2).toMatchObject({
      payment_status: "PENDING", principal_paid: 1000, interest_paid: d2.interest_due,
      penal_interest_charged: d2.penal_charged, penal_interest_paid: d2.penal_due, last_payment_date: "2026-04-20",
    })
    expect(s3).toMatchObject({ payment_status: "PENDING", principal_paid: 0, interest_paid: d3.interest_due })
    expect(f.loan.loan_outstanding).toBe(Math.round((10000 - principal) * 100) / 100)
    expect(f.loan.application_status).toBe("ACTIVE")
  })

  it("verify: a full payoff settles every instalment and closes the loan", async () => {
    const base = fakeDb()
    const dues = computeLoanDues(base.schedule as DuesScheduleRow[], {
      asOf: "2026-04-20", disbursementDate: "2026-01-15", annualRate: 12, penalRate: 2, penaltyGraceDays: 0,
      periodMonths: 1, interestMethod: "REDUCING_BALANCE", rounding: "NEAREST", outstandingPrincipal: 10000,
    })
    const f = fakeDb({
      date: "2026-04-20", installments: null,
      split: { p: dues.totals.principal_outstanding, i: dues.totals.interest_due, pen: dues.totals.penal_due },
    })
    const [posted] = await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(posted).toMatchObject({ installments_paid: [1, 2, 3], loan_closed: true })
    expect(f.schedule.every((r) => r.payment_status === "PAID")).toBe(true)
    expect(f.loan).toMatchObject({ loan_outstanding: 0, application_status: "CLOSED" })
  })

  it("a collection left pending by a voucher already verified is applied once when the loan is next opened", async () => {
    const f = fakeDb({ voucherStatus: "COMPLETED" })
    const out = await settleStrandedLoanCollections(f.db, "LN1", 1)
    expect(out.posted).toHaveLength(1)
    expect(out.rejected).toBe(0)
    expect(f.schedule[0]).toMatchObject({ payment_status: "PAID", principal_paid: 3333, interest_paid: 102 })
    expect(f.loan.loan_outstanding).toBe(6667)
    expect(f.txns[1].posting_status).toBe("POSTED")

    f.writes.length = 0
    expect(await settleStrandedLoanCollections(f.db, "LN1", 1)).toEqual({ posted: [], rejected: 0 })
    expect(f.writes).toEqual([])
  })

  it("a collection left pending by a voucher already rejected is marked rejected and changes nothing", async () => {
    const f = fakeDb({ voucherStatus: "REJECTED" })
    expect(await settleStrandedLoanCollections(f.db, "LN1", 1)).toEqual({ posted: [], rejected: 1 })
    expect(f.txns[1].posting_status).toBe("REJECTED")
    expect(f.writes).toEqual([])
    expect(f.loan.loan_outstanding).toBe(10000)
  })

  it("a collection whose voucher is still pending is left for verification", async () => {
    const f = fakeDb({ voucherStatus: "PENDING" })
    expect(await settleStrandedLoanCollections(f.db, "LN1", 1)).toEqual({ posted: [], rejected: 0 })
    expect(f.txns[1].posting_status).toBe("PENDING")
    expect(f.writes).toEqual([])
  })

  it("single and bulk verify both apply and reject loan collections", () => {
    for (const route of ["app/api/fas/verify-voucher/route.ts", "app/api/fas/verify-voucher/bulk/route.ts"]) {
      const src = readFileSync(join(process.cwd(), route), "utf8")
      expect(src, route).toMatch(/await postLoanCollectionsForBatch\(client, batch\.batch_id,/)
      expect(src, route).toMatch(/await rejectLoanCollectionsForBatch\(client, batch\.batch_id,/)
    }
  })

  it("outstanding: only principal is deducted — an interest-only collection leaves it unchanged", async () => {
    const f = fakeDb({ split: { p: 0, i: 102, pen: 0 } })
    const [posted] = await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(posted).toMatchObject({ loan_outstanding: 10000, outstanding_corrected: false })
    expect(f.loan.loan_outstanding).toBe(10000)
    expect(f.schedule[0]).toMatchObject({ interest_paid: 102, principal_paid: 0, payment_status: "PENDING" })
  })

  it("outstanding: one that had drifted from the ledger is set to the ledger balance, not reduced further", async () => {
    // e.g. ₹1,000 deducted by an earlier collection that was later rejected
    const f = fakeDb({ outstanding: 9000, split: { p: 3333, i: 92, pen: 0 } }) // interest on ₹9,000
    const [posted] = await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(posted).toMatchObject({ loan_outstanding: 6667, outstanding_corrected: true })
    expect(f.loan.loan_outstanding).toBe(6667)
  })

  it("outstanding: not recorded on the loan → from the ledger", async () => {
    const f = fakeDb({ outstanding: null, split: { p: 3333, i: 100, pen: 0 } }) // scheduled interest
    await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(f.loan.loan_outstanding).toBe(6667)
  })

  it("outstanding: no ledger balance on the collection → the recorded outstanding less the principal", async () => {
    const f = fakeDb({ noLedgerBalance: true })
    const [posted] = await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(posted).toMatchObject({ loan_outstanding: 6667, outstanding_corrected: false })
    expect(f.loan.loan_outstanding).toBe(6667)
  })
})
