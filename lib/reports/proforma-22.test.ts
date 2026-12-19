import { describe, expect, it } from "vitest"
import { boxRows, buildRegister, creditToText, isMonthlyFrequency, type P22AccountInfo, type P22PaymentRow } from "./proforma-22"
import {
  buildProforma22Html,
  estimateProforma22Layout,
  paginateProforma22,
  type Proforma22Data,
  type Proforma22Layout,
} from "@/lib/print/proforma-22"
import { buildProforma22Workbook } from "./proforma-22-excel"

let seq = 0
const pay = (accountNo: string, date: string, amount: number, o: Partial<P22PaymentRow> = {}): P22PaymentRow => ({
  id: String(++seq),
  accountNo,
  date,
  amount,
  voucherType: "TRANSFER",
  voucherNo: String(seq),
  initials: "SK",
  savingsAccounts: ["000957"],
  glAmount: amount,
  seq,
  ...o,
})
const info = (accountNo: string, o: Partial<P22AccountInfo> = {}): P22AccountInfo => ({
  accountNo,
  depositorName: "Lakshmi Ramasamy Gounder",
  membershipNo: "1045",
  schemeId: "20004",
  schemeName: "FD Senior Monthly",
  maturityDate: "2028-11-10",
  firstTransferDate: "2026-12-10",
  ...o,
})

describe("buildRegister", () => {
  it("reference: one deposit, two monthly payments to SB, total 6,458.34", () => {
    const R = buildRegister([pay("004422", "2026-12-10", 3229.17), pay("004422", "2027-01-10", 3229.17)], [info("004422")])
    expect(R.accounts).toHaveLength(1)
    const a = R.accounts[0]
    expect([a.creditTo, a.savingsAccountNo, a.firstTransferDate, a.maturityDate]).toEqual(["Savings Account", "000957", "2026-12-10", "2028-11-10"])
    expect(a.payments.map((p) => [p.date, p.amount, p.initials])).toEqual([
      ["2026-12-10", 3229.17, "SK"],
      ["2027-01-10", 3229.17, "SK"],
    ])
    expect(a.total).toBe(6458.34)
    expect([R.totalInterestPaid, R.paymentCount, R.glTotal, R.reconciled]).toEqual([6458.34, 2, 6458.34, true])
    expect(R.notes).toEqual([])
  })

  it("several deposits and schemes: ordered by scheme, first payment, F.D. No.; grand total is the sum", () => {
    const R = buildRegister(
      [pay("12", "2026-11-10", 100.1), pay("3", "2026-11-10", 200.2), pay("7", "2026-11-05", 300.3), pay("9", "2026-11-01", 0.01)],
      [info("12"), info("3"), info("7"), info("9", { schemeName: "A Gen Monthly" })]
    )
    expect(R.accounts.map((a) => a.accountNo)).toEqual(["9", "7", "3", "12"])
    expect(R.totalInterestPaid).toBe(600.61)
  })

  it("same-date payments keep posting order; a duplicated row is counted once", () => {
    const p1 = pay("5", "2026-11-10", 50, { seq: 2 })
    const p2 = pay("5", "2026-11-10", 70, { seq: 1 })
    const R = buildRegister([p1, p2, { ...p1 }], [info("5")])
    expect(R.accounts[0].payments.map((p) => p.amount)).toEqual([70, 50])
    expect([R.totalInterestPaid, R.paymentCount]).toEqual([120, 2])
  })

  it("works in paise", () => {
    const rows = Array.from({ length: 10 }, (_, i) => pay("5", `2026-11-${String(i + 1).padStart(2, "0")}`, 0.1))
    expect(buildRegister(rows, [info("5")]).totalInterestPaid).toBe(1)
  })

  it("no payments: empty register, nil total", () => {
    const R = buildRegister([], [])
    expect([R.accounts.length, R.totalInterestPaid, R.reconciled]).toEqual([0, 0, true])
  })

  it("flags payments that do not match the Interest Payable ledger", () => {
    const R = buildRegister([pay("5", "2026-11-10", 100, { glAmount: 90 }), pay("5", "2026-11-11", 100, { glAmount: null })], [info("5")])
    expect(R.reconciled).toBe(false)
    expect(R.notes[0]).toContain("2 payments do not match the Interest Payable ledger")
    expect(R.notes[0]).toContain("register ₹200.00, ledger ₹90.00")
  })

  it("explains what was left out", () => {
    const R = buildRegister([], [], { pending: 1, rejected: 2, otherFrequency: 1, otherFrequencyAmount: 1500 })
    expect(R.notes).toEqual([
      "1 pending (not yet verified) and 2 rejected monthly interest payments are dated in this period and not included.",
      "1 passed interest payment of ₹1,500.00 in this period was made on deposits whose scheme does not pay interest monthly, so it is not in this register.",
    ])
  })

  it("credit to: savings, cash, or both", () => {
    expect(creditToText([{ voucherType: "TRANSFER", savingsAccounts: ["1"] }])).toBe("Savings Account")
    expect(creditToText([{ voucherType: "CASH", savingsAccounts: [] }])).toBe("Cash")
    expect(creditToText([{ voucherType: "TRANSFER", savingsAccounts: ["1"] }, { voucherType: "CASH", savingsAccounts: [] }])).toBe("Savings Account / Cash")
  })

  it("monthly frequency codes, current and legacy", () => {
    expect(["MONTHLY", "ON_MONTHLY", " on_monthly "].map(isMonthlyFrequency)).toEqual([true, true, true])
    expect(["QUARTERLY", "ON_QUARTERLY", "ON_MATURITY", "YEARLY", null].map(isMonthlyFrequency)).toEqual([false, false, false, false, false])
  })

  it("box rows as on the reference", () => {
    const a = buildRegister([pay("004422", "2026-12-10", 1)], [info("004422")]).accounts[0]
    expect(boxRows(a).map(([l1, v1, l2, v2]) => [l1, v1.text, l2, v2.text])).toEqual([
      ["Name of Depositor:", "Lakshmi Ramasamy Gounder", "Credit to:", "Savings Account"],
      ["Savings Account No.", "000957", "F.D. No.", "004422"],
      ["Date of Transfer:", "10-12-2026", "Maturity Date:", "10-11-2028"],
    ])
  })
})

