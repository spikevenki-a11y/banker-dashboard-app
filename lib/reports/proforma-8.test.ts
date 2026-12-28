import { describe, expect, it } from "vitest"
import {
  buildLoan,
  depositTypeLabel,
  disbursedText,
  hasActivity,
  parseSchemeParam,
  scopeOfLoanType,
  summariseLoans,
  type P8GoldBagInput,
  type P8LoanInput,
} from "./proforma-8"
import type { P9Txn } from "./proforma-9"
import { bagMarks } from "./proforma-24"
import {
  buildProforma8Html,
  estimateProforma8Layout,
  paginateProforma8,
  proforma8FileTitle,
  proforma8Sections,
  type Proforma8Data,
  type Proforma8Layout,
} from "@/lib/print/proforma-8"
import { buildProforma8Workbook } from "./proforma-8-excel"

let seq = 0
const tx = (date: string, type: "DISBURSEMENT" | "REPAYMENT", amount: number, o: Partial<P9Txn> = {}): P9Txn => {
  seq++
  return {
    id: String(seq),
    date,
    seq: `${date}T10:00:00.${String(seq).padStart(6, "0")}`,
    type,
    debit: type === "DISBURSEMENT" ? amount : 0,
    principal: type === "REPAYMENT" ? amount : 0,
    interest: 0,
    penal: 0,
    voucherNo: String(seq),
    voucherStatus: "COMPLETED",
    initials: "SK",
    ...o,
  }
}

const bag = (o: Partial<P8GoldBagInput> = {}): P8GoldBagInput => ({
  packetNo: "",
  form: "ORNAMENTS",
  karat: 22,
  numberOfItems: null,
  gross: 10,
  net: 9.5,
  value: 60000,
  appraiser: "R. Mani",
  appraisalDate: "2026-11-12",
  items: [],
  ...o,
})

const loan = (o: Partial<P8LoanInput> = {}): P8LoanInput => ({
  loanNo: "000318",
  schemeName: "FD Loan",
  scope: "ST",
  particulars: {
    loanNo: "000318",
    membershipNo: "023471",
    name: "Lakshmi Ramasamy Gounder",
    sanctionedAmount: 400000,
    shareCapital: 25000,
    borrowerCategory: "BC",
    maxBorrowingPower: 450000,
    sanctionDate: "2026-11-06",
    interestRate: 9.75,
    crop: "-",
    dueDate: "2028-11-10",
    photoId: null,
  },
  deposits: [],
  bags: [],
  status: "ACTIVE",
  lastRepayment: null,
  txns: [],
  interestDues: [],
  gl: null,
  ...o,
})

const NOV = ["2026-11-01", "2026-11-30"] as const
const P = (n: number) => Math.round(n * 100)

describe("Proforma 8 — scope", () => {
  it("covers Short Term and Gold / Jewel loan schemes only", () => {
    expect(scopeOfLoanType("Short Term")).toBe("ST")
    expect(scopeOfLoanType("SHORT_TERM")).toBe("ST")
    expect(scopeOfLoanType("Gold Loan")).toBe("GOLD")
    expect(scopeOfLoanType("Jewel Loan")).toBe("GOLD")
    expect(scopeOfLoanType("Medium Term")).toBeNull()
    expect(scopeOfLoanType("Long Term")).toBeNull()
    expect(scopeOfLoanType("")).toBeNull()
  })
  it("parses the scheme filter", () => {
    expect(parseSchemeParam(null)).toEqual({ kind: "ALL" })
    expect(parseSchemeParam("gold")).toEqual({ kind: "SCOPE", scope: "GOLD" })
    expect(parseSchemeParam("ST")).toEqual({ kind: "SCOPE", scope: "ST" })
    expect(parseSchemeParam("12")).toEqual({ kind: "SCHEME", schemeId: 12 })
    expect(parseSchemeParam("x; drop")).toBeNull()
  })
})

