import { describe, expect, it } from "vitest"
import { buildReport, dueDatesText, principalOf, txnState, type P5Account, type P5Txn } from "./proforma-5"
import { P5_NIL, P5_TITLE, buildProforma5Html, estimateProforma5Layout, paginateProforma5, ledgerRowsHtml, type Proforma5Data } from "@/lib/print/proforma-5"
import { buildProforma5Workbook } from "./proforma-5-excel"

let seq = 0
const acc = (no: string, head: string, o: Partial<P5Account> = {}): P5Account => ({
  accountNumber: no,
  head,
  typeOfBorrowing: "loan",
  purpose: "Farm Mechanisation",
  referenceNumber: "",
  description: "",
  amount_sanctioned: 32000000,
  rate_of_interest: 8.25,
  date_of_sanction: "2024-08-22",
  repayment_type: "HALF_YEARLY",
  number_of_installments: 10,
  moratorium_months: 0,
  moratorium_interest: false,
  repayment_start_date: null,
  installment_start_date: null,
  ...o,
})
const tx = (no: string, type: "drawal" | "repayment", date: string, amount: number, o: Partial<P5Txn> = {}): P5Txn => ({
  id: String(++seq),
  accountNumber: no,
  date,
  seq: String(seq).padStart(6, "0"),
  type,
  drawal: type === "drawal" ? amount : 0,
  repayment: type === "repayment" ? amount : 0,
  interest: 0,
  charge: 0,
  iod: 0,
  penal: 0,
  voucherNo: String(seq),
  voucherType: "CASH",
  status: "COMPLETED",
  voucherStatus: "COMPLETED",
  initials: "SK",
  ...o,
})
const H1 = { code: "13020000", name: "Borrowings From State Co-Op Bank" }
const H2 = { code: "13010000", name: "Borrowings From Central Co-Op Bank" }
const data = (report: ReturnType<typeof buildReport>, from = "2026-11-01", to = "2026-11-30"): Proforma5Data => ({
  from,
  to,
  schemeName: "All Borrowings",
  societyName: "Test Society",
  generatedBy: "tester",
  generatedOn: new Date(2026, 11, 10, 13, 45, 58),
  report,
})

describe("Proforma 5 — rules", () => {
  it("principal is the repayment less interest, charges, IOD and penal (as Record Repayment)", () => {
    expect(principalOf({ repayment: 1262000, interest: 412000, charge: 0, iod: 0, penal: 0 })).toBe(850000)
    expect(principalOf({ repayment: 1000.1, interest: 100.05, charge: 10, iod: 0.03, penal: 0.02 })).toBe(890)
  })

  it("counts a transaction only when the borrowing row is COMPLETED and its GL voucher passed", () => {
    expect(txnState(tx("A", "drawal", "2026-11-01", 1))).toBe("PASSED")
    expect(txnState(tx("A", "drawal", "2026-11-01", 1, { voucherStatus: "PENDING" }))).toBe("PENDING")
    expect(txnState(tx("A", "drawal", "2026-11-01", 1, { voucherStatus: "REJECTED" }))).toBe("REJECTED")
    expect(txnState(tx("A", "drawal", "2026-11-01", 1, { status: "REJECTED" }))).toBe("REJECTED")
    expect(txnState(tx("A", "drawal", "2026-11-01", 1, { voucherStatus: null }))).toBe("NO_VOUCHER")
  })

  it("writes due dates as the reference does", () => {
    expect(dueDatesText(acc("A", "x"))).toBe("22 Feb / 22 Aug")
    expect(dueDatesText(acc("A", "x", { repayment_type: "MONTHLY", number_of_installments: 12 }))).toBe("22 of every month")
    expect(dueDatesText(acc("A", "x", { number_of_installments: null }))).toBe("-")
  })
})

