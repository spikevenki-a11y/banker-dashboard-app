import { describe, expect, it } from "vitest"
import { buildRegister, isGoldLoanType, lodgementOf, withdrawalOf, type P24Event, type P24Loan } from "./proforma-24"
import { buildProforma24Html, estimateProforma24Layout, paginateProforma24, proforma24FileTitle, type Proforma24Data } from "@/lib/print/proforma-24"
import { buildProforma24Workbook } from "./proforma-24-excel"

let seq = 0
const ev = (date: string, voucherStatus: string | null = "COMPLETED"): P24Event => ({ date, seq: `${date}T10:00:00.${String(++seq).padStart(6, "0")}`, voucherNo: String(seq), voucherStatus })
const loan = (loanNo: string, lodged: string | P24Event[], o: Partial<P24Loan> = {}): P24Loan => ({
  loanNo,
  schemeName: "Jewel Loan",
  bags: 1,
  packets: [`P${loanNo}`],
  items: 2,
  netWeight: 20,
  disbursements: typeof lodged === "string" ? [ev(lodged)] : lodged,
  status: "ACTIVE",
  lastRepayment: null,
  ...o,
})
const closed = (loanNo: string, lodged: string, out: string, o: Partial<P24Loan> = {}) => {
  const d = ev(lodged)
  return loan(loanNo, [d], { status: "CLOSED", lastRepayment: ev(out), ...o })
}

describe("movements", () => {
  it("gold loan types", () => {
    expect(isGoldLoanType("GOLD LOAN")).toBe(true)
    expect(isGoldLoanType("gold_loan")).toBe(true)
    expect(isGoldLoanType("Long Term")).toBe(false)
  })

  it("lodged on the passed disbursement, withdrawn on the passed closing collection", () => {
    const l = closed("611", "2026-03-02", "2026-11-27")
    expect(lodgementOf(l)?.date).toBe("2026-03-02")
    expect(withdrawalOf(l)?.date).toBe("2026-11-27")
    // repaid in part but not closed: the gold stays
    expect(withdrawalOf(loan("612", "2026-03-02", { lastRepayment: ev("2026-11-27") }))).toBeNull()
  })

  it("reproduces the reference: opening carried forward, two lodgements, one withdrawal", () => {
    const opening = Array.from({ length: 317 }, (_, i) => loan(String(100 + i), "2025-06-01"))
    const g = buildRegister(
      [...opening.slice(0, 316), closed("000611", "2026-02-10", "2026-11-27"), loan("000742", "2026-11-12"), loan("000755", "2026-11-21")],
      "2026-11-01",
      "2026-11-30"
    )
    expect(g.opening).toBe(317)
    expect(g.rows.map((r) => [r.sno, r.kind, r.date, r.loanNo, r.bags, r.inSafe])).toEqual([
      [1, "LODGED", "2026-11-12", "000742", 1, 318],
      [2, "LODGED", "2026-11-21", "000755", 1, 319],
      [3, "WITHDRAWN", "2026-11-27", "000611", 1, 318],
    ])
    expect([g.lodged, g.withdrawn, g.closing]).toEqual([2, 1, 318])
    expect(g.reconciled).toBe(true)
  })

  it("counts every gold packet of a loan, lodged and withdrawn together; items in a bag do not add bags", () => {
    const g = buildRegister(
      [loan("1", "2026-11-03", { bags: 3, packets: ["A", "B", "C"], items: 9 }), closed("2", "2026-11-04", "2026-11-20", { bags: 2, items: 5 })],
      "2026-11-01",
      "2026-11-30"
    )
    expect(g.rows.map((r) => [r.kind, r.loanNo, r.bags, r.inSafe])).toEqual([
      ["LODGED", "1", 3, 3],
      ["LODGED", "2", 2, 5],
      ["WITHDRAWN", "2", 2, 3],
    ])
    expect([g.opening, g.lodged, g.withdrawn, g.closing]).toEqual([0, 5, 2, 3])
  })

  it("leaves out pending, rejected and voucher-less movements and says so", () => {
    const g = buildRegister(
      [
        loan("10", [ev("2026-11-05", "PENDING")]),
        loan("11", [ev("2026-11-06", "REJECTED")]),
        loan("12", [ev("2026-11-07", null)]),
        loan("13", "2026-10-01", { status: "CLOSED", lastRepayment: ev("2026-11-10", "PENDING") }),
        loan("14", "2026-10-01", { status: "CLOSED", lastRepayment: ev("2026-11-11", "REJECTED") }),
        // rejected first, re-disbursed and passed later: lodged on the passed one
        loan("15", [ev("2026-11-02", "REJECTED"), ev("2026-11-03")]),
      ],
      "2026-11-01",
      "2026-11-30"
    )
    expect(g.opening).toBe(2)
    expect(g.rows.map((r) => [r.kind, r.loanNo, r.date])).toEqual([["LODGED", "15", "2026-11-03"]])
    expect(g.excluded.map((e) => [e.loanNo, e.event, e.reason])).toEqual([
      ["10", "LODGEMENT", "PENDING"],
      ["11", "LODGEMENT", "REJECTED"],
      ["12", "LODGEMENT", "NO_VOUCHER"],
      ["13", "WITHDRAWAL", "PENDING"],
      ["14", "WITHDRAWAL", "REJECTED"],
    ])
    expect(g.closing).toBe(3)
    expect(g.notes.join(" ")).toContain("awaiting verification")
  })

  it("does not count loans with no gold packet record and reports them", () => {
    const g = buildRegister([loan("20", "2026-11-05", { bags: 0, packets: [] }), loan("21", "2026-11-06")], "2026-11-01", "2026-11-30")
    expect(g.lodged).toBe(1)
    expect(g.noPacket.map((p) => p.loanNo)).toEqual(["20"])
    expect(g.notes.join(" ")).toContain("no gold security (packet) record")
  })

  it("a period with no movements carries the bags in the safe through", () => {
    const g = buildRegister([loan("30", "2026-01-05", { bags: 2 }), closed("31", "2026-01-05", "2026-12-20")], "2026-11-01", "2026-11-30")
    expect(g.rows).toEqual([])
    expect([g.opening, g.lodged, g.withdrawn, g.closing]).toEqual([3, 0, 0, 3])
  })

  it("orders same-day movements by entry, a loan lodged and closed on one day appears twice, and duplicates count once", () => {
    const first = closed("40", "2026-11-09", "2026-11-09")
    const a = loan("41", "2026-11-09")
    const g = buildRegister([first, a, a], "2026-11-01", "2026-11-30")
    expect(g.rows.map((r) => [r.kind, r.loanNo, r.inSafe])).toEqual([
      ["LODGED", "40", 1],
      ["WITHDRAWN", "40", 0],
      ["LODGED", "41", 1],
    ])
    expect(g.closing).toBe(1)
  })

  it("checks the closing stock against the gold of open loans and reports a difference", () => {
    const ok = buildRegister([loan("50", "2026-11-02"), closed("51", "2026-11-02", "2026-11-15")], "2026-11-01", "2026-11-30", { custodyCheck: true })
    expect(ok.custody).toEqual({ loans: 1, bags: 1 })
    expect(ok.reconciled).toBe(true)
    const off = buildRegister([loan("52", "2026-11-02", { status: "CLOSED", lastRepayment: ev("2026-11-20", "PENDING") })], "2026-11-01", "2026-11-30", { custodyCheck: true })
    expect(off.closing).toBe(1)
    expect(off.custody).toEqual({ loans: 0, bags: 0 })
    expect(off.reconciled).toBe(false)
    expect(off.notes.join(" ")).toContain("differ from the gold packets of open loans")
  })
})

