import { describe, expect, it } from "vitest"
import {
  A5_CELLS,
  buildAnnexure5,
  fyStart,
  isMinority,
  isScSt,
  isWoman,
  parseSchemeParam,
  periodText,
  rowOfPurpose,
  schemeText,
  termOfLoanType,
  type A5Disbursement,
  type A5Line,
} from "./mis-annexure-5"
import { buildA5Html, cellAmt, cellNo, extraNotes, paginateA5, estimateA5Layout, tableLines, type A5Data } from "@/lib/print/mis-annexure-5"
import { buildA5Workbook } from "./mis-annexure-5-excel"

let seq = 0
const disb = (o: Partial<A5Disbursement> = {}): A5Disbursement => ({
  id: String(++seq),
  loanNo: o.loanNo ?? String(seq),
  date: "2026-06-10",
  amount: 100000,
  voucherStatus: "COMPLETED",
  voucherNo: "1",
  firstPassedDate: o.firstPassedDate === undefined ? (o.date ?? "2026-06-10") : o.firstPassedDate,
  schemeId: 5022,
  schemeName: "Tractor Loan",
  loanType: "Long Term",
  purposeRecorded: "5",
  purposeId: 5,
  purposeName: "Tractor",
  membershipNo: "100",
  borrowerName: "A",
  customerType: "individual",
  gender: "male",
  casteCategory: "BC",
  religion: "Hinduism",
  ...o,
})

const FROM = "2026-04-01"
const TO = "2026-11-30"
const row = (lines: A5Line[], label: string) => {
  const l = lines.find((x) => x.label === label)
  if (!l || l.kind === "section") throw new Error(`no row ${label}`)
  return l.cells
}

describe("classification helpers", () => {
  it("takes MT / LT only from the scheme's loan type", () => {
    expect(termOfLoanType("Medium Term")).toBe("MT")
    expect(termOfLoanType(" long_term ")).toBe("LT")
    expect(termOfLoanType("GOLD LOAN")).toBeNull()
    expect(termOfLoanType("Short Term")).toBeNull()
    expect(termOfLoanType(null)).toBeNull()
  })
  it("maps purpose master names to Annexure rows and leaves the rest unmapped", () => {
    expect(rowOfPurpose("Irrigation")).toBe("MI")
    expect(rowOfPurpose("Tractor")).toBe("FM")
    expect(rowOfPurpose(" sheep/goat ")).toBe("AH")
    expect(rowOfPurpose("Solar")).toBe("OA")
    expect(rowOfPurpose("House repair")).toBe("HO")
    expect(rowOfPurpose("Load auto")).toBe("NF")
    for (const p of ["Family expenses", "Marriage", "Medical", "Education", "Consumer goods", "Others", "SHG", "", null]) expect(rowOfPurpose(p)).toBeNull()
  })
  it("reads borrower categories from the recorded values only", () => {
    expect(isScSt("SC")).toBe(true)
    expect(isScSt("st")).toBe(true)
    expect(isScSt("MBC")).toBe(false)
    expect(isScSt("N/A")).toBeNull()
    expect(isScSt(null)).toBeNull()
    expect(isMinority("Islam")).toBe(true)
    expect(isMinority("Christianity")).toBe(true)
    expect(isMinority("Hinduism")).toBe(false)
    expect(isMinority("")).toBeNull()
    expect(isMinority("Something")).toBeNull()
    expect(isWoman("female")).toBe(true)
    expect(isWoman("male")).toBe(false)
    expect(isWoman("others")).toBe(false)
    expect(isWoman(null)).toBeNull()
  })
  it("parses the scheme filter and names it", () => {
    expect(parseSchemeParam(null)).toEqual({ kind: "ALL" })
    expect(parseSchemeParam("mt")).toEqual({ kind: "TERM", term: "MT" })
    expect(parseSchemeParam("5022")).toEqual({ kind: "SCHEME", schemeId: 5022 })
    expect(parseSchemeParam("x;drop")).toBeNull()
    expect(schemeText({ kind: "ALL" })).toBe("MT / LT Loans")
    expect(schemeText({ kind: "TERM", term: "LT" })).toBe("LT Loans")
    expect(schemeText({ kind: "SCHEME", schemeId: 1, schemeName: "Tractor Loan" })).toBe("Tractor Loan")
  })
  it("labels the period like the reference", () => {
    expect(fyStart("2026-11-30")).toBe("2026-04-01")
    expect(fyStart("2027-02-28")).toBe("2026-04-01")
    expect(periodText("2026-04-01", "2026-11-30")).toBe("For The Month Ended : 30-11-2026")
    expect(periodText("2026-05-01", "2026-11-30")).toBe("For The Period : 01-05-2026 to 30-11-2026")
    expect(periodText("2026-04-01", "2026-11-15")).toBe("For The Period : 01-04-2026 to 15-11-2026")
  })
})

