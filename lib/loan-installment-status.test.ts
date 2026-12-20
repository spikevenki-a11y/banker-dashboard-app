// Repayment schedule instalment status on the ERP business date: Upcoming / Due / Overdue
// from the due date while nothing is paid, Part Paid once a verified collection paid part
// of it, Paid when verification settled it.
import { describe, expect, it } from "vitest"
import { installmentPaid, installmentStatus, INSTALLMENT_STATUS_LABEL } from "./loan-collection-dues"
import { postLoanCollectionsForBatch, rejectLoanCollectionsForBatch } from "./loan-collection-posting"

const row = (over: Record<string, any> = {}) => ({
  installment_no: 1, due_date: "2026-03-15", principal_amount: 3333, interest_amount: 100,
  payment_status: "PENDING", principal_paid: 0, interest_paid: 0, penal_interest_paid: 0, ...over,
})

describe("installmentStatus", () => {
  it("nothing paid: by the due date against the business date", () => {
    expect(installmentStatus(row(), "2026-03-14")).toBe("UPCOMING")
    expect(installmentStatus(row(), "2026-03-15")).toBe("DUE")
    expect(installmentStatus(row(), "2026-03-16")).toBe("OVERDUE")
  })

  it("a stored OVERDUE / PENDING flag doesn't decide it — the business date does", () => {
    expect(installmentStatus(row({ payment_status: "OVERDUE" }), "2026-03-01")).toBe("UPCOMING")
    expect(installmentStatus(row({ payment_status: "PENDING" }), "2026-04-01")).toBe("OVERDUE")
    expect(installmentStatus(row({ due_date: new Date(Date.UTC(2026, 2, 15)) }), "2026-03-15")).toBe("DUE")
  })

  it("part paid: any verified principal, interest or penal paid without settling it, whatever the date", () => {
    for (const paid of [{ principal_paid: 1000 }, { interest_paid: 100 }, { penal_interest_paid: 5 }]) {
      expect(installmentStatus(row(paid), "2026-03-01")).toBe("PART_PAID")
      expect(installmentStatus(row(paid), "2026-03-15")).toBe("PART_PAID")
      expect(installmentStatus(row(paid), "2026-04-01")).toBe("PART_PAID")
    }
    expect(installmentPaid(row({ principal_paid: "1000.50", interest_paid: 100, penal_interest_paid: 5 }))).toBe(1105.5)
  })

  it("paid: settled by verification, before or after its due date", () => {
    expect(installmentStatus(row({ payment_status: "PAID", principal_paid: 3333, interest_paid: 100 }), "2026-04-01")).toBe("PAID")
    expect(installmentStatus(row({ payment_status: "paid" }), "2026-03-01")).toBe("PAID")
  })

  it("labels", () => {
    expect(Object.values(INSTALLMENT_STATUS_LABEL)).toEqual(["Upcoming", "Due", "Overdue", "Part Paid", "Paid"])
  })
})