describe("Proforma 8 — ledger", () => {
  it("reference example: disbursed 4,00,000, part repayment 50,000 with interest 2,564 due and received", () => {
    const l = buildLoan(
      loan({ txns: [tx("2026-11-06", "DISBURSEMENT", 400000), tx("2026-11-30", "REPAYMENT", 50000, { interest: 2564 })], interestDues: [{ installmentNo: 1, dueDate: "2026-11-30", amount: 2564 }] }),
      ...NOV
    )
    expect(l.ledger.rows.map((r) => [r.date, r.particulars, r.debit, r.credit, r.balance, r.days, r.products, r.interestDue, r.interestRecd])).toEqual([
      ["2026-11-06", "FD Loan Disbursed", 400000, null, 400000, 24, 9600000, null, null],
      // the last balance runs to the end of the To Date (the MT/LT ledger's rule)
      ["2026-11-30", "Part Repayment", null, 50000, 350000, 1, 350000, 2564, 2564],
    ])
    expect(l.ledger.totals).toMatchObject({ debit: 400000, credit: 50000, interestDue: 2564, interestRecd: 2564, products: 9950000 })
    expect([l.ledger.opening, l.ledger.closing, l.ledger.reconciled]).toEqual([0, 350000, true])
  })

  it("names the disbursement after the scheme and the repayment that clears the loan", () => {
    expect(disbursedText("Jewel Loan")).toBe("Jewel Loan Disbursed")
    expect(disbursedText("Kisan Credit")).toBe("Loan Disbursed")
    const l = buildLoan(loan({ schemeName: "Jewel Loan", txns: [tx("2026-11-02", "DISBURSEMENT", 1000), tx("2026-11-20", "REPAYMENT", 1000, { penal: 12 })] }), ...NOV)
    expect(l.ledger.rows[1].particulars).toBe("Final Repayment (Penal Interest 12.00)")
  })

  it("keeps several transactions on one date in posting order with their running balance", () => {
    const l = buildLoan(
      loan({ txns: [tx("2026-11-05", "DISBURSEMENT", 50000), tx("2026-11-10", "REPAYMENT", 10000), tx("2026-11-10", "REPAYMENT", 5000), tx("2026-11-10", "DISBURSEMENT", 2000)] }),
      ...NOV
    )
    expect(l.ledger.rows.map((r) => [r.date, r.balance, r.days])).toEqual([
      ["2026-11-05", 50000, 5],
      ["2026-11-10", 40000, null],
      ["2026-11-10", 35000, null],
      ["2026-11-10", 37000, 21],
    ])
    expect(l.ledger.closing).toBe(37000)
    expect(P(l.ledger.opening) + P(l.ledger.totals.debit) - P(l.ledger.totals.credit)).toBe(P(l.ledger.closing))
  })

  it("shows interest due without a collection on a row of its own, apart from interest received", () => {
    const l = buildLoan(
      loan({
        txns: [tx("2026-10-01", "DISBURSEMENT", 100000), tx("2026-11-25", "REPAYMENT", 0, { interest: 500 })],
        interestDues: [{ installmentNo: 1, dueDate: "2026-11-15", amount: 820 }],
      }),
      ...NOV
    )
    expect(l.ledger.rows.map((r) => [r.kind, r.date, r.interestDue, r.interestRecd])).toEqual([
      ["OPENING", "2026-11-01", null, null],
      ["INTEREST_DUE", "2026-11-15", 820, null],
      ["REPAYMENT", "2026-11-25", null, 500],
    ])
    expect([l.ledger.totals.interestDue, l.ledger.totals.interestRecd]).toEqual([820, 500])
  })

  it("carries the balance through a period with no transactions; the opening is worked out from passed history", () => {
    const l = buildLoan(loan({ txns: [tx("2026-09-01", "DISBURSEMENT", 80000), tx("2026-10-01", "REPAYMENT", 30000)] }), ...NOV)
    expect(l.ledger.rows.map((r) => [r.particulars, r.balance, r.days, r.products])).toEqual([["Opening Balance", 50000, 30, 1500000]])
    expect([l.ledger.opening, l.ledger.closing, l.ledger.totals.debit, l.ledger.totals.credit]).toEqual([50000, 50000, 0, 0])
    expect(hasActivity(l)).toBe(true)
    // nothing before or in the period: nothing to show in an all-loans run
    expect(hasActivity(buildLoan(loan({ txns: [tx("2026-12-05", "DISBURSEMENT", 1000)] }), ...NOV))).toBe(false)
  })

  it("leaves out pending, rejected and voucher-less transactions and says so", () => {
    const l = buildLoan(
      loan({
        txns: [
          tx("2026-11-02", "DISBURSEMENT", 10000),
          tx("2026-11-03", "REPAYMENT", 2000, { voucherStatus: "PENDING" }),
          tx("2026-11-04", "REPAYMENT", 3000, { voucherStatus: "REJECTED" }),
          tx("2026-11-05", "REPAYMENT", 4000, { voucherStatus: null }),
        ],
      }),
      ...NOV
    )
    expect(l.ledger.rows).toHaveLength(1)
    expect(l.ledger.closing).toBe(10000)
    expect(l.ledger.excluded.map((e) => e.reason)).toEqual(["PENDING", "REJECTED", "NO_VOUCHER"])
    expect(l.notes.join(" ")).toMatch(/awaiting voucher verification/)
    expect(l.notes.join(" ")).toMatch(/rejected in Verify Vouchers/)
  })
})