describe("buildAnnexure5", () => {
  it("puts each loan in its purpose row with the category columns", () => {
    const r = buildAnnexure5(
      [
        disb({ amount: 540000 }),
        disb({ amount: 250000, purposeName: "Irrigation", purposeId: 19, casteCategory: "SC", gender: "female" }),
        disb({ amount: 125000.5, purposeName: "Dairy", religion: "Islam", gender: "female", loanType: "Medium Term" }),
        disb({ amount: 300000, purposeName: "House repair", casteCategory: "ST" }),
      ],
      FROM,
      TO
    )
    const fm = row(r.lines, "Farm Mechanisation")
    expect(fm.total).toEqual({ no: 1, paise: 54000000 })
    expect(fm.scst).toEqual({ no: 0, paise: 0 })
    expect(fm.sfmf).toBeNull()
    expect(fm.others).toBeNull()
    expect(fm.sharecroppers).toBeNull()
    expect(fm.shg).toBeNull()
    const mi = row(r.lines, "Minor Irrigation")
    expect(mi.scst).toEqual({ no: 1, paise: 25000000 })
    expect(mi.women).toEqual({ no: 1, paise: 25000000 })
    const ah = row(r.lines, "Animal Husbandry - (DD / Poultry / Sheep / Goat / Piggery, etc.)")
    expect(ah.minorities).toEqual({ no: 1, paise: 12500050 })
    expect(row(r.lines, "Total (A)").total).toEqual({ no: 3, paise: 54000000 + 25000000 + 12500050 })
    expect(row(r.lines, "Grand Total (B)").total).toEqual({ no: 1, paise: 30000000 })
    expect(row(r.lines, "Grand Total (B)").scst).toEqual({ no: 1, paise: 30000000 })
    expect(row(r.lines, "Total (A + B)").total).toEqual({ no: 4, paise: 121500050 })
    expect(row(r.lines, "Total (A + B)").women).toEqual({ no: 2, paise: 37500050 })
    expect(row(r.lines, "Under SGSY").total).toBeNull()
    expect(r.reconciled).toBe(true)
    expect(r.control).toEqual({ no: 4, paise: 121500050 })
  })

  it("keeps the reference's row order and sections", () => {
    const r = buildAnnexure5([], FROM, TO)
    expect(r.lines.map((l) => `${l.no}|${l.label}`)).toEqual([
      "I|Term Loans - Agriculture and allied",
      "1|Minor Irrigation",
      "2|Land Development",
      "3|Farm Mechanisation",
      "4|Plantation / Horticulture",
      "5|Animal Husbandry - (DD / Poultry / Sheep / Goat / Piggery, etc.)",
      "6|Fisheries",
      "7|Forestry and Wasteland Development",
      "8|Storage and Market yards",
      "9|Other agricultural and allied activities (Solar Fencing / Dryer)",
      "|Total (A)",
      "II|Term Loans - Non Agriculture",
      "1|Non Farm Sector Advances",
      "2|Housing",
      "3|Other Priority Sector Advances (excluding housing)",
      "|Grand Total (B)",
      "III|Total (A + B)",
      "IV|Of the Grand Total",
      "1|Under SGSY",
      "2|Other Govt. Sponsored Programmes",
    ])
    expect(row(r.lines, "Total (A + B)").total).toEqual({ no: 0, paise: 0 })
    expect(r.reconciled).toBe(true)
    expect(r.notes).toEqual([])
  })

  it("leaves out short term / gold schemes, dates outside the period and duplicates", () => {
    const d = disb()
    const r = buildAnnexure5(
      [d, { ...d }, disb({ loanType: "GOLD LOAN" }), disb({ loanType: "Short Term" }), disb({ date: "2026-03-31", firstPassedDate: "2026-03-31" }), disb({ date: "2026-12-01", firstPassedDate: "2026-12-01" })],
      FROM,
      TO
    )
    expect(row(r.lines, "Total (A + B)").total).toEqual({ no: 1, paise: 10000000 })
    expect(r.excluded).toEqual([])
  })

  it("counts only disbursements whose voucher was passed, and reports the rest", () => {
    const r = buildAnnexure5(
      [
        disb({ amount: 1000 }),
        disb({ amount: 2000, voucherStatus: "PENDING", firstPassedDate: null }),
        disb({ amount: 3000, voucherStatus: "REJECTED", firstPassedDate: null }),
        disb({ amount: 4000, voucherStatus: null, firstPassedDate: null }),
      ],
      FROM,
      TO
    )
    expect(row(r.lines, "Total (A + B)").total).toEqual({ no: 1, paise: 100000 })
    expect(r.excluded.map((e) => [e.reason, e.paise])).toEqual([
      ["PENDING", 200000],
      ["REJECTED", 300000],
      ["NO_VOUCHER", 400000],
    ])
    expect(r.notes.some((n) => n.includes("awaiting voucher verification"))).toBe(true)
    expect(r.notes.some((n) => n.includes("rejected"))).toBe(true)
    expect(r.notes.some((n) => n.includes("no disbursement voucher"))).toBe(true)
    expect(r.reconciled).toBe(true)
  })

  it("counts a loan once and adds every passed tranche of the period to the amount", () => {
    const r = buildAnnexure5(
      [
        disb({ loanNo: "L1", date: "2026-05-01", firstPassedDate: "2026-05-01", amount: 100000 }),
        disb({ loanNo: "L1", date: "2026-07-01", firstPassedDate: "2026-05-01", amount: 50000 }),
        // second tranche of a loan first disbursed in the previous year: amount only
        disb({ loanNo: "L2", date: "2026-06-01", firstPassedDate: "2025-12-01", amount: 70000 }),
      ],
      FROM,
      TO
    )
    expect(row(r.lines, "Farm Mechanisation").total).toEqual({ no: 1, paise: 22000000 })
    expect(r.loans.find((l) => l.loanNo === "L2")?.counted).toBe(false)
    expect(r.notes.some((n) => n.includes("first disbursed before the period"))).toBe(true)
    expect(r.reconciled).toBe(true)
  })

  it("never puts a loan with a missing or unmapped purpose into a row, and reconciles with it", () => {
    const r = buildAnnexure5(
      [
        disb({ amount: 1000 }),
        disb({ amount: 2000, purposeRecorded: "", purposeId: null, purposeName: null }),
        disb({ amount: 3000, purposeRecorded: "Housing", purposeId: null, purposeName: null }),
        disb({ amount: 4000, purposeRecorded: "22", purposeId: 22, purposeName: "Medical" }),
      ],
      FROM,
      TO
    )
    expect(row(r.lines, "Total (A + B)").total).toEqual({ no: 1, paise: 100000 })
    expect(row(r.lines, "Housing").total).toEqual({ no: 0, paise: 0 })
    expect(r.unclassified.map((u) => u.why)).toEqual([
      "No purpose recorded on the loan application",
      'Purpose "Housing" is not in the loan purpose master',
      'Purpose "Medical" is not mapped to an Annexure V row',
    ])
    expect(r.control).toEqual({ no: 4, paise: 1000000 })
    expect(r.reconciled).toBe(true)
    expect(extraNotes(r).some((n) => n.startsWith("Not shown above") && n.includes("No. 3") && n.includes("Amt. 9.00"))).toBe(true)
  })

  it("does not guess categories that are not recorded", () => {
    const r = buildAnnexure5(
      [
        disb({ casteCategory: null, gender: null, religion: null }),
        disb({ customerType: "organization", gender: "female", casteCategory: "N/A" }),
      ],
      FROM,
      TO
    )
    const t = row(r.lines, "Total (A + B)")
    expect(t.total?.no).toBe(2)
    expect(t.scst?.no).toBe(0)
    expect(t.women?.no).toBe(0)
    expect(t.minorities?.no).toBe(0)
    expect(r.gaps).toEqual({ caste: 2, gender: 1, religion: 1 })
    expect(r.notes.some((n) => n.startsWith("Caste category is not recorded for 2"))).toBe(true)
  })
})

