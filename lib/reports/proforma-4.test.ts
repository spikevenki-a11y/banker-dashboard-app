import { describe, expect, it } from "vitest"
import {
  buildDepositLedger,
  instalmentText,
  interestRows,
  nomineeRows,
  particularsOf,
  particularsRows,
  periodText,
  principalMovement,
  type P4Accrual,
  type P4LedgerInput,
  type P4Particulars,
  type P4Txn,
} from "./proforma-4"
import {
  buildProforma4Html,
  estimateProforma4Layout,
  p4Sections,
  p4Title,
  paginateProforma4,
  proforma4FileTitle,
  type Proforma4Data,
  type Proforma4Layout,
} from "@/lib/print/proforma-4"
import { buildProforma4Workbook } from "./proforma-4-excel"

let seq = 0
const txn = (date: string, type: string, credit: number, debit: number, extra: Partial<P4Txn> = {}): P4Txn => ({
  id: String(++seq),
  date,
  type,
  voucherType: "CASH",
  credit,
  debit,
  initials: "SK",
  ...extra,
})
const dep = (date: string, amount: number, extra: Partial<P4Txn> = {}) => txn(date, "DEPOSIT", amount, 0, extra)
const closure = (date: string, amount: number, extra: Partial<P4Txn> = {}) => txn(date, "CLOSURE", 0, amount, { voucherType: "TRANSFER", ...extra })
const payout = (date: string, amount: number, storedBalance?: number) => txn(date, "INTEREST_PAYOUT", 0, amount, { voucherType: "TRANSFER", storedBalance })

const NOV = { from: "2026-11-01", to: "2026-11-30" }
const input = (o: Partial<P4LedgerInput>): P4LedgerInput => ({
  ...NOV,
  currentBalance: 0,
  txns: [],
  openingDate: "2026-11-10",
  closedDate: null,
  accruals: [],
  accruedBefore: 0,
  ...o,
})

const reconciles = (l: ReturnType<typeof buildDepositLedger>) =>
  Math.round(l.opening * 100) + Math.round(l.totalDeposited * 100) - Math.round(l.totalWithdrawn * 100) === Math.round(l.closing * 100)

