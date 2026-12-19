import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { writeFileSync, mkdirSync } from "node:fs"

const h = vi.hoisted(() => {
  const { createRequire } = require("node:module")
  const req = createRequire("D:/ZueTech/banker-dashboard-app/package.json")
  const { Pool } = req("pg")
  const pool = new Pool({ host: "127.0.0.1", port: 49731, user: "postgres", database: "p23", max: 4 })
  return { pool, session: { branch: 101, userId: "11111111-1111-1111-1111-111111111111", businessDate: "2025-04-10" } as any }
})
vi.mock("@/lib/connection/db", () => ({ default: h.pool }))
vi.mock("@/lib/auth/session", () => ({ getSession: async () => h.session }))

import { POST as DISBURSE } from "@/app/api/loans/disbursement/route"
import { POST as REPAY } from "@/app/api/loans/repayment/route"
import { GET as REPORT } from "@/app/api/reports/loans/proforma-26/route"
import { NextRequest } from "next/server"

const OUT = "C:/Users/mthir/AppData/Local/Temp/claude/s/824052609572/scratchpad/p26out"
mkdirSync(OUT, { recursive: true })
const q = (s: string, p: unknown[] = []) => h.pool.query(s, p)
const CHECKER = "22222222-2222-2222-2222-222222222222"

const SCHEMES = [
  [5022, "Tractor Loan", "Long Term", "14100022"],
  [5009, "House Repair / Extension", "Medium Term", "14100009"],
  [5001, "Direct Jewel Loan", "Short Term", "14150001"],
] as const
const MEMBERS: [number, string, string][] = [
  [9101, "P9000001", "Murugesan Palanisamy"],
  [9102, "P9000002", "Lakshmi Ammal"],
  [9103, "P9000003", "Karthik Raja"],
]
// loan, member, scheme, amount, disbursement date, voucher outcome, tenure
const LOANS: [number, number, number, number, string, "APPROVE" | "REJECT" | "PENDING", number][] = [
  [8101, 9101, 5022, 600000, "2025-04-10", "APPROVE", 12], // LT, partly repaid, more after the As on date
  [8102, 9102, 5009, 120000, "2025-12-01", "APPROVE", 12], // MT, partly repaid
  [8103, 9103, 5009, 90000, "2025-06-15", "REJECT", 12], // disbursement voucher rejected
  [8104, 9103, 5022, 80000, "2026-05-05", "APPROVE", 12], // disbursed after the As on date
  [8105, 9101, 5001, 50000, "2025-05-02", "APPROVE", 3], // ST, fully repaid before the As on date
  [8106, 9102, 5022, 75000, "2026-01-20", "PENDING", 12], // disbursement not yet passed
  [8107, 9101, 5009, 40000, "2025-10-01", "APPROVE", 12], // the same borrower's MT loan
]
const DATES = ["2025-04-10", "2025-05-02", "2025-05-10", "2025-06-15", "2025-07-25", "2025-08-10", "2025-09-05", "2025-10-01", "2025-12-01", "2026-01-01", "2026-01-20", "2026-02-01", "2026-03-20", "2026-05-05", "2026-05-10"]

async function cleanup() {
  const loans = LOANS.map((l) => String(l[0]))
  await q(`DELETE FROM gl_batch_lines WHERE branch_id = 101 AND batch_id IN (SELECT batch_id FROM gl_batches WHERE branch_id = 101 AND maker_id::text = $1 AND business_date = ANY($2::date[]))`, [h.session.userId, DATES])
  await q(`DELETE FROM gl_batches WHERE branch_id = 101 AND maker_id::text = $1 AND business_date = ANY($2::date[])`, [h.session.userId, DATES])
  await q(`DELETE FROM voucher_sequences WHERE branch_id = 101 AND business_date = ANY($1::date[])`, [DATES])
  await q(`DELETE FROM loan_transaction_details WHERE branch_id = 101 AND loan_account_no = ANY($1)`, [loans])
  await q(`DELETE FROM loan_repayment_schedule_details WHERE loan_account_no = ANY($1)`, [loans])
  await q(`DELETE FROM loan_sanction_details WHERE branch_id = 101 AND loan_application_id = ANY($1::bigint[])`, [loans])
  await q(`DELETE FROM loan_applications WHERE branch_id = 101 AND loan_application_id = ANY($1::bigint[])`, [loans])
  await q(`DELETE FROM memberships WHERE branch_id = 101 AND membership_no = ANY($1::bigint[])`, [MEMBERS.map((m) => m[0])])
  await q(`DELETE FROM customers WHERE customer_code = ANY($1)`, [MEMBERS.map((m) => m[1])])
  await q(`DELETE FROM loan_schemes WHERE branch_id = 101 AND scheme_id = ANY($1::int[])`, [SCHEMES.map((s) => s[0])])
  await q(`DELETE FROM loan_purpose_master WHERE purpose_id = 5`)
}