describe("print and Excel", () => {
  const report = buildAnnexure5(
    [disb({ amount: 540000 }), disb({ amount: 1234567.89, purposeName: "Irrigation", casteCategory: "SC" }), disb({ amount: 500, purposeName: "Medical" })],
    FROM,
    TO
  )
  const data: A5Data = {
    from: FROM,
    to: TO,
    periodText: periodText(FROM, TO),
    schemeName: "MT / LT Loans",
    societyName: "No 245. Salem Primary Cooperative Agriculture & Rural Development Bank",
    generatedBy: "sldb00011",
    generatedOn: new Date(2026, 11, 12, 12, 20, 15),
    report,
  }

  it("shows counts, Rs.'000 amounts and N.A.", () => {
    expect(cellNo(null)).toBe("N.A.")
    expect(cellAmt(null)).toBe("N.A.")
    expect(cellAmt({ no: 1, paise: 123456789 })).toBe("1,234.57")
    expect(cellAmt({ no: 1, paise: 0 })).toBe("0.00")
  })

  it("prints the reference header, table and footer on one landscape page", () => {
    const html = buildA5Html(data)
    expect(html).toContain("size: A4 landscape")
    expect(html).toContain("Medium And Long Term Loans Issued During The Year According To Categories Of Borrowers (MIS Annexure V)")
    expect(html).toContain("For The Month Ended : 30-11-2026")
    expect(html).toContain("Scheme :")
    expect(html).toContain("(Amt. Rs.&#39;000)")
    expect(html).toContain("Share croppers / Oral Lessees / Tenant Farmers")
    expect(html).toContain("Generated On : 12-12-2026 12:20:15")
    expect(html).toContain("Generated By : sldb00011")
    expect(html).toContain('<span class="pl">Page :</span><span class="pn">1 of 1</span>')
    expect(html).toContain("1,234.57")
    expect(html).toContain("Not shown above")
    expect((html.match(/<section class="sheet">/g) ?? []).length).toBe(1)
  })

  it("repeats the header and headings when the table runs over pages, keeping totals with their rows", () => {
    const layout = { ...estimateA5Layout(data), bodyMm: 100 }
    const pages = paginateA5(data, layout)
    expect(pages.length).toBeGreaterThan(1)
    const lines = tableLines(data)
    for (const p of pages) expect(lines[p[0]].stick).toBe(false)
    expect(pages.flat()).toEqual(lines.map((_, i) => i))
    const html = buildA5Html(data, layout)
    expect((html.match(/<thead>/g) ?? []).length).toBe(pages.length)
    expect(html).toContain(`1 of ${pages.length}`)
    expect(html.match(/Generated On/g)?.length).toBe(1)
  })

  it("exports numbers, not formatted strings, in the reference layout", () => {
    const x = buildA5Workbook(data)
    expect(x).toContain('x:Orientation="Landscape"')
    expect(x).toContain("Print_Titles")
    expect(x).toContain('<Data ss:Type="Number">1234.56789</Data>')
    expect(x).toContain('<Data ss:Type="Number">540</Data>')
    expect(x).toContain('<Data ss:Type="String">N.A.</Data>')
    expect(x).not.toMatch(/<Data ss:Type="String">[\d,]+\.\d\d<\/Data>/)
    expect(x).toContain("Of the Total")
    expect(x).toContain("MergeDown")
    // 18 numbered columns
    for (let i = 1; i <= 18; i++) expect(x).toContain(`<Data ss:Type="Number">${i}</Data>`)
    expect(A5_CELLS).toHaveLength(8)
  })
})
