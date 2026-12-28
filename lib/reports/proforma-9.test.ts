import { describe, expect, it } from "vitest"
import { buildLedger, daysBetween, interestDuesInPeriod, parseSchemeParam, summarise, termOfLoanType, type P9LoanInput, type P9Particulars, type P9Txn } from "./proforma-9"
import { buildProforma9Html, estimateProforma9Layout, paginateProforma9, proforma9FileTitle, type Proforma9Data } from "@/lib/print/proforma-9"
import { buildProforma9Workbook } from "./proforma-9-excel"
import { computeLoanDues } from "@/lib/loan-collection-dues"

const particulars = (o: Partial<P9Particulars> = {}): P9Particulars => ({
  loanNo: "002113",
  membershipNo: "023456",
  borrowerName: "Murugesan Palanisamy",
  address: "12, Mettu Street, Omalur, Salem - 636455",
  village: "Omalur",
  maxBorrowingPower: null,
  sanctionedAmount: 850000,
  purpose: "Tractor",
  costOfInvestment: null,
  loanAmount: 850000,
  benefitingArea: "",
  disbursementVoucherNo: "215 / 14-06-2025",
  resolution: "",
  dccbLoanNo: "",
  landVillage: "Omalur",
  totalHolding: "",
  wet: "",
  dry: "",
  propertyValue: 2450000,
  assignee: "",
  mortgageDeed: "",
  extentMortgaged: "2.00 Acres",
  remarks: "",
  ...o,
})

let n = 0
const tx = (o: Partial<P9Txn>): P9Txn => ({
  id: String(++n),
  date: "2025-06-14",
  seq: `2025-06-14T10:00:00.${String(n).padStart(6, "0")}`,
  type: "DISBURSEMENT",
  debit: 0,
  principal: 0,
  interest: 0,
  penal: 0,
  voucherNo: String(n),
  voucherStatus: "COMPLETED",
  initials: "SK",
  ...o,
})
const loan = (txns: P9Txn[], o: Partial<P9LoanInput> = {}): P9LoanInput => ({
  loanNo: "002113",
  schemeName: "Long Term Loan",
  term: "LT",
  particulars: particulars(),
  txns,
  interestDues: [],
  ...o,
})

describe("helpers", () => {
  it("MT / LT only from the scheme loan type", () => {
    expect(termOfLoanType("Medium Term")).toBe("MT")
    expect(termOfLoanType("LONG_TERM")).toBe("LT")
    expect(termOfLoanType("GOLD LOAN")).toBeNull()
    expect(parseSchemeParam("lt")).toEqual({ kind: "TERM", term: "LT" })
    expect(parseSchemeParam("x")).toBeNull()
  })
  it("days between dates", () => {
    expect(daysBetween("2025-06-14", "2025-12-14")).toBe(183)
  })
})