describe("Proforma 8 — gold security", () => {
  const lodged = tx("2026-11-06", "DISBURSEMENT", 150000)

  it("counts each gold security as a bag, marked by the CAS convention, with items and exact weights", () => {
    expect(bagMarks("023574", 3)).toEqual(["023574 1/3", "023574 2/3", "023574 3/3"])
    const l = buildLoan(
      loan({
        scope: "GOLD",
        schemeName: "Jewel Loan",
        txns: [lodged],
        bags: [
          bag({ packetNo: "P12", gross: 20.105, net: 19.1, value: 120000.5, items: [{ name: "Gold Bangles", karat: 22, pieces: 2, gross: 20.105, net: 19.1 }] }),
          bag({ packetNo: "P13", gross: 10.2, net: 9.9, value: 62000.25, numberOfItems: 1, items: [] , karat: 18, form: "COIN" }),
        ],
      }),
      ...NOV
    )
    const g = l.gold!
    expect(g.bags).toBe(2)
    expect(g.marks).toEqual(["000318 1/2", "000318 2/2"])
    expect(g.packets).toEqual(["P12", "P13"])
    expect(g.lines).toEqual([
      { sno: 1, particulars: "Gold Bangles 22 Ct (Bag 1/2)", nos: 2 },
      { sno: 2, particulars: "Coin 18 Ct (Bag 2/2)", nos: 1 },
    ])
    expect(g.totalItems).toBe(3)
    // grams added in milligrams: 20.105 + 10.2 is exactly 30.305
    expect([g.gross, g.net, g.value]).toEqual([30.305, 29, 182000.75])
    expect([g.lodged, g.released]).toEqual(["2026-11-06", null])
    expect(g.verifiedBy).toEqual([{ date: "2026-11-12", name: "R. Mani" }])
    // money and weight never mix in the totals
    const s = summariseLoans([l])
    expect([s.goldBags, s.goldItems, s.goldGross, s.goldNet, s.debit]).toEqual([2, 3, 30.305, 29, 150000])
  })

  it("releases the gold with the passed collection that closed the loan, on or before the To Date", () => {
    const closing = { date: "2026-11-28", seq: "z", voucherNo: "9", voucherStatus: "COMPLETED" }
    const base = { scope: "GOLD" as const, txns: [lodged], bags: [bag()] }
    expect(buildLoan(loan({ ...base, status: "CLOSED", lastRepayment: closing }), ...NOV).gold!.released).toBe("2026-11-28")
    // closed after the To Date: still in the safe on it
    expect(buildLoan(loan({ ...base, status: "CLOSED", lastRepayment: { ...closing, date: "2026-12-03" } }), ...NOV).gold!.released).toBeNull()
    // the closing collection's voucher is not passed: not released
    expect(buildLoan(loan({ ...base, status: "CLOSED", lastRepayment: { ...closing, voucherStatus: "PENDING" } }), ...NOV).gold!.released).toBeNull()
    // a part repayment of an open loan releases nothing (no partial release of gold)
    expect(buildLoan(loan({ ...base, status: "ACTIVE", lastRepayment: closing }), ...NOV).gold!.released).toBeNull()
  })

  it("does not show gold as lodged before the disbursement voucher is passed", () => {
    const l = buildLoan(loan({ scope: "GOLD", txns: [tx("2026-11-06", "DISBURSEMENT", 1000, { voucherStatus: "PENDING" })], bags: [bag()] }), ...NOV)
    expect(l.gold!.lodged).toBeNull()
    expect(l.notes.join(" ")).toMatch(/not shown as lodged/)
  })

  it("reports records that do not agree, and a jewel loan without gold", () => {
    const l = buildLoan(loan({ scope: "GOLD", txns: [lodged], bags: [bag({ numberOfItems: 4, items: [{ name: "Chain", karat: 22, pieces: 3, gross: 10, net: 9.5 }] })] }), ...NOV)
    expect(l.gold!.totalItems).toBe(3)
    expect(l.notes.join(" ")).toMatch(/4 item\(s\) are recorded for the bag but its ornaments add up to 3/)
    expect(buildLoan(loan({ scope: "GOLD", txns: [lodged] }), ...NOV).notes.join(" ")).toMatch(/No gold security/)
    expect(buildLoan(loan({ txns: [lodged] }), ...NOV).gold).toBeNull()
  })
})

