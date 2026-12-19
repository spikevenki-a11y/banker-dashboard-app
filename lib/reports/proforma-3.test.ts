import { describe, expect, it } from "vitest"
import { buildLedger, monthLabel, operationLabel, particularsOf, particularsRows, type P3Particulars, type P3Txn } from "./proforma-3"
import {
  buildProforma3Html,
  estimateProforma3Layout,
  paginateProforma3,
  type Proforma3Data,
  type Proforma3Layout,
} from "@/lib/print/proforma-3"
import { buildProforma3Workbook } from "./proforma-3-excel"

let seq = 0
const txn = (date: string, type: string, credit: number, debit: number, voucherType = "CASH", initials = "SK"): P3Txn => ({
  id: String(++seq),
  date,
  type,
  voucherType,
  credit,
  debit,
  initials,
})
const dep = (date: string, amount: number, v = "CASH") => txn(date, "DEPOSIT", amount, 0, v)
const wd = (date: string, amount: number, v = "CASH") => txn(date, "WITHDRAWAL", 0, amount, v)

const NOV = { from: "2026-11-01", to: "2026-11-30", openingDate: "2020-01-01", closedDate: null }

const reconciles = (l: ReturnType<typeof buildLedger>) =>
  Math.round(l.opening * 100) + Math.round(l.totalDeposited * 100) + Math.round(l.totalInterest * 100) - Math.round(l.totalWithdrawn * 100) ===
  Math.round(l.closing * 100)

describe("buildLedger — balances from the transaction history", () => {
  it("reference example: opening 33,250, cash in 15,000, cash out 10,000", () => {
    const l = buildLedger({ ...NOV, currentBalance: 38250, txns: [dep("2026-11-03", 15000), wd("2026-11-18", 10000)] })
    expect(l.opening).toBe(33250)
    expect(l.lines.map((x) => [x.date, x.particulars, x.withdrawn, x.deposited, x.balance])).toEqual([
      ["2026-11-01", "Opening Balance", null, null, 33250],
      ["2026-11-03", "By Cash", null, 15000, 48250],
      ["2026-11-18", "To Cash", 10000, null, 38250],
    ])
    expect([l.totalWithdrawn, l.totalDeposited, l.totalInterest, l.closing]).toEqual([10000, 15000, 0, 38250])
    expect(l.reconciled).toBe(true)
    // Monthly minimum (10th – month end) on the month's last line
    expect(l.lines[2].monthlyMin).toBe(38250)
    expect(l.lines[2].remarks).toBe("Minimum balance for Nov-2026")
  })

  it("deposits only", () => {
    const l = buildLedger({ ...NOV, currentBalance: 1500.75, txns: [dep("2026-11-05", 1000), dep("2026-11-20", 500.75)] })
    expect(l.opening).toBe(0)
    expect(l.totalDeposited).toBe(1500.75)
    expect(l.totalWithdrawn).toBe(0)
    expect(l.closing).toBe(1500.75)
    expect(reconciles(l)).toBe(true)
  })

  it("withdrawals only", () => {
    const l = buildLedger({ ...NOV, currentBalance: 700, txns: [wd("2026-11-12", 200), wd("2026-11-25", 100, "TRANSFER")] })
    expect(l.opening).toBe(1000)
    expect(l.lines.map((x) => x.particulars)).toEqual(["Opening Balance", "To Cash", "To Transfer"])
    expect(l.closing).toBe(700)
    expect(l.lines[2].monthlyMin).toBe(700)
    expect(reconciles(l)).toBe(true)
  })

  it("interest credited goes to column 8 only and is counted once", () => {
    const l = buildLedger({
      ...NOV,
      currentBalance: 10125,
      txns: [dep("2026-11-02", 5000), txn("2026-11-30", "INTEREST", 125, 0, "TRANSFER", "RK")],
    })
    const i = l.lines.find((x) => x.particulars === "By Interest")!
    expect(i.interest).toBe(125)
    expect(i.deposited).toBeNull()
    expect(i.balance).toBe(10125)
    expect(l.totalDeposited).toBe(5000)
    expect(l.totalInterest).toBe(125)
    expect(l.opening).toBe(5000)
    expect(l.closing).toBe(10125)
    expect(reconciles(l)).toBe(true)
  })

  it("no transactions in the period: balance carried forward, opening = closing", () => {
    const l = buildLedger({ ...NOV, currentBalance: 25000, txns: [] })
    expect(l.lines).toHaveLength(1)
    expect(l.opening).toBe(25000)
    expect(l.closing).toBe(25000)
    expect(l.txnCount).toBe(0)
    // Month minimum shown on the opening line (the month's only line)
    expect(l.lines[0].monthlyMin).toBe(25000)
    expect(reconciles(l)).toBe(true)
  })

  it("an opening balance with no transaction row (ported account) is carried forward", () => {
    const l = buildLedger({ ...NOV, currentBalance: 125000.75, txns: [] })
    expect(l.opening).toBe(125000.75)
    expect(l.closing).toBe(125000.75)
  })

  it("transactions after the To date are not shown but bring the current balance back to the period", () => {
    const l = buildLedger({
      ...NOV,
      currentBalance: 9000,
      txns: [dep("2026-11-10", 1000), wd("2026-12-05", 3000), dep("2027-01-02", 2000)],
    })
    // 9000 − (1000 − 3000 + 2000) = 9000 opening; closing at 30-11 = 10000
    expect(l.opening).toBe(9000)
    expect(l.closing).toBe(10000)
    expect(l.lines).toHaveLength(2)
    expect(l.txnCount).toBe(1)
  })

  it("transactions before the From date are only in the opening balance", () => {
    // The API passes only transactions dated on/after From; earlier ones are inside the balance
    const l = buildLedger({ ...NOV, currentBalance: 4000, txns: [dep("2026-11-15", 1000), dep("2026-10-20", 999)] })
    expect(l.lines.map((x) => x.date)).toEqual(["2026-11-01", "2026-11-15"])
    expect(l.opening).toBe(3000)
  })

  it("several transactions on one date keep their posting order and running balance", () => {
    const l = buildLedger({ ...NOV, currentBalance: 1300, txns: [dep("2026-11-15", 500), wd("2026-11-15", 200), dep("2026-11-15", 1000)] })
    expect(l.lines.slice(1).map((x) => x.balance)).toEqual([500, 300, 1300])
    // End-of-day minimum: the 15th closes at 1300; 10th – 14th at 0
    expect(l.lines[3].monthlyMin).toBe(0)
  })

  it("works in paise (no floating-point drift)", () => {
    const txns = Array.from({ length: 30 }, (_, i) => dep(`2026-11-${String(i + 1).padStart(2, "0")}`, 0.1))
    const l = buildLedger({ ...NOV, currentBalance: 3, txns })
    expect(l.opening).toBe(0)
    expect(l.closing).toBe(3)
    expect(l.totalDeposited).toBe(3)
    expect(l.reconciled).toBe(true)
  })

  it("closure is noted and leaves a zero balance", () => {
    const l = buildLedger({
      from: "2026-11-01",
      to: "2026-11-30",
      openingDate: "2025-01-01",
      closedDate: "2026-11-20",
      currentBalance: 0,
      txns: [txn("2026-11-20", "INTEREST", 50, 0), txn("2026-11-20", "CLOSURE", 0, 5050)],
    })
    expect(l.opening).toBe(5000)
    expect(l.lines.at(-1)).toMatchObject({ particulars: "To Cash", withdrawn: 5050, balance: 0 })
    expect(l.lines.at(-1)!.remarks).toBe("Account Closed; Minimum balance for Nov-2026")
    expect(l.closing).toBe(0)
  })
})

