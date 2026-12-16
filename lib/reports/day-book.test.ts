import { describe, expect, it } from "vitest"
import { UNMAPPED_SCHEME, dayBookLinesQuery, groupDayBookLines } from "./day-book"
import { buildDayBookHtml, estimateDayBookLayout, paginateDayBook, type DayBookData } from "../print/day-book"

const row = (o: Record<string, unknown>): any => ({ debit_amount: 0, credit_amount: 0, ...o })

describe("groupDayBookLines", () => {
  const rows = [
    row({ category: "LOAN", scheme_id: "2", scheme_name: "Gold Loan", accountcode: 1, credit_amount: 100 }),
    row({ category: "LOAN", scheme_id: null, accountcode: 2, credit_amount: 5 }),
    row({ category: "LOAN", scheme_id: "3", scheme_name: "Personal Loan", accountcode: 3, debit_amount: 50 }),
    row({ category: "LOAN", scheme_id: "2", scheme_name: "Gold Loan", accountcode: 4, credit_amount: 7 }),
    row({ category: "DEPOSIT", scheme_id: 9, scheme_name: null, accountcode: 5, credit_amount: 1 }),
    row({ category: "OTHER", group_code: 400, group_name: "Other Incomes", accountcode: 401, credit_amount: 3 }),
    row({ category: "SAVINGS", scheme_id: "1", scheme_name: "General Savings", accountcode: 6, credit_amount: 2 }),
  ]
  const sections = groupDayBookLines(rows)

  it("orders categories Loans, Savings, Deposits, Other and leaves out empty ones", () => {
    expect(sections.map((s) => s.title)).toEqual(["Loans", "Savings", "Deposits", "Other Transactions"])
    expect(groupDayBookLines([row({ category: "SAVINGS", scheme_id: "1", scheme_name: "SB" })]).map((s) => s.key)).toEqual(["SAVINGS"])
  })

  it("groups by scheme id with master names, unmapped last", () => {
    const loans = sections[0].groups
    expect(loans.map((g) => g.name)).toEqual(["Gold Loan", "Personal Loan", UNMAPPED_SCHEME])
    expect(loans[0].rows.map((r) => r.accountcode)).toEqual([1, 4])
  })

  it("names a scheme missing from the master by its id", () => {
    expect(sections[2].groups[0].name).toBe("Scheme 9")
  })

  it("keeps the old GL / Parent Head groups for other transactions", () => {
    expect(sections[3].groups[0]).toMatchObject({ code: "400", name: "Other Incomes" })
  })

  it("groups Borrowings and Investments by subhead, after Deposits and before Other", () => {
    const s = groupDayBookLines([
      row({ category: "OTHER", group_code: 400, group_name: "Other Incomes" }),
      row({ category: "INVESTMENT", scheme_id: "22020000", scheme_name: "Investment In Dccb", accountcode: 22020000 }),
      row({ category: "BORROWING", scheme_id: null, accountcode: 13000000 }),
      row({ category: "BORROWING", scheme_id: "13010000", scheme_name: "Borrowings From Central Co-Op Bank", accountcode: 13010000 }),
      row({ category: "BORROWING", scheme_id: "13010000", scheme_name: "Borrowings From Central Co-Op Bank", accountcode: 41000000 }),
      row({ category: "INVESTMENT", scheme_id: "22990000", scheme_name: null, accountcode: 31000000 }),
      row({ category: "DEPOSIT", scheme_id: "1", scheme_name: "Fixed Deposit" }),
    ])
    expect(s.map((x) => x.title)).toEqual(["Deposits", "Borrowings", "Investments", "Other Transactions"])
    expect(s[1].groups.map((g) => g.name)).toEqual(["Borrowings From Central Co-Op Bank", UNMAPPED_SCHEME])
    // principal and interest of the same borrowing account sit under one subhead
    expect(s[1].groups[0].rows.map((r) => r.accountcode)).toEqual([13010000, 41000000])
    expect(s[2].groups.map((g) => g.name)).toEqual(["Investment In Dccb", "Subhead 22990000"])
  })

  it("groups Sundry Debtors / Creditors by ledger, after Investments", () => {
    const s = groupDayBookLines([
      row({ category: "SUNDRY_CREDITOR", scheme_id: "14020000", scheme_name: "Creditors for Other Institutions", sundry_name: "Supplier A" }),
      row({ category: "SUNDRY_DEBTOR", scheme_id: "25010000", scheme_name: "Debitors for Members", sundry_name: "ABC Traders", credit_amount: 4000 }),
      row({ category: "SUNDRY_DEBTOR", scheme_id: "25010000", scheme_name: "Debitors for Members", sundry_name: "XYZ Enterprises", credit_amount: 6000 }),
      row({ category: "SUNDRY_DEBTOR", scheme_id: "25020000", scheme_name: "Debitors for Other Institutions", sundry_name: "ABC Traders" }),
      row({ category: "SUNDRY_CREDITOR", scheme_id: "14990000", scheme_name: null }),
      row({ category: "SUNDRY_DEBTOR", scheme_id: null }),
      row({ category: "INVESTMENT", scheme_id: "22020000", scheme_name: "Investment In Dccb" }),
    ])
    expect(s.map((x) => x.title)).toEqual(["Investments", "Sundry Debtors", "Sundry Creditors"])
    // one group per ledger, holding every account posted to it
    expect(s[1].groups.map((g) => [g.code, g.name, g.rows.map((r) => r.sundry_name ?? null)])).toEqual([
      ["25010000", "Debitors for Members", ["ABC Traders", "XYZ Enterprises"]],
      ["25020000", "Debitors for Other Institutions", ["ABC Traders"]],
      ["", UNMAPPED_SCHEME, [null]],
    ])
    expect(s[2].groups.map((g) => g.name)).toEqual(["Creditors for Other Institutions", "Ledger 14990000"])
  })

  it("treats an unknown or missing category as Other", () => {
    expect(groupDayBookLines([row({ category: null, group_code: 1, group_name: "X" })])[0].key).toBe("OTHER")
  })
})