describe("print and Excel", () => {
  const register = buildRegister(
    [...Array.from({ length: 316 }, (_, i) => loan(String(100 + i), "2025-06-01")), closed("000611", "2026-02-10", "2026-11-27"), loan("000742", "2026-11-12"), loan("000755", "2026-11-21")],
    "2026-11-01",
    "2026-11-30"
  )
  const data: Proforma24Data = {
    from: "2026-11-01",
    to: "2026-11-30",
    schemeName: "Jewel Loan",
    societyName: "No 245. Salem Primary Cooperative Agriculture & Rural Development Bank",
    generatedBy: "sldb00011",
    generatedOn: new Date(2026, 11, 10, 13, 45, 58),
    register,
  }

  it("prints the reference header, headings, rows, totals and note", () => {
    const html = buildProforma24Html(data)
    for (const s of [
      "Gold Stock Register (Proforma 24)",
      "From Date : 01-11-2026",
      "To : 30-11-2026",
      "Scheme :",
      "Jewel Loan",
      "Gold bags lodged",
      "Gold bags withdrawn",
      "Total No. of bags in safe",
      "Signature of Joint Custodians",
      "Date of lodgement",
      "Date of withdrawal",
      "Opening balance as on 01-11-2026",
      "12-11-2026",
      "000742",
      "27-11-2026",
      "Generated On : 10-12-2026 13:45:58",
      "Generated By : sldb00011",
      "(b) The register should be kept in safe custody under the responsibility of authorised officials",
      "Page 1 of 1",
    ])
      expect(html).toContain(s)
    expect(html).toMatch(/<td class="r">Total<\/td><td><\/td><td><\/td><td class="r">2<\/td><td><\/td><td><\/td><td class="r">1<\/td><td class="r">318<\/td>/)
    expect(proforma24FileTitle(data)).toBe("Proforma-24-Gold-Stock-Register-01-11-2026-to-30-11-2026")
  })

  it("repeats the headings on every page and keeps the Total with the last row and the Note", () => {
    const many = buildRegister(Array.from({ length: 60 }, (_, i) => loan(String(1000 + i), `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`)), "2026-11-01", "2026-11-30")
    const d = { ...data, register: many }
    const pages = paginateProforma24(d, estimateProforma24Layout(d))
    expect(pages.length).toBeGreaterThan(2)
    expect(pages.flat()).toEqual(Array.from({ length: 61 }, (_, i) => i))
    expect(pages[pages.length - 1].length).toBeGreaterThan(0)
    const html = buildProforma24Html(d)
    expect(html.match(/Gold bags lodged/g)).toHaveLength(pages.length)
    expect(html).toContain(`Page ${pages.length} of ${pages.length}`)
    expect(html.match(/class="tot"/g)).toHaveLength(1)
  })

  it("exports counts and dates as cell types in the reference layout", () => {
    const x = buildProforma24Workbook(data)
    expect(x).toContain('<Data ss:Type="DateTime">2026-11-12T00:00:00.000</Data>')
    expect(x).toContain('<Data ss:Type="String">000742</Data>')
    expect(x).toContain('<Data ss:Type="Number">318</Data>')
    expect(x).toContain('ss:MergeAcross="2"><Data ss:Type="String">Gold bags lodged</Data>')
    expect(x).toContain("Page &amp;P of &amp;N")
    expect(x).not.toMatch(/Type="Number">[\d,]*,\d/)
  })
})