describe("Proforma 5 — ledger", () => {
  const reference = () =>
    buildReport(
      [acc("SC/LT/2024/073", H1.code), acc("SC/LT/2026/118", H1.code, { date_of_sanction: "2026-11-04", amount_sanctioned: 2500000 })],
      [
        tx("SC/LT/2024/073", "drawal", "2024-08-22", 32000000),
        tx("SC/LT/2024/073", "repayment", "2025-08-22", 8000000),
        tx("SC/LT/2026/118", "drawal", "2026-11-04", 2500000),
        tx("SC/LT/2024/073", "repayment", "2026-11-28", 1262000, { interest: 412000 }),
      ],
      [H1],
      "2026-11-01",
      "2026-11-30"
    )

  it("reproduces the reference: opening, drawn in credit, repaid in debit, days and products", () => {
    const r = reference()
    const l = r.ledgers[0]
    expect(l.rows.map((x) => [x.date, x.debit, x.credit, x.balance, x.days, x.products, x.interestPaid])).toEqual([
      ["2026-11-01", null, null, 24000000, 3, 72000000, null],
      ["2026-11-04", null, 2500000, 26500000, 24, 636000000, null],
      ["2026-11-28", 850000, null, 25650000, 3, 76950000, 412000],
    ])
    expect(l.rows[1].particulars).toBe("Drawn - SC/LT/2026/118")
    expect(l.rows[1].remarks).toBe("Farm Mechanisation")
    expect(l.totals).toMatchObject({ debit: 850000, credit: 2500000, interestPaid: 412000 })
    expect(l.opening).toBe(24000000)
    expect(l.closing).toBe(25650000)
    expect(l.loans.map((x) => x.loanNo)).toEqual(["SC/LT/2024/073", "SC/LT/2026/118"])
    expect(r.reconciled).toBe(true)
  })

  it("leaves out pending, rejected, voucher-less and unknown-account transactions and reports them", () => {
    const r = buildReport(
      [acc("A1", H1.code)],
      [
        tx("A1", "drawal", "2026-10-01", 100000),
        tx("A1", "drawal", "2026-11-02", 5000, { voucherStatus: "PENDING" }),
        tx("A1", "repayment", "2026-11-03", 7000, { status: "REJECTED", voucherStatus: "COMPLETED" }),
        tx("A1", "drawal", "2026-11-04", 3000, { voucherStatus: null }),
        tx("X9", "drawal", "2026-11-05", 9000),
      ],
      [H1],
      "2026-11-01",
      "2026-11-30"
    )
    expect(r.ledgers[0].rows.map((x) => x.kind)).toEqual(["OPENING", "INTEREST_DUE"].slice(0, r.ledgers[0].rows.length))
    expect(r.ledgers[0].closing).toBe(100000)
    expect(r.excluded.map((e) => e.reason)).toEqual(["PENDING", "REJECTED", "NO_VOUCHER", "NO_ACCOUNT"])
    expect(r.notes.join(" ")).toMatch(/marked rejected in the borrowing records although their GL voucher is passed/)
  })

  it("puts interest due from the schedule on the repayment of that date or a row of its own", () => {
    const a = acc("M1", H1.code, { date_of_sanction: "2026-01-10", amount_sanctioned: 120000, rate_of_interest: 12, repayment_type: "MONTHLY", number_of_installments: 12 })
    const r = buildReport([a], [tx("M1", "drawal", "2026-01-10", 120000), tx("M1", "repayment", "2026-11-10", 10000 + 300, { interest: 300 })], [H1], "2026-10-01", "2026-11-30")
    const rows = r.ledgers[0].rows
    const due = rows.filter((x) => x.interestDue !== null)
    expect(due.map((x) => [x.kind, x.date])).toEqual([["INTEREST_DUE", "2026-10-10"], ["REPAYMENT", "2026-11-10"]])
    expect(due.every((x) => x.interestDue! > 0)).toBe(true)
    expect(rows.find((x) => x.kind === "REPAYMENT")!.debit).toBe(10000)
  })

  it("one ledger per borrowing type with subtotals that add up to the grand total; same-day order kept", () => {
    const r = buildReport(
      [acc("A1", H1.code), acc("B1", H2.code, { typeOfBorrowing: "cash_credit" })],
      [
        tx("A1", "drawal", "2026-11-05", 1000.55),
        tx("A1", "repayment", "2026-11-05", 500.2, { interest: 100.1, charge: 10, penal: 5 }),
        tx("B1", "drawal", "2026-10-01", 2000),
        tx("B1", "drawal", "2026-11-07", 333.33),
      ],
      [H1, H2],
      "2026-11-01",
      "2026-11-30"
    )
    expect(r.ledgers.map((l) => l.head)).toEqual([H1.code, H2.code])
    const [a, b] = r.ledgers
    expect(a.rows.map((x) => x.kind)).toEqual(["DRAWAL", "REPAYMENT"])
    expect(a.rows[1].particulars).toContain("Charges 10.00")
    expect(a.totals).toMatchObject({ debit: 385.1, credit: 1000.55, interestPaid: 100.1, otherCharges: 15 })
    expect(b.types).toBe("Cash Credit")
    expect(r.grand.credit).toBe(1333.88)
    expect(r.grand.debit).toBe(385.1)
    expect(r.grand.closing).toBe(Math.round((a.closing + b.closing) * 100) / 100)
    expect(r.reconciled).toBe(true)
  })

  it("flags GL postings that do not agree with the ledger", () => {
    const r = buildReport([acc("A1", H1.code)], [tx("A1", "drawal", "2026-11-05", 1000)], [H1], "2026-11-01", "2026-11-30", {
      gl: [{ head: H1.code, debit: 0, credit: 1500, interest: 0, other: 0 }],
    })
    expect(r.reconciled).toBe(false)
    expect(r.ledgers[0].notes.join(" ")).toMatch(/do not agree/)
  })

  it("shows nothing for a period with no borrowing activity", () => {
    const r = buildReport([acc("A1", H1.code)], [], [H1], "2026-11-01", "2026-11-30")
    expect(r.ledgers).toEqual([])
    expect(r.notes.join(" ")).toMatch(/No borrowing/)
  })
})