describe("dayBookLinesQuery", () => {
  it("passes the GL to leave out, or null", () => {
    expect(dayBookLinesQuery(1, "2026-12-16", { excludeGl: 23100000 }).values[3]).toBe(23100000)
    expect(dayBookLinesQuery(1, "2026-12-16").values[3]).toBeNull()
  })

  it("looks up subheads from the borrowing / investment masters and the Chart of Accounts", () => {
    const { text } = dayBookLinesQuery(1, "2026-12-16")
    expect(text).toContain("borrowing_master")
    expect(text).toContain("investment_master")
    expect(text).toContain("'13000000'")
    expect(text).toContain("'22000000'")
  })

  it("looks up sundry accounts in their masters, under the Sundry Debtors / Creditors heads", () => {
    const { text } = dayBookLinesQuery(1, "2026-12-16")
    expect(text).toContain("sundry_debitors")
    expect(text).toContain("sundry_creditors")
    expect(text).toContain("'25000000'")
    expect(text).toContain("'14000000'")
  })
})

describe("printed day book with categories", () => {
  const line = (rc: number, pt = 0) => ({ voucherNo: 1, particulars: "M1 Ravi", receiptCash: rc, receiptTransfer: 0, paymentCash: 0, paymentTransfer: pt })
  const data: DayBookData = {
    date: "2026-12-16",
    bankName: "Bank",
    openingBalance: 1000,
    sections: [
      { key: "LOAN", title: "Loans", groups: [
        { name: "Gold Loan", lines: [line(100), line(50)] },
        { name: "Personal Loan", lines: [line(25)] },
      ] },
      { key: "SAVINGS", title: "Savings", groups: [{ name: "General Savings", lines: [line(1234.5, 10)] }] },
    ],
  }
  const html = buildDayBookHtml(data)

  it("shows numbered categories, scheme totals and category totals", () => {
    expect(html).toContain("1. LOANS")
    expect(html).toContain("2. SAVINGS")
    expect(html).toContain("Gold Loan Total(₹)")
    expect(html).toContain("Total Loans (₹)")
    expect(html.indexOf("Gold Loan")).toBeLessThan(html.indexOf("Personal Loan"))
    expect(html.indexOf("Personal Loan Total")).toBeLessThan(html.indexOf("Total Loans"))
    // Gold Loan 150.00, Loans 175.00 in Indian format
    expect(html).toMatch(/Gold Loan Total\(₹\)<\/td><td class="r">150\.00/)
    expect(html).toMatch(/Total Loans \(₹\)<\/td><td class="r">175\.00/)
  })

  it("keeps the grand total and closing balance over every line", () => {
    // cash receipts 100 + 50 + 25 + 1234.50 = 1,409.50; closing 1000 + 1409.50
    expect(html).toMatch(/Grand Total \(₹\)<\/td><td class="r">1,409\.50/)
    expect(html).toContain("2,409.50")
  })

  it("never ends a page on a category heading", () => {
    const layout = { ...estimateDayBookLayout(data), bodyMm: 40 }
    for (const p of paginateDayBook(data, layout)) {
      const last = p.items[p.items.length - 1]
      if (last) expect(["cat", "group"]).not.toContain(last.kind)
    }
  })

  it("still prints flat groups from older callers", () => {
    const flat = buildDayBookHtml({ date: "2026-12-16", bankName: "B", openingBalance: 0, groups: [{ name: "Other Incomes", lines: [line(5)] }] })
    expect(flat).toContain("Subtotal(₹)")
    expect(flat).not.toContain("1. ")
  })
})
