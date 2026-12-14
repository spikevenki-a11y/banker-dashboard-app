import { describe, expect, it } from "vitest"
import { buildRegister, depositTypeOfCategory, periodLabel, schemeText, type P25AccountRow, type P25Closure } from "./proforma-25"
import { buildProforma25Html, paginateProforma25, registerLines, type Proforma25Data, type Proforma25Layout } from "@/lib/print/proforma-25"
import { buildProforma25Workbook } from "./proforma-25-excel"

const acct = (over: Partial<P25AccountRow> & { accountNo: string }): P25AccountRow => ({
  membershipNo: "1",
  depositorName: "Member",
  schemeName: "Scheme",
  categoryCode: "TD_NON_CUMULATIVE",
  accountStatus: 1,
  openDate: "2025-11-12",
  maturityDate: "2026-11-12",
  maturityAmount: 80150,
  clearBalance: 75000,
  interestDue: 0,
  interestPaidBeforeMaturity: 0,
  closeDate: null,
  closures: [],
  ...over,
})
const closure = (over: Partial<P25Closure>): P25Closure => ({
  id: Math.random().toString(36),
  status: "COMPLETED",
  date: "2026-11-12",
  batchId: "1",
  voucherNo: "1",
  glPaid: 80150,
  debitAmount: 75000,
  ...over,
})

describe("deposit type", () => {
  it("comes from the scheme category, not the name", () => {
    expect(depositTypeOfCategory("TD_NON_CUMULATIVE")).toBe("TERM")
    expect(depositTypeOfCategory("LOCKER")).toBe("TERM")
    expect(depositTypeOfCategory("RECURRING")).toBe("RECURRING")
    expect(depositTypeOfCategory("TD_CUMULATIVE")).toBe("REINVESTMENT")
    expect(depositTypeOfCategory(null)).toBeNull()
    expect(depositTypeOfCategory("Fixed Deposit Cumulative")).toBeNull()
  })
})