describe("data checks", () => {
  it("stored balance below the history: negative opening is shown and explained", () => {
    // Live case: deposits 21,000 + 5,00,000 + 2,54,000 (+100 earlier) but stored balance 5,21,100
    const l = buildLedger({
      from: "2025-04-01", to: "2025-04-30", openingDate: "2026-02-13", closedDate: null, currentBalance: 521100,
      netBeforeFrom: 100, firstTxnDate: "2025-03-31",
      txns: [{ ...dep("2025-04-09", 21000), storedBalance: 21100 }, { ...dep("2025-04-11", 500000), storedBalance: 521100 }, { ...dep("2025-04-11", 254000), storedBalance: 275100 }],
    })
    expect(l.opening).toBe(-253900)
    expect(l.closing).toBe(521100)
    expect(l.reconciled).toBe(true)
    expect(l.notes[0]).toContain("₹2,54,000.00 less than its passed transactions add up to")
    expect(l.notes[0]).toContain("opening balance is negative")
    expect(l.notes[1]).toMatch(/^3 passed transactions carry stored running balances/)
    expect(l.notes[2]).toContain("before the account's recorded opening date 13-02-2026")
    // Monthly minimum counted from the first passed transaction, not the later recorded opening date
    expect(l.months.map((m) => m.label)).toEqual(["Apr-2025"])
  })

  it("ported balance with transactions is explained; consistent stored balances give no other note", () => {
    const l = buildLedger({ ...NOV, currentBalance: 38250, netBeforeFrom: 2000, firstTxnDate: "2026-10-20",
      txns: [{ ...dep("2026-11-03", 15000), storedBalance: 48250 }, { ...wd("2026-11-18", 10000), storedBalance: 38250 }] })
    expect(l.notes).toEqual(["₹31,250.00 of the balance was brought in without a transaction (an opening or ported balance); it is included in the balances."])
  })

  it("no notes for a fully explained account; ported account without transactions", () => {
    expect(buildLedger({ ...NOV, currentBalance: 500, netBeforeFrom: 500, firstTxnDate: "2026-01-01", txns: [] }).notes).toEqual([])
    expect(buildLedger({ ...NOV, currentBalance: 125000.75, netBeforeFrom: 0, firstTxnDate: null, txns: [] }).notes[0]).toContain(
      "has no passed transactions; its balance of ₹1,25,000.75"
    )
  })
})

