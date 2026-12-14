import { describe, expect, it } from "vitest"
import { asOnDateFor, buildRegister, loanTypeOf, typeFilterKey, typeOfLoanText, type P26Loan, type P26Txn } from "./proforma-26"
import {
  P26_DECLARATION,
  P26_FOOTNOTE,
  P26_NIL,
  P26_TITLE,
  buildProforma26Html,
  estimateProforma26Layout,
  paginateProforma26,
  registerRowsHtml,
  type Proforma26Data,
} from "@/lib/print/proforma-26"
import { buildProforma26Workbook } from "./proforma-26-excel"

let seq = 0
const tx = (type: P26Txn["type"], date: string, amount: number, voucherStatus: string | null = "COMPLETED"): P26Txn => ({
  type,
  date,
  seq: String(++seq).padStart(6, "0"),
  voucherNo: voucherStatus === null ? "10" : String(seq),
  voucherStatus,
  debit: type === "DISBURSEMENT" ? amount : 0,
  principal: type === "REPAYMENT" ? amount : 0,
})
const loan = (loanNo: string, loanType: string, schemeName: string, txns: P26Txn[], extra: Partial<P26Loan> = {}): P26Loan => ({
  loanNo,
  membershipNo: extra.membershipNo ?? `0${loanNo}`,
  borrower: `Borrower ${loanNo}`,
  schemeId: 1,
  schemeName,
  loanType,
  txns,
  currentOutstanding: null,
  laterActivity: false,
  ...extra,
})
const AS_ON = "2026-03-31"
const data = (register: ReturnType<typeof buildRegister>): Proforma26Data => ({
  from: "2026-11-01",
  to: "2026-11-30",
  asOn: register.asOn,
  schemeName: "Long Term Loan",
  societyName: "Test Society",
  generatedBy: "tester",
  generatedOn: new Date(2026, 11, 10, 13, 45, 58),
  register,
})

describe("Proforma 26 — dates and loan types", () => {
  it("takes the 31 March on or before the To Date as the As on date", () => {
    expect(asOnDateFor("2026-11-30")).toBe("2026-03-31")
    expect(asOnDateFor("2026-03-31")).toBe("2026-03-31")
    expect(asOnDateFor("2026-03-30")).toBe("2025-03-31")
    expect(asOnDateFor("2027-01-15")).toBe("2026-03-31")
  })

  it("labels the loan type from the scheme configuration", () => {
    expect(typeOfLoanText("Long Term", "Tractor")).toBe("LT - Tractor")
    expect(typeOfLoanText("Medium Term", "Marriage Loan")).toBe("MT - Marriage Loan")
    expect(typeOfLoanText("Short Term", "FD Loan")).toBe("ST - FD Loan")
    expect(typeOfLoanText("GOLD_LOAN", "JEWEL LOAN")).toBe("Gold Loan - JEWEL LOAN")
    expect(typeOfLoanText("OTHER LOAN", "LOAN AGAINST DEPOSITS")).toBe("Other Loan - LOAN AGAINST DEPOSITS")
    expect(loanTypeOf("").label).toBe("Loan type not configured")
    expect(typeFilterKey("GOLD LOAN")).toBe("GOLD")
    expect(typeFilterKey("OTHER LOAN")).toBe("OTHER")
  })
})