describe("buildRegister", () => {
  it("reproduces the reference: paid, paid, unpaid", () => {
    const R = buildRegister([
      acct({ accountNo: "000874", openDate: "2023-11-12", maturityDate: "2026-11-12", maturityAmount: 80150, closures: [closure({ glPaid: 80150 })] }),
      acct({ accountNo: "002210", openDate: "2025-11-20", maturityDate: "2026-11-20", maturityAmount: 270000, closures: [closure({ date: "2026-11-20", batchId: "2", glPaid: 270000 })] }),
      acct({ accountNo: "002315", openDate: "2025-12-05", maturityDate: "2026-11-28", maturityAmount: 108000 }),
    ])
    const term = R.groups[0]
    expect(term.rows.map((r) => [r.accountNo, r.payable, r.paid, r.balance, r.status])).toEqual([
      ["000874", 80150, 80150, 0, "PAID"],
      ["002210", 270000, 270000, 0, "PAID"],
      ["002315", 108000, null, 108000, "UNPAID"],
    ])
    expect(R.total).toEqual({ payable: 458150, paid: 350150, balance: 108000, count: 3 })
    expect(R.reconciled).toBe(true)
    expect(R.counts).toEqual({ paid: 2, partlyPaid: 0, unpaid: 1, excess: 0 })
  })

  it("groups by type with subtotals that add up to the grand total", () => {
    const R = buildRegister([
      acct({ accountNo: "1", maturityAmount: 1000.55 }),
      acct({ accountNo: "2", categoryCode: "RECURRING", maturityAmount: 2000.1, closures: [closure({ glPaid: 2000.1 })] }),
      acct({ accountNo: "3", categoryCode: "TD_CUMULATIVE", maturityAmount: 3000.35, closures: [closure({ glPaid: 1000 })] }),
      acct({ accountNo: "4", categoryCode: "LOCKER", maturityAmount: 10 }),
    ])
    expect(R.groups.map((g) => [g.key, g.rows.map((r) => r.accountNo)])).toEqual([["TERM", ["1", "4"]], ["RECURRING", ["2"]], ["REINVESTMENT", ["3"]]])
    expect(R.groups.map((g) => g.subtotal)).toEqual([
      { payable: 1010.55, paid: 0, balance: 1010.55, count: 2 },
      { payable: 2000.1, paid: 2000.1, balance: 0, count: 1 },
      { payable: 3000.35, paid: 1000, balance: 2000.35, count: 1 },
    ])
    expect(R.total).toEqual({ payable: 6011, paid: 3000.1, balance: 3010.9, count: 4 })
    expect(R.reconciled).toBe(true)
    expect(R.groups[2].rows[0].status).toBe("PARTLY_PAID")
  })

  it("limits to the chosen deposit type", () => {
    const R = buildRegister([acct({ accountNo: "1" }), acct({ accountNo: "2", categoryCode: "RECURRING" })], ["RECURRING"])
    expect(R.groups.map((g) => g.key)).toEqual(["RECURRING"])
    expect(R.total.count).toBe(1)
    expect(schemeText(["RECURRING"])).toBe("Recurring Deposit")
    expect(schemeText(["TERM", "RECURRING", "REINVESTMENT"])).toBe("Term / Recurring / Reinvestment Deposit")
  })

  it("counts only passed closure vouchers, once each, and notes pending and rejected ones", () => {
    const R = buildRegister([
      acct({
        accountNo: "1",
        closures: [
          closure({ status: "REJECTED", batchId: "7", glPaid: 80150 }),
          closure({ status: "COMPLETED", batchId: "8", glPaid: 80150 }),
          closure({ status: "COMPLETED", batchId: "8", glPaid: 80150 }), // same voucher listed twice
        ],
      }),
      acct({ accountNo: "2", closures: [closure({ status: "PENDING", batchId: "9" })] }),
    ])
    const [a, b] = R.groups[0].rows
    expect([a.paid, a.balance, a.status]).toEqual([80150, 0, "PAID"])
    expect([b.paid, b.balance, b.status]).toEqual([null, 80150, "UNPAID"])
    expect(R.notes.join(" ")).toMatch(/1 maturity payment awaiting verification .* not counted as paid: 2/)
    expect(R.notes.join(" ")).toMatch(/1 rejected closure voucher \(reversed\) is not counted/)
  })

  it("uses the closure's GL payout (with penalty / interest due), falling back to the debited balance", () => {
    const R = buildRegister([
      acct({ accountNo: "1", closures: [closure({ glPaid: null, debitAmount: 75000 })] }),
      acct({ accountNo: "2", maturityAmount: 1000, closures: [closure({ glPaid: 1200 })] }),
    ])
    const [a, b] = R.groups[0].rows
    expect([a.paid, a.balance, a.status]).toEqual([75000, 5150, "PARTLY_PAID"])
    expect([b.paid, b.balance, b.status]).toEqual([1200, -200, "EXCESS"])
    expect(R.notes.join(" ")).toMatch(/differs from the amount payable/)
  })

  it("lists premature closures separately and keeps them out of the totals", () => {
    const R = buildRegister([
      acct({ accountNo: "1", maturityDate: "2026-12-19", closures: [closure({ date: "2026-04-01", glPaid: 298500 })] }),
      acct({ accountNo: "2", accountStatus: 10, closeDate: "2026-05-01" }),
      acct({ accountNo: "3" }),
      // closed in the account record before maturity, no closure transaction (older data)
      acct({ accountNo: "4", categoryCode: "RECURRING", accountStatus: 9, closeDate: "2025-03-31", maturityDate: "2026-03-31" }),
      // closed in the account record on maturity, no closure transaction: stays, noted
      acct({ accountNo: "5", accountStatus: 9, closeDate: "2026-11-12" }),
    ])
    expect(R.groups[0].rows.map((r) => r.accountNo)).toEqual(["3", "5"])
    expect(R.premature).toEqual([
      { accountNo: "1", type: "TERM", maturityDate: "2026-12-19", closeDate: "2026-04-01", paid: 298500 },
      { accountNo: "2", type: "TERM", maturityDate: "2026-11-12", closeDate: "2026-05-01", paid: null },
      { accountNo: "4", type: "RECURRING", maturityDate: "2026-03-31", closeDate: "2025-03-31", paid: null },
    ])
    expect(R.total.count).toBe(2)
    expect(R.notes.join(" ")).toMatch(/marked closed but no passed closure .*: 5\./)
  })

  it("a closure on or after the maturity date is a maturity payment", () => {
    const R = buildRegister([acct({ accountNo: "1", closures: [closure({ date: "2026-12-02" })] })])
    expect(R.premature).toEqual([])
    expect(R.groups[0].rows[0]).toMatchObject({ paid: 80150, paidDate: "2026-12-02", status: "PAID" })
  })

  it("deducts interest already paid out before maturity from the amount payable", () => {
    const R = buildRegister([acct({ accountNo: "1", maturityAmount: 107000, interestPaidBeforeMaturity: 6416.67, closures: [closure({ glPaid: 100583.33 })] })])
    expect(R.groups[0].rows[0]).toMatchObject({ payable: 100583.33, paid: 100583.33, balance: 0, status: "PAID" })
    expect(R.notes.join(" ")).toMatch(/excludes interest already paid out before maturity .* 1 \(₹6,416\.67\)/)
  })

  it("without a stored maturity amount uses what Deposit Closure pays", () => {
    const R = buildRegister([
      acct({ accountNo: "1", categoryCode: "RECURRING", maturityAmount: null, closures: [closure({ glPaid: 12345.6 })] }),
      acct({ accountNo: "2", categoryCode: "RECURRING", maturityAmount: null, clearBalance: 24000, interestDue: 512.5 }),
    ])
    const [a, b] = R.groups.find((g) => g.key === "RECURRING")!.rows
    expect(a).toMatchObject({ payable: 12345.6, paid: 12345.6, balance: 0, payableSource: "CLOSURE_PAYOUT" })
    expect(b).toMatchObject({ payable: 24512.5, paid: null, balance: 24512.5, payableSource: "BALANCE" })
    expect(R.notes.join(" ")).toMatch(/No maturity amount is recorded for 2 deposits/)
  })

  it("one line per deposit; unclassified schemes are left out and noted; closed-without-record is noted", () => {
    const R = buildRegister([
      acct({ accountNo: "1" }),
      acct({ accountNo: "1" }),
      acct({ accountNo: "2", categoryCode: null }),
      acct({ accountNo: "3", accountStatus: 9 }),
    ])
    expect(R.groups[0].rows.map((r) => r.accountNo)).toEqual(["1", "3"])
    expect(R.notes.join(" ")).toMatch(/no deposit category .* 2\./)
    expect(R.notes.join(" ")).toMatch(/marked closed but no passed closure .* 3\./)
  })

  it("orders by maturity date, then date of deposit, then number", () => {
    const R = buildRegister([
      acct({ accountNo: "10", maturityDate: "2026-11-20" }),
      acct({ accountNo: "9", maturityDate: "2026-11-20" }),
      acct({ accountNo: "5", maturityDate: "2026-11-20", openDate: "2025-01-01" }),
      acct({ accountNo: "1", maturityDate: "2026-11-21" }),
    ])
    expect(R.groups[0].rows.map((r) => r.accountNo)).toEqual(["5", "9", "10", "1"])
  })

  it("an empty period gives nil groups and zero totals", () => {
    const R = buildRegister([])
    expect(R.groups.map((g) => g.rows.length)).toEqual([0, 0, 0])
    expect(R.total).toEqual({ payable: 0, paid: 0, balance: 0, count: 0 })
    expect(R.reconciled).toBe(true)
  })
})