describe("Proforma 5 — print and Excel", () => {
  it("prints the reference layout texts and the page count", () => {
    const r = buildReport([acc("SC1", H1.code)], [tx("SC1", "drawal", "2026-11-04", 2500000)], [H1], "2026-11-01", "2026-11-30")
    const html = buildProforma5Html(data(r))
    for (const t of [P5_TITLE, "Borrowings from:", "DCCB / (Other)", "PURPOSE", "Crop (in case of crop loan)", "No. Of days", "25,00,000.00", "From Date : 01-11-2026", "To : 30-11-2026", "Page 1 of 1", "Generated By : tester"]) {
      expect(html).toContain(t)
    }
    expect(buildProforma5Html(data(buildReport([], [], [H1], "2026-11-01", "2026-11-30")))).toContain(P5_NIL)
  })

  it("starts each borrowing type on a new page and keeps the subtotals and Grand Total on the last", () => {
    const accounts = [acc("A1", H1.code, { repayment_type: "BULLET", repayment_start_date: "2030-01-01" }), acc("B1", H2.code, { repayment_type: "BULLET", repayment_start_date: "2030-01-01" })]
    const txns = [...Array.from({ length: 60 }, (_, i) => tx("A1", "drawal", `2026-${String(4 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, 100)), tx("B1", "drawal", "2026-05-01", 50)]
    const d = data(buildReport(accounts, txns, [H1, H2], "2026-04-01", "2026-11-30"), "2026-04-01", "2026-11-30")
    const pages = paginateProforma5(d, estimateProforma5Layout(d))
    expect(pages.length).toBeGreaterThan(2)
    expect(pages.filter((p) => p.first).map((p) => p.ledger)).toEqual([0, 1])
    expect(pages.filter((p) => p.ledger === 0).flatMap((p) => p.rows)).toEqual(ledgerRowsHtml(d.report.ledgers[0]).map((_, i) => i))
    expect(pages.filter((p) => p.summary).length).toBe(1)
    const html = buildProforma5Html(d)
    expect(html).toContain("Grand Total")
    expect(html).toContain(`Page ${pages.length} of ${pages.length}`)
  })

  it("keeps amounts and rates numeric and dates as dates in Excel", () => {
    const r = buildReport([acc("SC1", H1.code)], [tx("SC1", "drawal", "2026-11-04", 2500000)], [H1], "2026-11-01", "2026-11-30")
    const x = buildProforma5Workbook(data(r))
    expect(x).toContain('<Data ss:Type="Number">2500000</Data>')
    expect(x).toContain('<Data ss:Type="Number">0.0825</Data>')
    expect(x).toContain('<Data ss:Type="DateTime">2026-11-04T00:00:00.000</Data>')
    expect(x).not.toMatch(/Type="String">[\d,]+\.\d\d</)
    expect(x).toContain("R1:R4")
  })
})