describe("Proforma 26 — register", () => {
  it("reproduces the reference figures: principal outstanding, not the sanctioned or disbursed amount", () => {
    const g = buildRegister(
      [
        loan("002113", "Long Term", "Tractor", [tx("DISBURSEMENT", "2024-06-10", 850000), tx("REPAYMENT", "2025-06-10", 121430)], { membershipNo: "023456" }),
        loan("001876", "Long Term", "Power Tiller", [tx("DISBURSEMENT", "2025-01-05", 192000)], { membershipNo: "024102" }),
        loan("000318", "Short Term", "FD Loan", [tx("DISBURSEMENT", "2026-02-01", 350000)], { membershipNo: "023471" }),
      ],
      AS_ON
    )
    expect(g.groups.map((x) => [x.key, x.total])).toEqual([["LT", 920570], ["ST", 350000]])
    expect(g.groups.flatMap((x) => x.rows.map((r) => [r.sno, r.membershipNo, r.loanNo, r.typeOfLoan, r.outstanding]))).toEqual([
      [1, "023456", "002113", "LT - Tractor", 728570],
      [2, "024102", "001876", "LT - Power Tiller", 192000],
      [3, "023471", "000318", "ST - FD Loan", 350000],
    ])
    expect(g.total).toBe(1270570)
    expect(g.reconciled).toBe(true)
  })

  it("counts only passed vouchers and migrated history; pending and rejected are reported, not counted", () => {
    const g = buildRegister(
      [
        loan("1", "Medium Term", "Marriage Loan", [
          tx("DISBURSEMENT", "2025-05-01", 100000),
          tx("REPAYMENT", "2025-08-01", 10000, "PENDING"),
          tx("REPAYMENT", "2025-09-01", 5000, "REJECTED"),
          tx("REPAYMENT", "2025-10-01", 20000.55),
        ]),
        loan("2", "Medium Term", "Marriage Loan", [tx("DISBURSEMENT", "2025-05-01", 50000, "REJECTED")]),
        loan("3", "OTHER LOAN", "LOAN AGAINST DEPOSITS", [tx("DISBURSEMENT", "2023-01-01", 40000, null)]),
      ],
      AS_ON
    )
    const rows = g.groups.flatMap((x) => x.rows)
    expect(rows.map((r) => [r.loanNo, r.outstanding, r.migrated])).toEqual([
      ["1", 79999.45, false],
      ["3", 40000, true],
    ])
    expect(g.excluded.map((e) => [e.loanNo, e.reason, e.amount])).toEqual([
      ["2", "REJECTED", 50000],
      ["1", "PENDING", 10000],
      ["1", "REJECTED", 5000],
    ])
    expect(g.migratedLoans).toBe(1)
    expect(g.total).toBe(119999.45)
  })

  it("leaves out loans repaid by the As on date and ignores transactions after it", () => {
    const g = buildRegister(
      [
        loan("10", "Long Term", "Tractor", [tx("DISBURSEMENT", "2024-04-01", 30000), tx("REPAYMENT", "2026-03-31", 30000)]),
        loan("11", "Long Term", "Tractor", [tx("DISBURSEMENT", "2026-03-31", 1000), tx("REPAYMENT", "2026-04-01", 1000)], { laterActivity: true }),
        loan("12", "Long Term", "Tractor", [tx("DISBURSEMENT", "2026-04-01", 9000)]),
      ],
      AS_ON
    )
    expect(g.groups.flatMap((x) => x.rows).map((r) => [r.loanNo, r.outstanding])).toEqual([["11", 1000]])
    expect(g.count).toBe(1)
  })

  it("lists a loan once, keeps a borrower's loans apart, and groups LT, MT, ST, Gold, other with subtotals", () => {
    const d = [tx("DISBURSEMENT", "2025-04-01", 1000)]
    const g = buildRegister(
      [
        loan("5", "OTHER LOAN", "LAD", d, { membershipNo: "7" }),
        loan("4", "GOLD LOAN", "Jewel", d, { membershipNo: "7" }),
        loan("3", "Short Term", "Crop", d, { membershipNo: "7" }),
        loan("2", "Medium Term", "Dairy", d, { membershipNo: "7" }),
        loan("1", "Long Term", "Tractor", d, { membershipNo: "7" }),
        loan("1", "Long Term", "Tractor", d, { membershipNo: "7" }),
        loan("6", "Long Term", "Tractor", d, { membershipNo: "10" }),
        loan("7", "Long Term", "Tractor", d, { membershipNo: "9" }),
      ],
      AS_ON
    )
    expect(g.groups.map((x) => x.label)).toEqual(["Long Term Loan", "Medium Term Loan", "Short Term Loan", "Gold Loan", "Other Loan"])
    expect(g.groups[0].rows.map((r) => r.loanNo)).toEqual(["1", "7", "6"])
    expect(g.groups.map((x) => x.total)).toEqual([3000, 1000, 1000, 1000, 1000])
    expect(g.total).toBe(7000)
    expect(g.count).toBe(7)
    expect(g.groups.flatMap((x) => x.rows).map((r) => r.sno)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it("reports credit balances and ledger / loan master differences", () => {
    const g = buildRegister(
      [
        loan("20", "Long Term", "Tractor", [tx("DISBURSEMENT", "2025-04-01", 1000), tx("REPAYMENT", "2025-05-01", 1200)], { currentOutstanding: -200 }),
        loan("21", "Long Term", "Tractor", [tx("DISBURSEMENT", "2025-04-01", 5000)], { currentOutstanding: 4000 }),
        loan("22", "Long Term", "Tractor", [tx("DISBURSEMENT", "2025-04-01", 5000)], { currentOutstanding: 4000, laterActivity: true }),
        loan("23", "Long Term", "Tractor", [tx("DISBURSEMENT", "2025-04-01", 5000)], { currentOutstanding: 5000 }),
      ],
      AS_ON
    )
    expect(g.credit).toEqual([{ loanNo: "20", balance: -200 }])
    expect(g.mismatch).toEqual([{ loanNo: "21", ledger: 5000, master: 4000 }])
    expect(g.notes.join(" ")).toMatch(/credit balance/)
    expect(g.notes.join(" ")).toMatch(/differs from the loan master/)
    expect(g.notes[0]).toMatch(/no acknowledgement-of-debt records/)
  })

  it("keeps paise exact when adding many amounts", () => {
    const loans = Array.from({ length: 300 }, (_, i) => loan(String(i + 1), "Medium Term", "X", [tx("DISBURSEMENT", "2025-04-01", 0.1), tx("DISBURSEMENT", "2025-04-02", 0.2)]))
    const g = buildRegister(loans, AS_ON)
    expect(g.total).toBe(90)
    expect(g.reconciled).toBe(true)
  })
})

describe("Proforma 26 — print and Excel", () => {
  const reference = () =>
    buildRegister(
      [
        loan("002113", "Long Term", "Tractor", [tx("DISBURSEMENT", "2024-06-10", 850000), tx("REPAYMENT", "2025-06-10", 121430)], { membershipNo: "023456" }),
        loan("001876", "Long Term", "Power Tiller", [tx("DISBURSEMENT", "2025-01-05", 192000)], { membershipNo: "024102" }),
      ],
      AS_ON
    )

  it("prints the reference texts, amounts in the Indian format and the page count", () => {
    const html = buildProforma26Html(data(reference()))
    for (const t of [P26_TITLE, P26_DECLARATION, P26_FOOTNOTE, "As on date:", "31-03-2026", "From Date : 01-11-2026", "To : 30-11-2026", "7,28,570.00", "9,20,570.00", "Generated On : 10-12-2026 13:45:58", "Generated By : tester", "Page 1 of 1"]) {
      expect(html).toContain(t)
    }
    expect(html).not.toContain("Total - ")
  })

  it("prints a nil line for an empty register and breaks long registers into pages with the Total on the last", () => {
    const empty = data(buildRegister([], AS_ON))
    expect(buildProforma26Html(empty)).toContain(P26_NIL)
    expect(buildProforma26Html(empty)).toContain("0.00")

    const many = data(buildRegister(Array.from({ length: 70 }, (_, i) => loan(String(i + 1), i % 2 ? "Long Term" : "Short Term", "X", [tx("DISBURSEMENT", "2025-04-01", 100)])), AS_ON))
    const pages = paginateProforma26(many, estimateProforma26Layout(many))
    expect(pages.length).toBeGreaterThan(1)
    expect(pages.flat()).toEqual(registerRowsHtml(many).map((_, i) => i))
    const html = buildProforma26Html(many)
    expect(html).toContain(`Page ${pages.length} of ${pages.length}`)
    expect(html).toContain("Total - Long Term Loan")
    expect(html.match(/class="tot"/g)?.length).toBe(1)
  })

  it("keeps amounts numeric in Excel and the reference cell layout", () => {
    const x = buildProforma26Workbook(data(reference()))
    expect(x).toContain('<Data ss:Type="Number">728570</Data>')
    expect(x).toContain('<Data ss:Type="Number">920570</Data>')
    expect(x).not.toMatch(/Type="String">[\d,]+\.\d\d</)
    expect(x).toContain('<Data ss:Type="String">023456</Data>')
    expect(x).toContain('<Data ss:Type="DateTime">2026-03-31T00:00:00.000</Data>')
    expect(x).toContain("[&gt;=10000000]")
    expect(x).toContain("R1:R11")
  })
})