describe("monthly minimum balance", () => {
  it("lowest end-of-day balance from the 10th to month end", () => {
    const l = buildLedger({ ...NOV, currentBalance: 3000, txns: [wd("2026-11-05", 4000), dep("2026-11-12", 2000)] })
    // 5000 → 1000 on the 5th, 3000 from the 12th: lowest from the 10th = 1000 (10th, 11th)
    expect(l.months).toEqual([{ month: "2026-11", label: "Nov-2026", minimum: 1000 }])
  })

  it("a month with no line gets a balance line on its last day", () => {
    const l = buildLedger({
      from: "2026-10-01",
      to: "2026-12-15",
      openingDate: "2020-01-01",
      closedDate: null,
      currentBalance: 2500,
      txns: [dep("2026-10-15", 500), dep("2026-12-12", 1000)],
    })
    expect(l.lines.map((x) => [x.date, x.kind, x.monthlyMin, x.remarks])).toEqual([
      ["2026-10-01", "opening", null, ""],
      ["2026-10-15", "txn", 1000, "Minimum balance for Oct-2026"],
      ["2026-11-30", "month", 1500, "Minimum balance for Nov-2026"],
      ["2026-12-12", "txn", 1500, "Minimum balance for Dec-2026"],
    ])
    expect(l.lines[2].balance).toBe(1500)
    expect(l.reconciled).toBe(true)
  })

  it("a part month without the 10th uses its own lowest", () => {
    const l = buildLedger({ from: "2026-11-01", to: "2026-11-05", openingDate: "2020-01-01", closedDate: null, currentBalance: 800, txns: [wd("2026-11-03", 200)] })
    expect(l.months[0].minimum).toBe(800)
  })

  it("days before the account was opened are not counted", () => {
    const l = buildLedger({ from: "2026-11-01", to: "2026-11-30", openingDate: "2026-11-12", closedDate: null, currentBalance: 1000, txns: [dep("2026-11-12", 1000)] })
    expect(l.opening).toBe(0)
    expect(l.months[0].minimum).toBe(1000)
  })

  it("no minimum when the account was closed before the period", () => {
    const l = buildLedger({ from: "2026-11-01", to: "2026-11-30", openingDate: "2020-01-01", closedDate: "2026-10-01", currentBalance: 0, txns: [] })
    expect(l.months).toEqual([])
    expect(l.lines[0].monthlyMin).toBeNull()
  })
})

describe("particulars", () => {
  it("names the voucher, instrument and interest", () => {
    expect(particularsOf(dep("2026-11-01", 1))).toBe("By Cash")
    expect(particularsOf(wd("2026-11-01", 1, "TRANSFER"))).toBe("To Transfer")
    expect(particularsOf(txn("2026-11-01", "INTEREST", 5, 0))).toBe("By Interest")
    expect(particularsOf({ ...wd("2026-11-01", 1), instrumentType: "CHEQUE", instrumentNo: "123456" })).toBe("To Cheque No. 123456")
  })
  it("labels operation types as the savings screens do", () => {
    expect(operationLabel("SINGLE")).toBe("Single")
    expect(operationLabel("EITHER_SURVIVOR")).toBe("Either or Survivor")
    expect(operationLabel(null)).toBe("")
  })
  it("month label as on the reference", () => expect(monthLabel("2026-11-18")).toBe("Nov-2026"))
})

// ── Print and Excel ──────────────────────────────────────────────────────────

const ACCOUNT: P3Particulars = {
  accountNo: "000812",
  membershipNo: "023456",
  schemeName: "Savings Bank",
  name: "Murugesan Palanisamy",
  occupation: "Agriculture",
  address: "12, Mettu Street, Omalur, Salem - 636455",
  telephone: "98430 12345",
  pan: "ABCPM1234K",
  nomineeName: "Saraswathi Murugesan",
  nomineeRelation: "Wife",
  dobIfMinor: null,
  guardian: "",
  operationalInstructions: "Single",
  standingInstructions: "",
  authorisedInitials: "",
  registerSerialNo: "SB/0812",
  lastOperation: "2026-11-18",
  openingDate: "2020-01-01",
  closedDate: null,
  status: "ACTIVE",
  photoId: null,
}