// ── Print and Excel ──────────────────────────────────────────────────────────

function data(rows: P22PaymentRow[], infos: P22AccountInfo[], scheme: string | null = null): Proforma22Data {
  return {
    from: "2026-11-01",
    to: "2026-11-30",
    schemeName: "Fixed Deposit (Monthly Interest)",
    scheme,
    societyName: "Test Society & Bank",
    generatedBy: "tester",
    generatedOn: new Date(2026, 11, 10, 13, 45, 58),
    register: buildRegister(rows, infos),
  }
}
const REF = () => data([pay("004422", "2026-12-10", 3229.17), pay("004422", "2027-01-10", 3229.17)], [info("004422")])

describe("printed register", () => {
  it("has the reference's header, box, table, totals, notation and footer", () => {
    const html = buildProforma22Html(REF())
    for (const s of [
      "Test Society &amp; Bank",
      "Monthly Interest Payment Register (FD) (Proforma 22)",
      "From Date : 01-11-2026",
      "To : 30-11-2026",
      "Scheme :",
      "Fixed Deposit (Monthly Interest)",
      "Name of Depositor:",
      "Credit to:",
      "Savings Account No.",
      "F.D. No.",
      "Date of Transfer:",
      "Maturity Date:",
      "10-11-2028",
      "Record of Interest paid:",
      "Interest paid (Rs.)",
      "<th>1</th><th>2</th><th>3</th>",
      "3,229.17",
      "6,458.34",
      "Total Interest Paid",
      "FD receipt and FD ledger must carry a notation to indicate that interest on the FD is payable monthly.",
      "Generated On : 10-12-2026 13:45:58",
      "Generated By : tester",
      "Page 1 of 1",
      "size: A4 portrait",
    ]) expect(html).toContain(s)
  })

  it("Indian grouping with two decimals", () => {
    const html = buildProforma22Html(data([pay("5", "2026-11-10", 125000.75), pay("5", "2026-11-11", 1125000)], [info("5")]))
    expect(html).toContain("1,25,000.75")
    expect(html).toContain("12,50,000.75")
  })

  it("an empty period still prints the register with a nil total", () => {
    const html = buildProforma22Html(data([], []))
    expect(html).toContain("No monthly interest payment on fixed deposits was passed in this period.")
    expect(html).toContain("Page 1 of 1")
    expect(html).toMatch(/Total Interest Paid<\/td><td class="r">0\.00/)
  })

  it("scheme headings only when the register covers several schemes", () => {
    const rows = [pay("1", "2026-11-10", 1), pay("2", "2026-11-10", 1)]
    const infos = [info("1"), info("2", { schemeName: "Other Monthly" })]
    expect(buildProforma22Html(data(rows, infos))).toContain("Scheme : Other Monthly")
    expect(buildProforma22Html(data(rows, [info("1"), info("2")]))).not.toContain("Scheme : FD Senior")
  })

  it("long registers: every payment once, (contd.) headings, totals and closing on the last page", () => {
    const rows: P22PaymentRow[] = []
    const infos: P22AccountInfo[] = []
    for (let k = 1; k <= 12; k++) {
      infos.push(info(String(k)))
      for (let m = 1; m <= (k === 4 ? 60 : 6); m++) rows.push(pay(String(k), `2026-11-${String((m % 28) + 1).padStart(2, "0")}`, 1000 + k))
    }
    const html = buildProforma22Html(data(rows, infos))
    const pages = (html.match(/<section class="sheet">/g) ?? []).length
    expect(pages).toBeGreaterThan(2)
    expect(html).toContain(`Page ${pages} of ${pages}`)
    expect((html.match(/<tr class="pay">/g) ?? []).length).toBe(rows.length)
    expect(html).toContain("(contd.) – F.D. No. 4")
    // Every page that carries payments has the column headings
    for (const p of html.split('<section class="sheet">').slice(1).filter((x) => x.includes('<tr class="pay">'))) expect(p).toContain("Interest paid (Rs.)")
    expect(html.split('<section class="sheet">').at(-1)).toContain("Total Interest Paid")
  })

  it("pagination: a deposit's box never ends a page alone, Total stays with the last payment", () => {
    const d = data([pay("1", "2026-11-01", 1), pay("2", "2026-11-02", 1), pay("2", "2026-11-03", 1)], [info("1"), info("2")])
    const layout: Proforma22Layout = { bodyMm: 100, endMm: 30, accounts: [{ headMm: 40, contdMm: 15, lineMm: [5, 5] }, { headMm: 40, contdMm: 15, lineMm: [5, 5, 5] }] }
    const pages = paginateProforma22(d, layout)
    // account 1: 40 + 10 = 50; account 2 needs 6 + 40 + 5 → 101 > 98 → next page
    expect(pages.map((p) => p.segments.map((s) => [s.account, s.lines]))).toEqual([[[0, [0, 1]]], [[1, [0, 1, 2]]]])
    expect(pages.at(-1)!.end).toBe(true)
    expect(estimateProforma22Layout(d).accounts).toHaveLength(2)
  })
})