describe("buildLedger", () => {
  it("reproduces the reference rows: disbursement, recovery, days and products", () => {
    const L = buildLedger(
      loan(
        [
          tx({ date: "2025-06-14", type: "DISBURSEMENT", debit: 850000 }),
          tx({ date: "2025-12-14", type: "REPAYMENT", principal: 121430, interest: 42500 }),
        ],
        { interestDues: [{ installmentNo: 1, dueDate: "2025-12-14", amount: 42500 }] }
      ),
      "2025-06-01",
      "2025-12-14"
    )
    expect(L.rows.map((r) => [r.kind, r.date, r.debit, r.credit, r.balance, r.days, r.products, r.interestDue, r.interestRecd, r.initials])).toEqual([
      ["DISBURSEMENT", "2025-06-14", 850000, null, 850000, 183, 155550000, null, null, "SK"],
      ["REPAYMENT", "2025-12-14", null, 121430, 728570, 1, 728570, 42500, 42500, "SK"],
    ])
    expect(L.rows[0].particulars).toBe("Loan Disbursed")
    expect(L.rows[1].particulars).toBe("Instalment Recovered")
    expect(L.totals).toEqual({ debit: 850000, credit: 121430, products: 155550000 + 728570, interestDue: 42500, interestRecd: 42500, penal: 0 })
    expect(L.opening).toBe(0)
    expect(L.closing).toBe(728570)
    expect(L.reconciled).toBe(true)
  })

  it("carries the opening balance forward from passed history and days run to the end of the To Date", () => {
    const L = buildLedger(
      loan([
        tx({ date: "2025-04-11", debit: 540000 }),
        tx({ date: "2025-05-11", type: "REPAYMENT", principal: 45000, interest: 4050 }),
        tx({ date: "2025-11-20", type: "REPAYMENT", principal: 45000, interest: 3000 }),
      ]),
      "2025-11-01",
      "2025-11-30"
    )
    expect(L.opening).toBe(495000)
    expect(L.rows.map((r) => [r.kind, r.date, r.balance, r.days])).toEqual([
      ["OPENING", "2025-11-01", 495000, 19],
      ["REPAYMENT", "2025-11-20", 450000, 11],
    ])
    expect(L.rows.reduce((s, r) => s + (r.days ?? 0), 0)).toBe(30)
    expect(L.totals.debit).toBe(0)
    expect(L.totals.credit).toBe(45000)
    expect(L.totals.interestRecd).toBe(3000)
    expect(L.closing).toBe(450000)
  })

  it("leaves pending, rejected and voucher-less transactions out of rows and balances, and reports them", () => {
    const L = buildLedger(
      loan([
        tx({ date: "2025-04-11", debit: 500000 }),
        tx({ date: "2025-04-20", debit: 100000, voucherStatus: "PENDING" }),
        tx({ date: "2025-05-11", type: "REPAYMENT", principal: 50000, interest: 4000, voucherStatus: "REJECTED" }),
        tx({ date: "2025-05-12", type: "REPAYMENT", principal: 20000, voucherStatus: null }),
      ]),
      "2025-04-01",
      "2025-05-31"
    )
    expect(L.rows.map((r) => r.kind)).toEqual(["DISBURSEMENT"])
    expect(L.closing).toBe(500000)
    expect(L.excluded.map((e) => [e.reason, e.amount])).toEqual([
      ["PENDING", 100000],
      ["REJECTED", 54000],
      ["NO_VOUCHER", 20000],
    ])
    expect(L.notes.filter((x) => /awaiting|rejected|no voucher/.test(x))).toHaveLength(3)
  })

  it("shows multiple disbursements and repayments in date order, same-day rows by entry order", () => {
    const L = buildLedger(
      loan([
        tx({ date: "2025-07-01", type: "REPAYMENT", principal: 10000, seq: "2025-07-01T12" }),
        tx({ date: "2025-06-01", debit: 300000 }),
        tx({ date: "2025-07-01", debit: 200000, seq: "2025-07-01T09" }),
        tx({ date: "2025-08-01", type: "REPAYMENT", principal: 15000, interest: 2000, penal: 75.5 }),
      ]),
      "2025-06-01",
      "2025-08-31"
    )
    expect(L.rows.map((r) => [r.date, r.kind, r.balance])).toEqual([
      ["2025-06-01", "DISBURSEMENT", 300000],
      ["2025-07-01", "DISBURSEMENT", 500000],
      ["2025-07-01", "REPAYMENT", 490000],
      ["2025-08-01", "REPAYMENT", 475000],
    ])
    expect(L.rows[1].days).toBeNull() // same date as the next row
    expect(L.rows[3].particulars).toBe("Instalment Recovered (Penal Interest 75.50)")
    expect(L.totals.penal).toBe(75.5)
    expect(L.totals.interestRecd).toBe(2000)
  })

  it("puts interest due on the collection of its date, or on a row of its own", () => {
    const L = buildLedger(
      loan(
        [tx({ date: "2025-06-01", debit: 100000 }), tx({ date: "2025-08-01", type: "REPAYMENT", principal: 5000, interest: 500 })],
        {
          interestDues: [
            { installmentNo: 1, dueDate: "2025-07-01", amount: 750 },
            { installmentNo: 2, dueDate: "2025-08-01", amount: 700 },
            { installmentNo: 3, dueDate: "2025-10-01", amount: 650 }, // after the period
          ],
        }
      ),
      "2025-06-01",
      "2025-08-31"
    )
    expect(L.rows.map((r) => [r.date, r.kind, r.interestDue, r.interestRecd, r.particulars])).toEqual([
      ["2025-06-01", "DISBURSEMENT", null, null, "Loan Disbursed"],
      ["2025-07-01", "INTEREST_DUE", 750, null, "Interest Due – Instalment 1"],
      ["2025-08-01", "REPAYMENT", 700, 500, "Instalment Recovered"],
    ])
    expect(L.totals.interestDue).toBe(1450)
    expect(L.rows[1].balance).toBe(100000)
  })

  it("loan with no transactions in the period: opening row only; no balance at all: no rows", () => {
    const a = buildLedger(loan([tx({ date: "2025-01-01", debit: 1000 })]), "2025-02-01", "2025-02-28")
    expect(a.rows.map((r) => [r.kind, r.balance, r.days, r.products])).toEqual([["OPENING", 1000, 28, 28000]])
    const b = buildLedger(loan([]), "2025-02-01", "2025-02-28")
    expect(b.rows).toEqual([])
    expect(b.notes.some((x) => x.startsWith("No transaction"))).toBe(true)
  })

  it("reconciles with the GL postings and flags a difference", () => {
    const txns = [tx({ date: "2025-06-14", debit: 850000 }), tx({ date: "2025-12-14", type: "REPAYMENT", principal: 121430, interest: 42500 })]
    expect(buildLedger(loan(txns, { gl: { debit: 850000, credit: 121430, interest: 42500 } }), "2025-06-01", "2025-12-31").reconciled).toBe(true)
    const bad = buildLedger(loan(txns, { gl: { debit: 850000, credit: 100000, interest: 42500 } }), "2025-06-01", "2025-12-31")
    expect(bad.reconciled).toBe(false)
    expect(bad.notes[0]).toContain("do not agree")
  })

  it("ignores duplicate rows", () => {
    const d = tx({ date: "2025-06-14", debit: 850000 })
    expect(buildLedger(loan([d, { ...d }]), "2025-06-01", "2025-06-30").totals.debit).toBe(850000)
  })
})