const report = async (qs: string) => {
  const res = await REPORT(new NextRequest(`http://x/api/reports/loans/proforma-26?${qs}`))
  return { status: res.status, body: await res.json() }
}
const setBatch = (batch: number, status: string) =>
  q(`UPDATE gl_batches SET status = $1, checker_id = $3, approved_at = NOW() WHERE branch_id = 101 AND batch_id = $2`, [status, batch, CHECKER])

const repayments: any[] = []
async function repay(loan: number, date: string, amount: number, outcome: "APPROVE" | "REJECT" | "PENDING") {
  h.session.businessDate = date
  const call = (amt: number) => REPAY(new NextRequest("http://x/api/loans/repayment", { method: "POST", body: JSON.stringify({ loan_account_no: String(loan), payment_amount: amt, payment_mode: "CASH" }) }))
  let res = await call(amount)
  let j = await res.json()
  const m = res.status === 400 && /exceeds the pending dues \(₹([\d.]+)\)/.exec(j.error)
  if (m) { res = await call(Number(m[1])); j = await res.json() }
  if (res.status !== 200) throw new Error(`repay ${loan} ${date}: ${JSON.stringify(j)}`)
  if (outcome !== "PENDING") await setBatch(j.batch_id, outcome === "APPROVE" ? "COMPLETED" : "REJECTED")
  repayments.push({ loan, date, outcome, ...j })
  return j
}

beforeAll(async () => {
  await cleanup()
  await q(`INSERT INTO loan_purpose_master (purpose_id, purpose_name) VALUES (5, 'Tractor')`)
  for (const [id, name, type, gl] of SCHEMES)
    await q(
      `INSERT INTO loan_schemes (branch_id, scheme_id, scheme_name, loan_type, loan_gl_account, interest_receivable_gl_account, interest_income_gl_account, penal_interest_gl_account, penal_interest_rate, penalty_grace_days, appraiser_charge_allowed, minimum_period_months, maximum_period_months)
       VALUES (101, $1, $2, $3, $4, '14200000', '41000001', '41000002', 2, 0, false, 1, 120)`,
      [id, name, type, gl]
    )
  for (const [no, code, name] of MEMBERS) {
    await q(`INSERT INTO customers (customer_code, full_name, gender, customer_type, branch_id) VALUES ($1,$2,'male','Individual',101)`, [code, name])
    await q(`INSERT INTO memberships (customer_code, branch_id, membership_no, member_type, membership_class, status) VALUES ($1, 101, $2, 'INDIVIDUAL', 'A', 'ACTIVE')`, [code, no])
  }
  for (const [loan, member, scheme, amount, , , tenure] of LOANS) {
    await q(
      `INSERT INTO loan_applications (loan_application_id, branch_id, application_date, membership_no, scheme_id, loan_purpose, applied_loan_amount, reference_no, application_status, loan_outstanding, loan_tenure_months, interest_rate)
       VALUES ($1, 101, '2025-03-01', $2, $3, '5', $4, $5, 'SANCTIONED', 0, $6, 12)`,
      [loan, String(member), scheme, amount, `P26REF${loan}`, tenure]
    )
    await q(
      `INSERT INTO loan_sanction_details (sanction_id, loan_application_id, sanctioned_amount, sanction_date, interest_rate, loan_tenure_months, payment_amount, branch_id, sanction_status)
       VALUES ($1, $1, $2, '2025-03-15', 12, $4, $3, 101, 'SANCTIONED')`,
      [loan, amount, Math.round(((amount * 0.01) / (1 - Math.pow(1.01, -tenure))) * 100) / 100, tenure]
    )
  }
  for (const [loan, , , amount, date, outcome] of LOANS) {
    h.session.businessDate = date
    const res = await DISBURSE(new NextRequest("http://x/api/loans/disbursement", { method: "POST", body: JSON.stringify({ loan_application_id: loan, disbursement_amount: amount, disbursement_mode: "CASH" }) }))
    const j = await res.json()
    if (res.status !== 200) throw new Error(`disburse ${loan}: ${JSON.stringify(j)}`)
    if (outcome !== "PENDING") await setBatch(j.batch_id, outcome === "APPROVE" ? "COMPLETED" : "REJECTED")
    await new Promise((r) => setTimeout(r, 5))
  }
  await repay(8101, "2025-05-10", 53309.27, "APPROVE")
  await repay(8101, "2025-07-25", 200000, "APPROVE") // overdue EMIs with penal interest
  await repay(8101, "2025-08-10", 53309.27, "REJECT")
  await repay(8101, "2026-03-20", 30000, "PENDING")
  await repay(8101, "2026-05-10", 60000, "APPROVE") // after the As on date
  await repay(8105, "2025-09-05", 60000, "APPROVE") // every instalment: closes the loan
  await repay(8102, "2026-02-01", 21328, "APPROVE")
  await repay(8107, "2026-01-01", 5000, "APPROVE")
  console.log(JSON.stringify(repayments.map((r) => [r.loan, r.date, r.outcome, r.principal_paid, r.interest_paid, r.penal_interest_paid, r.outstanding_balance])))
  h.session.businessDate = "2026-12-14"
}, 90000)