function data(txns: P3Txn[], currentBalance: number): Proforma3Data {
  return {
    ...NOV,
    societyName: "Test Society & Bank",
    generatedBy: "tester",
    generatedOn: new Date(2026, 11, 10, 13, 45, 58),
    account: ACCOUNT,
    ledger: buildLedger({ ...NOV, currentBalance, txns }),
  }
}

describe("printed ledger", () => {
  it("has the reference's header, particulars, headings, Total and page footer", () => {
    const d = data([dep("2026-11-03", 15000), wd("2026-11-18", 10000)], 38250)
    // Heights as measured in headless Chrome for this ledger (one page, as on the reference)
    const html = buildProforma3Html(d, { ...estimateProforma3Layout(d), bodyMm: 151, boxMm: 69.2, summaryMm: 10.5, endMm: 14 })
    for (const s of [
      "Test Society &amp; Bank",
      "Savings Account Ledger (Proforma 3)",
      "From Date : 01-11-2026",
      "To : 30-11-2026",
      "Scheme :",
      "Savings Bank",
      "(Affix Photo)",
      "Income Tax Permanent Account No. (PAN)",
      "Monthly minimum balance",
      "33,250.00",
      "48,250.00",
      "Minimum balance for Nov-2026",
      ">Total<",
      "Closing Balance as on 30-11-2026",
      "Generated On : 10-12-2026 13:45:58",
      "Generated By : tester",
      "Page 1 of 1",
      "size: A4 landscape",
    ]) expect(html).toContain(s)
    expect(particularsRows(ACCOUNT)).toHaveLength(10)
  })

  it("Indian grouping with two decimals", () => {
    const html = buildProforma3Html(data([dep("2026-11-03", 125000.75)], 1125000.75))
    expect(html).toContain("1,25,000.75")
    expect(html).toContain("11,25,000.75")
  })

  it("splits long ledgers over pages, repeats headings, keeps Total with the last line", () => {
    const txns = Array.from({ length: 80 }, (_, i) => dep(`2026-11-${String((i % 28) + 1).padStart(2, "0")}`, 10)).sort((a, b) => a.date.localeCompare(b.date))
    const d = data(txns, 800)
    const html = buildProforma3Html(d)
    const pages = (html.match(/<section class="sheet">/g) ?? []).length
    expect(pages).toBeGreaterThan(2)
    expect((html.match(/Amount withdrawn/g) ?? []).length).toBe(pages)
    expect(html).toContain(`Page ${pages} of ${pages}`)
    expect((html.match(/\(contd\.\)/g) ?? []).length).toBe(pages - 1)
    // Every line printed exactly once
    expect((html.match(/<tr class="txn">/g) ?? []).length).toBe(80)
  })

  it("pagination never leaves the Total alone and respects the room", () => {
    const layout: Proforma3Layout = { bodyMm: 100, boxMm: 50, contdMm: 6, headMm: 18, lineMm: Array(12).fill(6), totalMm: 6, summaryMm: 12, endMm: 15 }
    const pages = paginateProforma3(12, layout)
    expect(pages.flatMap((p) => p.lines)).toEqual([...Array(12).keys()])
    expect(pages.at(-1)!.lines.length).toBeGreaterThan(0)
    expect(pages[0].first && pages.at(-1)!.last).toBe(true)
    // first page: 98 room − 68 = 30 → 5 lines
    expect(pages[0].lines).toHaveLength(5)
    expect(estimateProforma3Layout(data([], 0)).lineMm).toHaveLength(1)
  })
})

describe("Excel", () => {
  it("is well-formed, keeps amounts numeric with the Indian format, dates as dates", () => {
    const xml = buildProforma3Workbook(data([dep("2026-11-03", 15000), wd("2026-11-18", 10000)], 38250))
    expect(xml).toContain('<Data ss:Type="Number">33250</Data>')
    expect(xml).toContain('<Data ss:Type="Number">48250</Data>')
    expect(xml).not.toMatch(/Type="String">[\d,]+\.\d\d</)
    expect(xml).toContain("[&gt;=10000000]")
    expect(xml).toContain('<Data ss:Type="DateTime">2026-11-03T00:00:00.000</Data>')
    expect(xml).toContain('ss:RefersTo="=\'Proforma 3\'!R1:R4"')
    expect(xml).toContain('x:Orientation="Landscape"')
    expect(xml).toContain("&amp;CPage &amp;P of &amp;N")
    expect(xml).toContain('<Data ss:Type="String">000812</Data>')
    const open = (xml.match(/<Row[\s>/]/g) ?? []).length
    const close = (xml.match(/<\/Row>|<Row\/>|<Row [^>]*\/>/g) ?? []).length
    expect(open).toBe(close)
  })
})