describe("interest due from the existing dues calculation", () => {
  const schedule = [
    { installment_no: 1, due_date: "2025-05-11", principal_amount: 45000, interest_amount: 4050, payment_status: "PAID", interest_charged: 4050 },
    { installment_no: 2, due_date: "2025-06-11", principal_amount: 45000, interest_amount: 3712.5, payment_status: "PENDING" },
    { installment_no: 3, due_date: "2025-07-11", principal_amount: 45000, interest_amount: 3375, payment_status: "PENDING" },
  ]
  const dues = computeLoanDues(schedule, { asOf: "2025-06-30", disbursementDate: "2025-04-11", annualRate: 9, penalRate: 2, penaltyGraceDays: 0, periodMonths: 1 })
  it("takes the instalments falling due in the period", () => {
    expect(interestDuesInPeriod(dues.installments, "2025-05-01", "2025-06-30")).toEqual([
      { installmentNo: 1, dueDate: "2025-05-11", amount: 4050 },
      { installmentNo: 2, dueDate: "2025-06-11", amount: 3713 }, // scheduled 3712.50, charged in whole rupees
    ])
    expect(interestDuesInPeriod(dues.installments, "2025-07-01", "2025-07-31")).toEqual([])
  })
})

describe("print and Excel", () => {
  const L = buildLedger(
    loan(
      [tx({ date: "2025-06-14", debit: 850000 }), tx({ date: "2025-12-14", type: "REPAYMENT", principal: 121430, interest: 42500 })],
      { interestDues: [{ installmentNo: 1, dueDate: "2025-12-14", amount: 42500 }] }
    ),
    "2025-06-01",
    "2025-12-14"
  )
  const data: Proforma9Data = {
    from: "2025-06-01",
    to: "2025-12-14",
    schemeName: "Long Term Loan",
    societyName: "No 245. Salem Primary Cooperative Agriculture & Rural Development Bank",
    generatedBy: "sldb00011",
    generatedOn: new Date(2026, 11, 10, 13, 45, 58),
    ledgers: [L],
    summary: summarise([L]),
  }

  it("prints the reference header, particulars, ledger and totals", () => {
    const html = buildProforma9Html(data)
    for (const s of [
      "size: A4 landscape",
      "Medium Term/Long Term Disbursement Cum Loan Ledger (Proforma 9)",
      "From Date : 01-06-2025",
      "To : 14-12-2025",
      "Long Term Loan",
      "Maximum Borrowing Power as on date of sanction:",
      "Name of village where land is situated:",
      "Mortgage Deed No. &amp; Date. (for LT Loan):",
      "Ledger:",
      "15,55,50,000.00",
      "8,50,000.00",
      "1,21,430.00",
      "42,500.00",
      "Generated On : 10-12-2026 13:45:58",
      "Generated By : sldb00011",
      "Page 1 of 1",
    ])
      expect(html).toContain(s)
    expect(html).not.toContain("Summary of loans")
  })

  it("repeats the ledger headings on continuation pages and keeps the Total with the last row", () => {
    const many = buildLedger(
      loan(Array.from({ length: 60 }, (_, i) => tx({ date: `2025-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, debit: 1000 }))),
      "2025-01-01",
      "2025-03-31"
    )
    const d = { ...data, ledgers: [many, L], summary: summarise([many, L]) }
    const pages = paginateProforma9(d, estimateProforma9Layout(d))
    expect(pages.length).toBeGreaterThan(3)
    const first = pages.filter((p) => p.kind === "loan" && p.loan === 0)
    expect(first.length).toBeGreaterThan(1)
    expect(first.slice(1).every((p) => p.kind === "loan" && !p.part)).toBe(true)
    expect(first.flatMap((p) => (p.kind === "loan" ? p.rows : []))).toEqual(many.rows.map((_, i) => i))
    const last = first[first.length - 1]
    expect(last.kind === "loan" && last.total && last.rows.length > 0).toBe(true)
    // the next loan starts on a new page with its particulars; the summary comes last
    const second = pages.find((p) => p.kind === "loan" && p.loan === 1)!
    expect(second.kind === "loan" && second.part).toBe(true)
    expect(pages[pages.length - 1].kind).toBe("summary")
    const html = buildProforma9Html(d)
    expect((html.match(/<thead>/g) ?? []).length).toBe(pages.length)
    expect(html).toContain(`Page ${pages.length} of ${pages.length}`)
    expect(html).toContain("Grand Total (2 loans)")
    expect(html.match(/Generated On/g)).toHaveLength(1)
    expect(proforma9FileTitle(d)).toBe("Proforma-9-MT-LT-Loan-Ledger-01-06-2025-to-14-12-2025")
    expect(proforma9FileTitle(data)).toBe("Proforma-9-MT-LT-Loan-Ledger-Loan-002113-01-06-2025-to-14-12-2025")
    // one member's loans: named by the membership number; a single loan keeps the loan number
    expect(proforma9FileTitle({ ...d, membershipNo: "1203/A" })).toBe("Proforma-9-MT-LT-Loan-Ledger-Member-1203-A-01-06-2025-to-14-12-2025")
    expect(proforma9FileTitle({ ...data, membershipNo: "1203" })).toBe("Proforma-9-MT-LT-Loan-Ledger-Loan-002113-01-06-2025-to-14-12-2025")
  })

  it("exports numbers and dates as cell types in the reference layout", () => {
    const x = buildProforma9Workbook(data)
    expect(x).toContain('x:Orientation="Landscape"')
    expect(x).toContain('<Data ss:Type="Number">155550000</Data>')
    expect(x).toContain('<Data ss:Type="Number">121430</Data>')
    expect(x).toContain('<Data ss:Type="DateTime">2025-06-14T00:00:00.000</Data>')
    expect(x).toContain('<Data ss:Type="Number">183</Data>')
    expect(x).toContain("Interest")
    expect(x).not.toMatch(/<Data ss:Type="String">[\d,]+\.\d\d<\/Data>/)
    expect(x).not.toContain("PageBreaks")
    const two = buildProforma9Workbook({ ...data, ledgers: [L, L], summary: summarise([L, L]) })
    expect(two).toContain("PageBreaks")
    expect(two).toContain("Grand Total (2 loans)")
  })

  it("prints and exports one page saying so when no loan has anything in the period", () => {
    const none: Proforma9Data = { ...data, ledgers: [], summary: summarise([]) }
    expect(paginateProforma9(none, estimateProforma9Layout(none))).toEqual([{ kind: "none", end: true }])
    const html = buildProforma9Html(none)
    expect(html.match(/<section class="sheet">/g)).toHaveLength(1)
    expect(html).toContain("No MT / LT loan has a balance, a transaction or interest due in this period.")
    expect(html).toContain("Page 1 of 1")
    expect(html).toContain("Generated By : sldb00011")
    expect(buildProforma9Workbook(none)).toContain("No MT / LT loan has a balance")
  })
})