afterAll(async () => {
  await cleanup()
  await h.pool.end()
})

const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x * 100, 0)) / 100
const principalPassed = (loan: number, upTo: string) => sum(repayments.filter((r) => r.loan === loan && r.outcome === "APPROVE" && r.date <= upTo).map((r) => r.principal_paid))

describe("Proforma 26 – loans disbursed and repaid through the real workflows", () => {
  it("register as on 31-03-2026 for 01-11-2026 … 30-11-2026", async () => {
    const st = await q(`SELECT loan_application_id::text id, application_status s, loan_outstanding o FROM loan_applications WHERE branch_id = 101 AND loan_application_id = ANY($1::bigint[]) ORDER BY 1`, [LOANS.map((l) => l[0])])
    console.log(JSON.stringify(st.rows))
    const { status, body } = await report("from=2026-11-01&to=2026-11-30")
    expect(status).toBe(200)
    writeFileSync(`${OUT}/integration.json`, JSON.stringify(body))
    const g = body.register
    console.log(JSON.stringify(g.groups), JSON.stringify(g.excluded), g.notes.join("\n"))
    expect(body.asOn).toBe("2026-03-31")
    expect(body.schemeName).toBe("All Loans")
    expect(body.generatedBy).toBe("sk01")
    const rows = g.groups.flatMap((x: any) => x.rows)
    // 8103 rejected, 8104 after the As on date, 8105 repaid, 8106 pending: not listed
    expect(rows.map((r: any) => r.loanNo)).toEqual(["8101", "8107", "8102"])
    expect(g.groups.map((x: any) => x.label)).toEqual(["Long Term Loan", "Medium Term Loan"])
    const by = Object.fromEntries(rows.map((r: any) => [r.loanNo, r]))
    expect(by["8101"]).toMatchObject({ sno: 1, membershipNo: "9101", borrower: "Murugesan Palanisamy", typeOfLoan: "LT - Tractor Loan", outstanding: sum([600000, -principalPassed(8101, "2026-03-31")]) })
    expect(by["8107"]).toMatchObject({ sno: 2, membershipNo: "9101", typeOfLoan: "MT - House Repair / Extension", outstanding: sum([40000, -principalPassed(8107, "2026-03-31")]) })
    expect(by["8102"]).toMatchObject({ sno: 3, membershipNo: "9102", borrower: "Lakshmi Ammal", outstanding: sum([120000, -principalPassed(8102, "2026-03-31")]) })
    // not the sanctioned / disbursed amount, and the repayment after the As on date is not deducted
    expect(by["8101"].outstanding).toBeLessThan(600000)
    expect(by["8101"].outstanding).toBeGreaterThan(sum([600000, -principalPassed(8101, "2026-12-31")]))
    expect(g.groups.map((x: any) => x.total)).toEqual([by["8101"].outstanding, sum([by["8107"].outstanding, by["8102"].outstanding])])
    expect(g.total).toBe(sum(rows.map((r: any) => r.outstanding)))
    expect(g.reconciled).toBe(true)
    expect(g.excluded.map((e: any) => [e.loanNo, e.type, e.reason])).toEqual([
      ["8103", "DISBURSEMENT", "REJECTED"],
      ["8101", "REPAYMENT", "REJECTED"],
      ["8106", "DISBURSEMENT", "PENDING"],
      ["8101", "REPAYMENT", "PENDING"],
    ])
    expect(g.migratedLoans).toBe(0)

    // the books: each loan GL's passed balance on the As on date equals the type subtotal
    const gl = await q(
      `SELECT l.accountcode::text a, SUM(l.debit_amount) - SUM(l.credit_amount) bal FROM gl_batch_lines l
         JOIN gl_batches b ON b.branch_id = l.branch_id AND b.batch_id = l.batch_id AND b.status = 'COMPLETED'
        WHERE l.branch_id = 101 AND l.business_date <= '2026-03-31' AND l.ref_account_id::text = ANY($1) AND l.accountcode::text IN ('14100022', '14100009', '14150001')
        GROUP BY 1`,
      [LOANS.map((l) => String(l[0]))]
    )
    const bal = Object.fromEntries(gl.rows.map((r: any) => [r.a, Number(r.bal)]))
    console.log("GL", JSON.stringify(bal))
    expect(bal["14100022"]).toBe(g.groups[0].total)
    expect(bal["14100009"]).toBe(g.groups[1].total)
    expect(bal["14150001"] ?? 0).toBe(0)
    // independent SQL on the ledger
    const ind = await q(
      `SELECT COUNT(*) n, SUM(b) s FROM (SELECT t.loan_account_no, SUM(CASE WHEN t.transaction_type='DISBURSEMENT' THEN t.debit_amount ELSE -t.credit_principal_amount END) b
         FROM loan_transaction_details t JOIN gl_batches g ON g.branch_id=t.branch_id AND g.business_date=t.transaction_date AND g.voucher_id=t.voucher_no AND g.status='COMPLETED'
        WHERE t.branch_id=101 AND t.transaction_date <= '2026-03-31' AND t.loan_account_no = ANY($1) GROUP BY 1) x WHERE b > 0`,
      [LOANS.map((l) => String(l[0]))]
    )
    expect(Number(ind.rows[0].n)).toBe(3)
    expect(Number(ind.rows[0].s)).toBe(g.total)
  })

  it("loan type and scheme filters, an earlier year, another branch, bad input", async () => {
    const lt = await report("from=2026-11-01&to=2026-11-30&scheme=T-LT")
    expect(lt.body.schemeName).toBe("Long Term Loan")
    expect(lt.body.register.groups.flatMap((x: any) => x.rows.map((r: any) => r.loanNo))).toEqual(["8101"])
    writeFileSync(`${OUT}/integration-lt.json`, JSON.stringify(lt.body))
    const mt = await report("from=2026-11-01&to=2026-11-30&scheme=5009")
    expect(mt.body.schemeName).toBe("House Repair / Extension")
    expect(mt.body.register.groups.flatMap((x: any) => x.rows.map((r: any) => r.loanNo))).toEqual(["8107", "8102"])
    const st = await report("from=2026-11-01&to=2026-11-30&scheme=T-ST")
    expect(st.body.register.count).toBe(0)
    // the year before: nothing disbursed by 31-03-2025
    const none = await report("from=2025-04-01&to=2025-04-30")
    expect(none.body.asOn).toBe("2025-03-31")
    expect(none.body.register.count).toBe(0)
    writeFileSync(`${OUT}/integration-empty.json`, JSON.stringify(none.body))
    const list = await report("list=schemes")
    expect(list.body.types.map((t: any) => t.key)).toEqual(expect.arrayContaining(["LT", "MT", "ST"]))
    expect((await report("from=2026-11-01&to=2026-11-30&scheme=T-GOLD")).status).toBe(400)
    expect((await report("from=2027-04-01&to=2027-04-30")).status).toBe(400)
    h.session.branch = 202
    const other = await report("from=2026-11-01&to=2026-11-30")
    expect(other.status).toBe(200)
    expect(other.body.register.groups.flatMap((x: any) => x.rows.map((r: any) => r.loanNo)).filter((n: string) => n.startsWith("81"))).toEqual([])
    expect((await report("from=2026-11-01&to=2026-11-30&scheme=5009")).status).toBe(400)
    h.session.branch = 101
  })
})