describe("Excel", () => {
  it("is well-formed, keeps amounts numeric with the Indian format, dates as dates, numbers as text", () => {
    const xml = buildProforma22Workbook(REF())
    expect(xml).toContain('<Data ss:Type="Number">3229.17</Data>')
    expect(xml).toContain('<Data ss:Type="Number">6458.34</Data>')
    expect(xml).not.toMatch(/Type="String">[\d,]+\.\d\d</)
    expect(xml).toContain("[&gt;=10000000]")
    expect(xml).toContain('<Data ss:Type="DateTime">2026-12-10T00:00:00.000</Data>')
    expect(xml).toContain('<Data ss:Type="DateTime">2028-11-10T00:00:00.000</Data>')
    expect(xml).toContain('<Data ss:Type="String">004422</Data>')
    expect(xml).toContain('<Data ss:Type="String">000957</Data>')
    expect(xml).toContain('ss:RefersTo="=\'Proforma 22\'!R1:R4"')
    expect(xml).toContain('x:Orientation="Portrait"')
    expect(xml).toContain("&amp;CPage &amp;P of &amp;N")
    expect(xml).toContain("Total Interest Paid")
    const open = (xml.match(/<Row[\s>/]/g) ?? []).length
    const close = (xml.match(/<\/Row>|<Row\/>|<Row [^>]*\/>/g) ?? []).length
    expect(open).toBe(close)
  })
})