// Verification is what moves the status: the schedule only changes when a voucher is verified
describe("status after verify / reject", () => {
  function fakeDb(split: { p: number; i: number }) {
    const schedule = [
      row({ installment_no: 1, due_date: "2026-02-15", principal_amount: 3333, interest_amount: 101 }),
      row({ installment_no: 2, due_date: "2026-03-15", principal_amount: 3333, interest_amount: 68 }),
      row({ installment_no: 3, due_date: "2026-04-15", principal_amount: 3334, interest_amount: 34 }),
    ].map((r) => ({ ...r, interest_charged: 0, interest_calculated_upto: null, penal_interest_charged: 0, penal_calculated_upto: null, installment_type: "REGULAR" }))
    const loan: any = { application_status: "ACTIVE", loan_outstanding: 10000 }
    const txn: any = {
      id: "t1", loan_account_no: "LN1", voucher_no: 12, branch_id: 1, gl_batch_id: 99, transaction_date: "2026-02-15",
      credit_principal_amount: split.p, credit_interest_amount: split.i, credit_penal_interest_amount: 0,
      balance_after_transaction: 10000 - split.p, collection_installments: [1], posting_status: "PENDING", created_at: "x",
    }
    const db = {
      async query(text: string, params: any[] = []) {
        const sql = text.replace(/\s+/g, " ")
        if (sql.includes("information_schema.columns")) return { rows: [{}] }
        if (sql.includes("FROM loan_transaction_details WHERE gl_batch_id")) return { rows: txn.posting_status === "PENDING" ? [txn] : [] }
        if (sql.includes("FROM loan_transaction_details ref")) {
          return { rows: [{ loan_application_id: 7, loan_outstanding: loan.loan_outstanding, interest_rate: 12,
            repayment_method: "FIXED_PRINCIPAL", repayment_frequency: "MONTHLY", penal_interest_rate: 2, penalty_grace_days: 0,
            interest_calculation_method: "REDUCING_BALANCE", interest_rounding: "NEAREST", loan_gl_account: "1",
            interest_income_gl_account: "2", penal_interest_gl_account: "3", disbursement_date: "2026-01-15" }] }
        }
        if (sql.startsWith("SELECT application_status, loan_outstanding")) return { rows: [{ ...loan }] }
        if (sql.startsWith("SELECT * FROM loan_repayment_schedule_details")) return { rows: schedule.map((r) => ({ ...r })) }
        if (sql.startsWith("UPDATE loan_repayment_schedule_details")) {
          const [nos, pp, ip, , , , ppd, , settled] = params.slice(2)
          nos.forEach((no: number, k: number) => {
            const r = schedule.find((x) => x.installment_no === no)!
            Object.assign(r, { principal_paid: pp[k], interest_paid: ip[k], penal_interest_paid: ppd[k], payment_status: settled[k] ? "PAID" : r.payment_status })
          })
          return { rows: [] }
        }
        if (sql.startsWith("UPDATE loan_transaction_details SET posting_status = 'POSTED'")) { txn.posting_status = "POSTED"; return { rows: [{ id: "t1" }] } }
        if (sql.startsWith("UPDATE loan_transaction_details SET posting_status = 'REJECTED'")) { txn.posting_status = "REJECTED"; return { rows: [{ id: "t1" }] } }
        if (sql.startsWith("SELECT t.balance_after_transaction")) return { rows: [{ balance: txn.balance_after_transaction }] }
        if (sql.startsWith("UPDATE loan_applications")) return { rows: [] }
        if (sql.startsWith("SELECT COUNT(*) AS pending")) return { rows: [{ pending: "2" }] }
        throw new Error(`unexpected query: ${sql}`)
      },
    }
    return { db, schedule }
  }
  const statuses = (s: any[], d: string) => s.map((r) => installmentStatus(r, d))

  it("pending: unchanged until verified; verified part payment → Part Paid", async () => {
    const f = fakeDb({ p: 1000, i: 101 })
    expect(statuses(f.schedule, "2026-02-20")).toEqual(["OVERDUE", "UPCOMING", "UPCOMING"])
    await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(statuses(f.schedule, "2026-02-20")).toEqual(["PART_PAID", "UPCOMING", "UPCOMING"])
  })

  it("verified full payment → Paid (₹1 short of the interest would be Part Paid)", async () => {
    // interest on ₹10,000 for 31 days at 12% = 101.92 → ₹102
    const f = fakeDb({ p: 3333, i: 102 })
    await postLoanCollectionsForBatch(f.db, 99, 1)
    expect(statuses(f.schedule, "2026-03-15")).toEqual(["PAID", "DUE", "UPCOMING"])
  })

  it("rejected: status never changes", async () => {
    const f = fakeDb({ p: 3333, i: 101 })
    await rejectLoanCollectionsForBatch(f.db, 99, 1)
    expect(await postLoanCollectionsForBatch(f.db, 99, 1)).toEqual([])
    expect(statuses(f.schedule, "2026-02-20")).toEqual(["OVERDUE", "UPCOMING", "UPCOMING"])
  })
})