/** One day of Day End accrual, worked exactly as the TD_ACCRUAL step does: ROUND(balance × rate / 100 / 365, 4) */
const dayEnd = (date: string, principal: number, rate: number, initials = "RK"): P4Accrual => ({
  date,
  principal,
  interest: Math.round(((principal * rate) / 100 / 365) * 10000) / 10000,
  initials,
})
const daysOf = (from: string, to: string) => {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

describe("buildDepositLedger — balances from the transaction history", () => {
  it("reference example: FD of 5,00,000 opened in the period, no opening line", () => {
    const l = buildDepositLedger(input({ currentBalance: 500000, txns: [dep("2026-11-10", 500000)], netBeforeFrom: 0, firstTxnDate: "2026-11-10" }))
    expect(l.lines.map((x) => [x.kind, x.date, x.particulars, x.deposited, x.withdrawn, x.balance])).toEqual([
      ["txn", "2026-11-10", "By Cash", 500000, null, 500000],
    ])
    expect([l.opening, l.totalDeposited, l.totalWithdrawn, l.closing]).toEqual([0, 500000, 0, 500000])
    expect(l.reconciled && reconciles(l)).toBe(true)
    expect(l.notes.filter((n) => !n.startsWith("Day End"))).toEqual([])
  })

  it("deposits only (RD instalments), with instalment numbers", () => {
    const l = buildDepositLedger(
      input({
        currentBalance: 6000,
        openingDate: "2026-09-05",
        txns: [dep("2026-11-05", 2000, { instalments: [3] }), dep("2026-11-20", 2000, { instalments: [4], savingsLeg: true, voucherType: "TRANSFER" })],
      })
    )
    expect(l.opening).toBe(2000)
    expect(l.lines.map((x) => [x.particulars, x.deposited, x.balance])).toEqual([
      ["Opening Balance", null, 2000],
      ["By Cash – Inst. 3", 2000, 4000],
      ["By Transfer from SB A/c – Inst. 4", 2000, 6000],
    ])
    expect(l.totalWithdrawn).toBe(0)
  })

  it("withdrawals only: closure to the savings account empties the deposit", () => {
    const l = buildDepositLedger(input({ currentBalance: 0, openingDate: "2025-01-01", closedDate: "2026-11-25", txns: [closure("2026-11-25", 100000, { savingsLeg: true })] }))
    expect(l.opening).toBe(100000)
    expect(l.lines.map((x) => [x.particulars, x.withdrawn, x.balance])).toEqual([
      ["Opening Balance", null, 100000],
      ["To Transfer to SB A/c (Closure)", 100000, 0],
    ])
    expect([l.totalDeposited, l.totalWithdrawn, l.closing]).toEqual([0, 100000, 0])
    expect(reconciles(l)).toBe(true)
  })

  it("deposit and closure in the same period", () => {
    const l = buildDepositLedger(input({ currentBalance: 0, txns: [dep("2026-11-10", 25000), closure("2026-11-28", 25000)] }))
    expect(l.lines.map((x) => x.balance)).toEqual([25000, 0])
    expect([l.totalDeposited, l.totalWithdrawn, l.closing]).toEqual([25000, 25000, 0])
  })

  it("opening balance carried forward from before the period; earlier transactions only in the opening", () => {
    const l = buildDepositLedger(
      input({ currentBalance: 6000, openingDate: "2026-08-05", netBeforeFrom: 4000, firstTxnDate: "2026-08-05", txns: [dep("2026-11-05", 2000)] })
    )
    expect(l.opening).toBe(4000)
    expect(l.lines[0]).toMatchObject({ kind: "opening", date: "2026-11-01", balance: 4000 })
    expect(l.closing).toBe(6000)
  })

  it("does not use the current balance for the period: later transactions are taken back out", () => {
    // Today's balance 9,000 includes a 3,000 instalment paid after the To date
    const l = buildDepositLedger(input({ currentBalance: 9000, openingDate: "2026-08-05", txns: [dep("2026-11-05", 2000), dep("2026-12-05", 3000)] }))
    expect([l.opening, l.closing]).toEqual([4000, 6000])
    expect(l.lines.map((x) => x.date)).toEqual(["2026-11-01", "2026-11-05"])
    // Closing as of the To date = current balance − movements after it
    expect(l.closing).toBe(9000 - 3000)
  })

  it("a ported deposit with no transactions: balance carried forward, opening = closing", () => {
    const l = buildDepositLedger(input({ currentBalance: 150000, openingDate: "2024-03-01", netBeforeFrom: 0, firstTxnDate: null }))
    expect(l.lines).toEqual([{ kind: "opening", date: "2026-11-01", particulars: "Opening Balance", deposited: null, withdrawn: null, balance: 150000, initials: "" }])
    expect([l.opening, l.closing, l.txnCount]).toEqual([150000, 150000, 0])
    expect(l.notes.some((n) => n.includes("no passed transactions") && n.includes("₹1,50,000.00"))).toBe(true)
  })

  it("no transactions and nothing deposited yet: a zero opening line dated at the opening date", () => {
    const l = buildDepositLedger(input({ currentBalance: 0, openingDate: "2026-11-15" }))
    expect(l.lines).toHaveLength(1)
    expect(l.lines[0]).toMatchObject({ date: "2026-11-15", balance: 0 })
  })

  it("several transactions on one date keep their posting order and running balance", () => {
    const l = buildDepositLedger(
      input({ currentBalance: 6000, openingDate: "2026-09-05", txns: [dep("2026-11-05", 2000, { instalments: [3] }), dep("2026-11-05", 2000, { instalments: [4] })] })
    )
    expect(l.lines.map((x) => [x.particulars, x.balance])).toEqual([
      ["Opening Balance", 2000],
      ["By Cash – Inst. 3", 4000],
      ["By Cash – Inst. 4", 6000],
    ])
  })

  it("interest payouts are not withdrawals and do not change the principal", () => {
    const l = buildDepositLedger(input({ currentBalance: 100000, openingDate: "2025-01-01", txns: [payout("2026-11-10", 750.5, 100000)] }))
    expect(l.lines.map((x) => x.particulars)).toEqual(["Opening Balance"])
    expect([l.opening, l.totalWithdrawn, l.closing, l.txnCount]).toEqual([100000, 0, 100000, 0])
    expect(l.payouts).toEqual([{ date: "2026-11-10", amount: 750.5, voucherType: "TRANSFER", initials: "SK" }])
    expect(l.totalInterestPaid).toBe(750.5)
    expect(l.notes.some((n) => n.includes("Interest of ₹750.50 was paid out"))).toBe(true)
    expect(principalMovement({ type: "INTEREST_PAYOUT", credit: 0, debit: 750.5 })).toBe(0)
  })

  it("works in paise (no floating-point drift)", () => {
    const txns = Array.from({ length: 10 }, (_, i) => dep(`2026-11-${String(i + 1).padStart(2, "0")}`, 0.1))
    const l = buildDepositLedger(input({ currentBalance: 1, openingDate: "2026-11-01", txns }))
    expect(l.lines.at(-1)!.balance).toBe(1)
    expect(l.totalDeposited).toBe(1)
  })

  it("stored running balances that disagree with the history are noted, history wins", () => {
    const l = buildDepositLedger(input({ currentBalance: 4000, openingDate: "2026-09-05", txns: [dep("2026-11-05", 2000, { storedBalance: 9999 })] }))
    expect(l.lines.at(-1)!.balance).toBe(4000)
    expect(l.notes.some((n) => n.includes("1 passed transaction carries a stored running balance"))).toBe(true)
  })

  it("stored balance below the history: shown and explained", () => {
    const l = buildDepositLedger(input({ currentBalance: 3000, openingDate: "2026-09-05", netBeforeFrom: 2000, firstTxnDate: "2026-09-05", txns: [dep("2026-11-05", 2000)] }))
    expect(l.opening).toBe(1000)
    expect(l.notes.some((n) => n.includes("₹1,000.00 less than its passed transactions"))).toBe(true)
  })

  it("transactions dated before the opening date are noted", () => {
    const l = buildDepositLedger(input({ currentBalance: 2000, openingDate: "2026-11-10", netBeforeFrom: 0, firstTxnDate: "2026-11-05", txns: [dep("2026-11-05", 2000)] }))
    expect(l.notes.some((n) => n.includes("dated from 05-11-2026, before the deposit's recorded opening date 10-11-2026"))).toBe(true)
  })
})

describe("progressive interest — the Day End accrual, not a new formula", () => {
  it("reference: 5,00,000 at 7.75% for 10-11 to 30-11 → product 1,00,00,000, interest 2,123.29", () => {
    // Independent check against the TD_ACCRUAL step: Σ ROUND(principal × rate / 36500, 4) per day
    const accruals = daysOf("2026-11-10", "2026-11-29").map((d) => dayEnd(d, 500000, 7.75))
    const I = interestRows(accruals, 0)
    expect(I.rows).toHaveLength(1)
    expect(I.rows[0]).toMatchObject({ from: "2026-11-10", to: "2026-11-29", days: 20, product: 10000000, interest: 2123.29, progressive: 2123.29 })
    // Product × rate / 36500 gives the same interest to the paisa
    expect(Math.round((I.totalProduct * 7.75) / 36500 * 100) / 100).toBe(I.totalInterest)
  })

  it("groups by month, adds the earlier accrual to the progressive total, and rounds per row", () => {
    const accruals = [...daysOf("2026-10-01", "2026-10-31"), ...daysOf("2026-11-01", "2026-11-30")].map((d) => dayEnd(d, 100000, 7))
    const I = interestRows(accruals, 1234.5678)
    expect(I.rows.map((r) => [r.from, r.to, r.days, r.product])).toEqual([
      ["2026-10-01", "2026-10-31", 31, 3100000],
      ["2026-11-01", "2026-11-30", 30, 3000000],
    ])
    const daily = Math.round((100000 * 7 / 100 / 365) * 10000) / 10000 // 19.1781
    expect(I.rows[0].interest).toBe(Math.round(daily * 31 * 100) / 100)
    expect(I.progressiveBefore).toBe(1234.57)
    expect(I.rows[1].progressive).toBe(Math.round((1234.57 + I.rows[0].interest + I.rows[1].interest) * 100) / 100)
    expect(I.progressiveTotal).toBe(I.rows[1].progressive)
    expect(I.totalInterest).toBe(Math.round((I.rows[0].interest + I.rows[1].interest) * 100) / 100)
  })

  it("only accrual inside the period is listed; interest is never added to the balance", () => {
    const accruals = [dayEnd("2026-10-31", 500000, 7.75), dayEnd("2026-11-15", 500000, 7.75), dayEnd("2026-12-01", 500000, 7.75)]
    const l = buildDepositLedger(input({ currentBalance: 500000, openingDate: "2026-10-01", accruals, accruedBefore: 106.1644, lastAccrualDate: "2026-12-01" }))
    expect(l.interest.rows).toHaveLength(1)
    expect(l.interest.rows[0].from).toBe("2026-11-15")
    expect(l.interest.progressiveBefore).toBe(106.16)
    expect(l.closing).toBe(500000)
    expect(l.notes.some((n) => n.includes("recorded for 1 of the 30 days") && n.includes("last recorded on 01-12-2026"))).toBe(true)
  })

  it("no accrual note when every open day was accrued; closed deposits count days to the closure", () => {
    // The Day End accrues active deposits only: 10th–19th, closed on the 20th
    const accruals = daysOf("2026-11-10", "2026-11-19").map((d) => dayEnd(d, 500000, 7.75))
    const l = buildDepositLedger(
      input({ currentBalance: 0, openingDate: "2026-11-10", closedDate: "2026-11-20", txns: [dep("2026-11-10", 500000), closure("2026-11-20", 500000)], accruals })
    )
    expect(l.notes.some((n) => n.startsWith("Day End"))).toBe(false)
  })

  it("no accrual at all", () => {
    const I = interestRows([], 0)
    expect([I.rows.length, I.totalProduct, I.totalInterest, I.progressiveTotal]).toEqual([0, 0, 0, 0])
  })
})

describe("particulars", () => {
  it("names the mode, closure and instalments", () => {
    expect(particularsOf(dep("2026-11-01", 1))).toBe("By Cash")
    expect(particularsOf(dep("2026-11-01", 1, { voucherType: "TRANSFER" }))).toBe("By Transfer")
    expect(particularsOf(dep("2026-11-01", 1, { voucherType: "TRANSFER", savingsLeg: true, instalments: [1, 2, 3, 5] }))).toBe("By Transfer from SB A/c – Inst. 1–3, 5")
    expect(particularsOf(closure("2026-11-01", 1))).toBe("To Transfer (Closure)")
    expect(particularsOf(closure("2026-11-01", 1, { voucherType: "CASH" }))).toBe("To Cash (Closure)")
    expect(instalmentText([4, 1, 2, 2])).toBe("1–2, 4")
  })
  it("period text", () => {
    expect(periodText(24, 0)).toBe("24")
    expect(periodText(0, 45)).toMatch(/45/)
  })
})

// ── Print and Excel ──────────────────────────────────────────────────────────

const ACCOUNT: P4Particulars = {
  accountNo: "2310800102000007",
  membershipNo: "1045",
  schemeName: "Fixed Deposit – 24 Months",
  typeOfDeposit: "Term Deposit (Cumulative)",
  depositType: "TERM",
  openingDate: "2026-11-10",
  fromDate: "2026-11-10",
  maturityDate: "2028-11-10",
  periodMonths: "24",
  nameAndAddress: "Lakshmi Ramasamy Gounder\n14, Periyar Street, Attur, Salem - 636102",
  jointlyWith: "",
  interestRate: 7.75,
  amountDeposited: 500000,
  totalInterest: 80687.5,
  maturityValue: 580687.5,
  paymentInstructions: "",
  eOrS: "",
  nomineeName: "Karthik Ramasamy",
  nomineeRelation: "Son",
  nomineeAddress: "14, Periyar Street, Attur, Salem - 636102",
  nomineeMinor: "No",
  nomineeDobIfMinor: null,
  guardian: "",
  receiptNo: "",
  closedDate: null,
  status: "Active",
  photoId: null,
  liens: [{ loanNo: "000318", sanctionDate: "2026-11-06", releaseDate: null, initials: "MK" }],
}

function data(o: Partial<P4LedgerInput> = {}, account: Partial<P4Particulars> = {}): Proforma4Data {
  const accruals = daysOf("2026-11-10", "2026-11-29").map((d) => dayEnd(d, 500000, 7.75))
  return {
    ...NOV,
    societyName: "Test Society & Bank",
    generatedBy: "tester",
    generatedOn: new Date(2026, 11, 10, 13, 45, 58),
    account: { ...ACCOUNT, ...account },
    ledger: buildDepositLedger(input({ currentBalance: 500000, txns: [dep("2026-11-10", 500000)], accruals, ...o })),
  }
}

describe("printed ledger", () => {
  it("has the reference's header, boxes, headings, totals and page footer", () => {
    const html = buildProforma4Html(data())
    for (const s of [
      "Test Society &amp; Bank",
      "Deposit Ledger (Proforma 4)",
      "From Date :",
      "01-11-2026",
      "30-11-2026",
      "Scheme :",
      "Fixed Deposit – 24 Months",
      "Type of Deposit",
      "DUE ON",
      "10-11-2028",
      "PERIOD (MONTHS)",
      "Lakshmi Ramasamy Gounder",
      "(Affix Photo)",
      "Interest Rate in % p.a.",
      "7.75",
      "5,00,000.00",
      "5,80,687.50",
      "PARTICULARS OF LIEN",
      "000318",
      "06-11-2026",
      "Name of Nominee",
      "Karthik Ramasamy",
      "Name and Address of Guardian",
      "PARTICULARS/<br>Instalment",
      "DEPOSITED",
      "WITHDRAWN",
      "Initials of authorized person/s",
      "INTEREST PAYMENT / ACCRUAL",
      "Progressive total",
      "1,00,00,000.00",
      "2,123.29",
      ">Total<",
      "(Received Deposit Receipt No.)",
      "Signature",
      "Generated On : 10-12-2026 13:45:58",
      "Generated By : tester",
      "A/c No. : 2310800102000007",
      "Page 1 of ",
      "size: A4 landscape",
    ]) expect(html).toContain(s)
    expect(particularsRows(ACCOUNT)).toHaveLength(9)
    expect(nomineeRows(ACCOUNT)).toHaveLength(6)
  })

  it("says so when no accrual is recorded", () => {
    expect(buildProforma4Html(data({ accruals: [] }))).toContain("No interest accrual is recorded for this period.")
  })

  it("splits long ledgers over pages, repeats headings, keeps Total with the last line", () => {
    const txns = Array.from({ length: 90 }, (_, i) =>
      dep(`2026-11-${String((i % 28) + 1).padStart(2, "0")}`, 100, { instalments: [i + 1] })
    ).sort((a, b) => a.date.localeCompare(b.date))
    const d = data({ currentBalance: 9000, openingDate: "2026-11-01", txns })
    const html = buildProforma4Html(d)
    const pages = (html.match(/<section class="sheet">/g) ?? []).length
    expect(pages).toBeGreaterThan(2)
    expect(html).toContain(`Page ${pages} of ${pages}`)
    // Every line printed exactly once, transaction headings on every page that carries transactions
    expect((html.match(/<tr class="txn">/g) ?? []).length).toBe(90)
    const txnPages = html.split('<section class="sheet">').slice(1).filter((p) => p.includes('<tr class="txn">'))
    for (const p of txnPages) expect(p).toContain("Initials of authorized person/s")
    // Total row and closing block land on the last page
    const last = html.split('<section class="sheet">').at(-1)!
    expect(last).toContain("Generated By : tester")
  })

  it("pagination keeps Total with the row above it and the closing block with the last rows", () => {
    const d = data()
    const sections = p4Sections(d)
    const layout: Proforma4Layout = {
      bodyMm: 120,
      endMm: 30,
      sections: sections.map((s) => ({ headMm: 12, lineMm: s.lines.map(() => 8) })),
    }
    const pages = paginateProforma4(sections, layout)
    const seen = pages.flatMap((p) => p.segments.flatMap((sg) => sg.lines.map((l) => `${sg.section}:${l}`)))
    expect(seen).toEqual(sections.flatMap((s, si) => s.lines.map((_, i) => `${si}:${i}`)))
    expect(pages.at(-1)!.end).toBe(true)
    // The interest section's last two rows (data + Total) are on the same page
    const lastSeg = pages.flatMap((p) => p.segments).filter((sg) => sg.section === sections.length - 1).at(-1)!
    expect(lastSeg.lines.length).toBeGreaterThanOrEqual(2)
    expect(estimateProforma4Layout(d).sections).toHaveLength(5)
  })

  it("never splits the particulars or nominee box across pages", () => {
    const d = data()
    const sections = p4Sections(d)
    // Room for the particulars box, the lien table and only half the nominee box
    const layout: Proforma4Layout = {
      bodyMm: 151,
      endMm: 37,
      sections: sections.map((s, si) => ({ headMm: si === 0 ? 0.6 : 20, lineMm: s.lines.map(() => (si === 0 ? 10 : 5.3)) })),
    }
    const pages = paginateProforma4(sections, layout)
    for (const key of ["box", "nominee"]) {
      const si = sections.findIndex((s) => s.key === key)
      const segs = pages.flatMap((p) => p.segments).filter((sg) => sg.section === si)
      expect(segs).toHaveLength(1)
      expect(segs[0].lines).toHaveLength(sections[si].lines.length)
    }
  })
})

describe("Excel", () => {
  it("is well-formed, keeps amounts numeric with the Indian format, dates as dates", () => {
    const xml = buildProforma4Workbook(data())
    expect(xml).toContain('<Data ss:Type="Number">500000</Data>')
    expect(xml).toContain('<Data ss:Type="Number">10000000</Data>')
    expect(xml).toContain('<Data ss:Type="Number">2123.29</Data>')
    expect(xml).toContain('<Data ss:Type="Number">7.75</Data>')
    expect(xml).not.toMatch(/Type="String">[\d,]+\.\d\d</)
    expect(xml).toContain("[&gt;=10000000]")
    expect(xml).toContain('<Data ss:Type="DateTime">2026-11-10T00:00:00.000</Data>')
    expect(xml).toContain('ss:RefersTo="=\'Proforma 4\'!R1:R4"')
    expect(xml).toContain('x:Orientation="Landscape"')
    expect(xml).toContain("&amp;CPage &amp;P of &amp;N")
    expect(xml).toContain('<Data ss:Type="String">A/c No. : 2310800102000007</Data>')
    expect(xml).toContain('<Data ss:Type="String">000318</Data>')
    expect(xml).toContain("PARTICULARS OF LIEN")
    expect(xml).toContain("INTEREST PAYMENT / ACCRUAL")
    const open = (xml.match(/<Row[\s>/]/g) ?? []).length
    const close = (xml.match(/<\/Row>|<Row\/>|<Row [^>]*\/>/g) ?? []).length
    expect(open).toBe(close)
  })
})

describe("Reinvestment Deposit ledger", () => {
  const R = { reinvestment: true, typeOfDeposit: "Reinvestment Deposit", schemeName: "Term Deposit Cumulative", amountDeposited: 250000, totalInterest: 121462, maturityValue: 371462, interestRate: 8 }
  it("prints the reinvestment reference's title and type, with the same layout", () => {
    const d = data({}, R)
    const html = buildProforma4Html(d)
    expect(html).toContain("Deposit Ledger (Reinvestment Deposit) (Proforma 4)")
    expect(html).not.toContain(">Deposit Ledger (Proforma 4)<")
    expect(html).toContain("<td>Reinvestment Deposit</td>")
    for (const s of ["2,50,000.00", "1,21,462.00", "3,71,462.00", "PARTICULARS OF LIEN", "INTEREST PAYMENT / ACCRUAL", "(Received Deposit Receipt No.)", "Page 1 of"]) expect(html).toContain(s)
    expect(p4Title(d.account)).toBe("Deposit Ledger (Reinvestment Deposit) (Proforma 4)")
    expect(proforma4FileTitle(d)).toMatch(/^Proforma-4-Reinvestment-Deposit-Ledger-/)
  })
  it("Excel carries the reinvestment title; other deposits keep the standard one", () => {
    expect(buildProforma4Workbook(data({}, R))).toContain(">Deposit Ledger (Reinvestment Deposit) (Proforma 4)<")
    expect(buildProforma4Workbook(data())).toContain(">Deposit Ledger (Proforma 4)<")
    expect(p4Title(ACCOUNT)).toBe("Deposit Ledger (Proforma 4)")
  })
})