describe("periodLabel", () => {
  it("names financial-year quarters and months, else the dates", () => {
    expect(periodLabel("2026-10-01", "2026-12-31")).toBe("Q3 (Oct-Dec) Quarter (2026)")
    expect(periodLabel("2027-01-01", "2027-03-31")).toBe("Q4 (Jan-Mar) Quarter (2027)")
    expect(periodLabel("2026-04-01", "2026-06-30")).toBe("Q1 (Apr-Jun) Quarter (2026)")
    expect(periodLabel("2026-11-01", "2026-11-30")).toBe("November 2026")
    expect(periodLabel("2026-11-01", "2026-11-15")).toBe("01-11-2026 to 15-11-2026")
    expect(periodLabel("2026-11-01", "2027-01-31")).toBe("01-11-2026 to 31-01-2027")
  })
})

const data = (accounts: P25AccountRow[]): Proforma25Data => ({
  from: "2026-11-01",
  to: "2026-11-30",
  schemeName: "Term / Recurring / Reinvestment Deposit",
  periodLabel: "November 2026",
  societyName: "Society",
  generatedBy: "user1",
  generatedOn: new Date(2026, 11, 10, 13, 45, 58),
  register: buildRegister(accounts),
})

describe("print", () => {
  it("prints the reference headings, amounts in Indian format, blank for unpaid, and page numbers", () => {
    const html = buildProforma25Html(
      data([
        acct({ accountNo: "000874", maturityAmount: 125000.75, closures: [closure({ glPaid: 125000.75 })] }),
        acct({ accountNo: "002315", maturityAmount: 1250000 }),
      ])
    )
    expect(html).toContain("Maturity Register For Term, Recurring And Reinvestment Deposits Quarterly* (Proforma 25)")
    expect(html).toContain("Deposits maturing in")
    expect(html).toContain("November 2026")
    for (const h of ["Date of Deposit", "Deposit No.", "Date of Maturity", "Amount payable on maturity", "Amount paid", "Balance"]) expect(html).toContain(h)
    expect(html).toContain("1,25,000.75")
    expect(html).toContain("12,50,000.00")
    expect(html).toContain('<td class="r">12,50,000.00</td><td class="r"></td><td class="r">12,50,000.00</td>')
    expect(html).toContain("Subtotal – Term Deposits")
    expect(html).toContain("Subtotal – Recurring Deposits")
    expect(html).toMatch(/<tr class="tot"><td>Total<\/td>/)
    expect(html).toContain("Page 1 of 1")
    expect(html).toContain("Generated On : 10-12-2026 13:45:58")
    expect(html).toContain("Separate folios may be allotted for each period")
  })

  it("paginates: headings repeat, a type continues with (contd.), subtotal and Total stay with rows", () => {
    const many = Array.from({ length: 120 }, (_, i) => acct({ accountNo: String(1000 + i), maturityAmount: 1000 + i }))
    const d = data([...many, acct({ accountNo: "9", categoryCode: "TD_CUMULATIVE" })])
    const lines = registerLines(d)
    const layout: Proforma25Layout = { bodyMm: 230, topMm: 30, endMm: 30, lineMm: lines.map(() => 5) }
    const pages = paginateProforma25(d, layout)
    expect(pages.length).toBeGreaterThan(2)
    // every line printed exactly once, in order
    expect(pages.flatMap((p) => p.lines)).toEqual(lines.map((_, i) => i))
    // no page starts with a line that must stay with the one above
    for (const p of pages.slice(1)) expect(lines[p.lines[0]].stick).toBe(false)
    // a group never ends a page with only its heading
    for (const p of pages) expect(lines[p.lines[p.lines.length - 1]].kind).not.toBe("group")
    // the Term group continues on page 2
    expect(pages[1].contd).toBe(0)
    // pages fit: top + contd + lines (+ end on the last) within the body
    for (const p of pages) {
      const used = layout.topMm + (p.contd !== null ? 5 : 0) + p.lines.length * 5 + (p.end ? layout.endMm : 0)
      expect(used).toBeLessThanOrEqual(layout.bodyMm - 2)
    }
    const html = buildProforma25Html(d, layout)
    expect(html).toContain(`Page ${pages.length} of ${pages.length}`)
    expect(html.match(/<thead>/g)?.length).toBe(pages.length)
    expect(html).toContain("Term Deposits <span class=\"contd\">(contd.)</span>")
    // the Total is on the last page with the closing lines
    const last = html.slice(html.lastIndexOf('<section class="sheet">'))
    expect(last).toContain('<tr class="tot">')
    expect(last).toContain("Generated By : user1")
  })
})

