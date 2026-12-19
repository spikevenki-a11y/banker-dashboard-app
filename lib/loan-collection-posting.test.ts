// Loan collections are applied to the repayment schedule and the loan application only when
// their voucher is verified, exactly once; a rejected collection changes nothing.
import { describe, expect, it } from "vitest"
import { postLoanCollectionsForBatch, rejectLoanCollectionsForBatch } from "./loan-collection-posting"
import { buildRepaymentSchedule } from "./loan-repayment-schedule"

type Row = Record<string, any>

// ₹10,000 @ 12%, monthly Fixed Principal from 15 Jan; collection on 20 Mar
function fakeDb(opts: { migrated?: boolean; split?: { p: number; i: number; pen: number } } = {}) {
  const schedule: Row[] = buildRepaymentSchedule({
    principal: 10000, annualRate: 12, tenureMonths: 3, method: "FIXED_PRINCIPAL", frequency: "MONTHLY",
    startDate: "2026-01-15", wholeRupees: true,
  }).map((r) => ({
    installment_no: r.installment_no, due_date: r.due_date, principal_amount: r.principal, interest_amount: r.interest,
    installment_type: r.installment_type, payment_status: "PENDING",
    principal_paid: 0, interest_paid: 0, interest_charged: 0, interest_calculated_upto: null,
    penal_interest_charged: 0, penal_interest_paid: 0, penal_calculated_upto: null, last_payment_date: null,
  }))
  const loan: Row = { loan_application_id: 7, application_status: "ACTIVE", loan_outstanding: 10000 }
  // interest on the recorded outstanding: 10,000 × 12% × 31/365 = 101.92 → ₹102
  const split = opts.split ?? { p: 3333, i: 102, pen: 0 }
  const txns: Row[] = [{
    id: "t1", loan_account_no: "LN1", voucher_no: 12, branch_id: 1, gl_batch_id: 99, transaction_date: "2026-03-20",
    credit_principal_amount: split.p, credit_interest_amount: split.i, credit_penal_interest_amount: split.pen,
    balance_after_transaction: 10000 - split.p, collection_installments: [1], posting_status: "PENDING",
  }]
  const writes: string[] = []

  const db = {
    async query(text: string, params: any[] = []) {
      const sql = text.replace(/\s+/g, " ")
      if (sql.includes("information_schema.columns")) return { rows: opts.migrated === false ? [] : [{ "?column?": 1 }] }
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
        loan.loan_outstanding = Math.round(((loan.loan_outstanding ?? Number(params[2])) - Number(params[0])) * 100) / 100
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
  return { db, schedule, loan, txns, writes }
}

describe("loan collection posting on voucher verification", () => {
  it("verify: applies the collection to the schedule and the loan outstanding, once", async () => {
    const f = fakeDb()
    const posted = await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(posted).toEqual([{ loan_account_no: "LN1", voucher_no: 12, installments_paid: [1], loan_closed: false }])
    expect(f.schedule[0]).toMatchObject({ payment_status: "PAID", principal_paid: 3333, interest_paid: 102, last_payment_date: "2026-03-20" })
    expect(f.schedule[1].payment_status).toBe("PENDING")
    expect(f.loan.loan_outstanding).toBe(6667)
    expect(f.txns[0].posting_status).toBe("POSTED")

    // verified again (e.g. a retried request): nothing pending, nothing applied twice
    f.writes.length = 0
    expect(await postLoanCollectionsForBatch(f.db, 99, 1)).toEqual([])
    expect(f.writes).toEqual([])
    expect(f.loan.loan_outstanding).toBe(6667)
  })

  it("reject: marks the collection rejected and never touches the schedule or the loan", async () => {
    const f = fakeDb()
    expect(await rejectLoanCollectionsForBatch(f.db, 99, 1)).toBe(1)
    expect(f.txns[0].posting_status).toBe("REJECTED")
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
    expect(f.txns[0].posting_status).toBe("PENDING")
  })

  it("does nothing before scripts/106 is run", async () => {
    const f = fakeDb({ migrated: false })
    expect(await postLoanCollectionsForBatch(f.db, 99, 1)).toEqual([])
    expect(await rejectLoanCollectionsForBatch(f.db, 99, 1)).toBe(0)
    expect(f.writes).toEqual([])
  })
})