describe("Proforma 8 — deposits and summary", () => {
  it("labels the deposit pledged", () => {
    expect(depositTypeLabel("FD")).toBe("Fixed Deposit")
    expect(depositTypeLabel("post_office_savings")).toBe("Post Office Savings")
  })
  it("totals the loans: debit, credit, interest due / received, opening and closing", () => {
    const a = buildLoan(loan({ loanNo: "1", txns: [tx("2026-10-01", "DISBURSEMENT", 1000), tx("2026-11-10", "REPAYMENT", 100, { interest: 7 })], interestDues: [{ installmentNo: 1, dueDate: "2026-11-10", amount: 9 }] }), ...NOV)
    const b = buildLoan(loan({ loanNo: "2", txns: [tx("2026-11-05", "DISBURSEMENT", 2500.55)] }), ...NOV)
    const s = summariseLoans([a, b])
    expect(s).toMatchObject({ loans: 2, debit: 2500.55, credit: 100, interestDue: 9, interestRecd: 7, opening: 1000, closing: 3400.55 })
    expect(P(s.opening) + P(s.debit) - P(s.credit)).toBe(P(s.closing))
  })
})

// ── Printed and Excel ────────────────────────────────────────────────────────

function data(n: number, rowsPerLoan: number): Proforma8Data {
  const loans = Array.from({ length: n }, (_, k) => {
    const txns = [tx("2026-04-01", "DISBURSEMENT", 100000)]
    for (let i = 0; i < rowsPerLoan; i++) txns.push(tx(`2026-${String(4 + Math.floor(i / 28)).padStart(2, "0")}-${String(2 + (i % 27)).padStart(2, "0")}`, "REPAYMENT", 100, { interest: 5 }))
    return buildLoan(loan({ loanNo: String(100 + k), scope: k % 2 ? "GOLD" : "ST", txns, bags: k % 2 ? [bag({ items: [{ name: "Ring", karat: 22, pieces: 1, gross: 4, net: 3.8 }] }), bag()] : [] }), "2026-04-01", "2026-09-30")
  })
  return { from: "2026-04-01", to: "2026-09-30", schemeName: "Short Term Loan / Jewel Loan", societyName: "Test Society", generatedBy: "tester", generatedOn: new Date(2026, 11, 10, 13, 45, 58), loans, summary: summariseLoans(loans) }
}

describe("Proforma 8 — printed sheet", () => {
  it("has the reference's header, blocks, column numbers, zero totals for unrecorded items and page footers", () => {
    const html = buildProforma8Html(data(1, 1))
    for (const s of [
      "Short Term Loan Ledger (Proforma 8)", "From Date : 01-04-2026", "To : 30-09-2026", "M.No.:", "Loan No.:", "Maximum Borrowing Power on date of sanction:",
      "Share Capital:", "Borrower Category:", "Deposit particulars (For Loan against Deposit):", "DPN No.:", "For Produce Pledge:", "Released*",
      "Stocks on Hand", "For Gold Loans:", "Details of Gold Jewels pledged", "JEWELGOLDS VERIFIED BY", "No. and Date of Entry in Gold Stock Register",
      "Particulars of Loan Disbursed (in case of crop loans):", "Micro nutrients", "Generated On : 10-12-2026 13:45:58",
    ]) expect(html).toContain(s)
    // produce totals: bags | weight | value, separately; crop totals as amounts
    expect(html).toContain('<td class="r">0</td><td class="r">0</td><td class="r">0.00</td>')
    expect(html.match(/<td class="r">0\.00<\/td>/g)!.length).toBeGreaterThanOrEqual(3 + 7)
    const pages = html.split('<section class="sheet">').length - 1
    for (let p = 1; p <= pages; p++) expect(html).toContain(`Page ${p} of ${pages}`)
  })

  it("starts each loan and its crop / ledger part on a new page, repeats headings, places every row once", () => {
    const d = data(3, 70)
    const sections = proforma8Sections(d)
    const html = buildProforma8Html(d)
    const pages = html.split('<section class="sheet">').length - 1
    const ledgerHeads = html.split("<th rowspan=\"2\">Products</th>").length - 1
    const ledgerPages = paginateProforma8(sections, estimateProforma8Layout(d)).filter((p) => p.segments.some((g) => { const s = sections[g.section]; return s.kind === "table" && s.title === "" })).length
    expect(ledgerHeads).toBe(ledgerPages)
    expect(pages).toBeGreaterThan(6)
    // the ledger runs over several pages and its column headings repeat on each
    expect(ledgerHeads).toBeGreaterThan(3)
    expect(html).toContain("Summary of loans:")
    expect(html.match(/Generated On :/g)).toHaveLength(1)
  })

  it("never puts more on a page than fits and never starts a page with a Total, at any page height", () => {
    const d = data(2, 40)
    const sections = proforma8Sections(d)
    const base = estimateProforma8Layout(d)
    for (let bodyMm = 120; bodyMm <= 190; bodyMm += 0.5) {
      const layout: Proforma8Layout = { ...base, bodyMm }
      const pages = paginateProforma8(sections, layout)
      sections.forEach((s, si) => {
        // every row exactly once, in order
        if (s.kind === "table") expect(pages.flatMap((p) => p.segments.filter((g) => g.section === si).flatMap((g) => g.rows))).toEqual(s.rows.map((_, i) => i))
        else expect(pages.flatMap((p) => p.segments.filter((g) => g.section === si))).toHaveLength(1)
      })
      for (const p of pages) {
        for (const g of p.segments) {
          const s = sections[g.section]
          if (s.kind !== "table" || !g.rows.length) continue
          const totals = new Set(s.rows.map((r, i) => (r.includes('class="tot"') ? i : -1)).filter((i) => i >= 0))
          expect(g.rows.every((i) => totals.has(i)), `bodyMm ${bodyMm}`).toBe(false)
        }
        const used = p.segments.reduce((x, g, k) => {
          const L = layout.sections[g.section]
          const h = sections[g.section].kind === "block" ? L.mm : L.titleMm + L.headMm + g.rows.reduce((y, i) => y + L.rowMm[i], 0)
          return x + (k ? 1.5 : 0) + h
        }, 0) + (p.end ? layout.endMm : 0)
        expect(used, `bodyMm ${bodyMm}`).toBeLessThanOrEqual(bodyMm - 1.5 + 0.001)
      }
    }
  })
})