describe("excel", () => {
  it("keeps amounts numeric, dates as dates, deposit numbers as text, with subtotals and Total", () => {
    const xml = buildProforma25Workbook(
      data([acct({ accountNo: "000874", openDate: "2023-11-12", maturityAmount: 80150, closures: [closure({ glPaid: 80150 })] }), acct({ accountNo: "002315", maturityAmount: 108000 })])
    )
    expect(xml).toContain('<Data ss:Type="DateTime">2023-11-12T00:00:00.000</Data>')
    expect(xml).toContain('<Cell ss:StyleID="noR"><Data ss:Type="String">000874</Data></Cell>')
    expect(xml).toContain('<Cell ss:StyleID="amt"><Data ss:Type="Number">80150</Data></Cell>')
    expect(xml).toContain('<Data ss:Type="Number">108000</Data></Cell><Cell ss:StyleID="amt"/><Cell ss:StyleID="amt"><Data ss:Type="Number">108000</Data>')
    expect(xml).toContain("Subtotal – Term Deposits")
    expect(xml).toContain('<Data ss:Type="String">Total</Data>')
    expect(xml).toContain('<Data ss:Type="Number">188150</Data>')
    expect(xml).toContain("R1:R9")
    expect(xml).toContain("&amp;CPage &amp;P of &amp;N")
    expect(xml).not.toMatch(/Type="String">[\d,]+\.\d\d</)
  })
})