describe("Proforma 8 — Excel", () => {
  it("is balanced, keeps amounts, weights, counts and dates as real cells, with page titles and footer", () => {
    const d = data(2, 3)
    const xml = buildProforma8Workbook(d)
    expect(xml).toContain('<Data ss:Type="Number">100000</Data>')
    expect(xml).toContain('<Data ss:Type="DateTime">2026-04-01T00:00:00.000</Data>')
    expect(xml).not.toMatch(/Type="String">[\d,]+\.\d\d</)
    // the one gold loan: 2 bags of 10 g gross / 9.5 g net each — weights and counts in their own cells
    expect(xml).toContain('ss:StyleID="wt"><Data ss:Type="Number">20</Data>')
    expect(xml).toContain('ss:StyleID="totW"><Data ss:Type="Number">19</Data>')
    expect(xml).toContain('ss:StyleID="kN" ss:MergeAcross="2"><Data ss:Type="Number">2</Data>')
    expect(xml).toContain("[&gt;=10000000]")
    expect(xml).toContain('ss:RefersTo="=\'Proforma 8\'!R1:R4"')
    expect(xml).toContain('x:Orientation="Landscape"')
    expect(xml).toContain("&amp;CPage &amp;P of &amp;N")
    expect(xml).toContain('<Data ss:Type="String">023471</Data>')
    const open = (xml.match(/<Row[\s>/]/g) ?? []).length
    const close = (xml.match(/<\/Row>|<Row\/>|<Row [^>]*\/>/g) ?? []).length
    expect(open).toBe(close)
    expect((xml.match(/<Cell/g) ?? []).length).toBe((xml.match(/<\/Cell>|<Cell [^>]*\/>/g) ?? []).length)
  })
})

describe("Proforma 8 — file name", () => {
  const one = buildLoan(loan({ txns: [tx("2026-11-02", "DISBURSEMENT", 1000)] }), ...NOV)
  const two = [one, { ...one, loanNo: "991" }]
  const base = { from: "2026-11-01", to: "2026-11-30" }

  it("names a whole run by its period", () => {
    expect(proforma8FileTitle({ ...base, loans: two })).toBe("Proforma-8-Short-Term-Loan-Ledger-01-11-2026-to-30-11-2026")
    expect(proforma8FileTitle({ ...base, loans: two, membershipNo: null })).toBe("Proforma-8-Short-Term-Loan-Ledger-01-11-2026-to-30-11-2026")
  })

  it("names one member's loans by the membership number, and one loan by the loan number", () => {
    expect(proforma8FileTitle({ ...base, loans: two, membershipNo: "1203/A" })).toBe("Proforma-8-Short-Term-Loan-Ledger-Member-1203-A-01-11-2026-to-30-11-2026")
    expect(proforma8FileTitle({ ...base, loans: [one], membershipNo: "1203" })).toBe(`Proforma-8-Short-Term-Loan-Ledger-Loan-${one.loanNo}-01-11-2026-to-30-11-2026`)
  })
})
