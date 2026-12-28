import { describe, it, expect } from "vitest"
import { a13PeriodText, buildAnnexure13, monthStartOf, rowOfMemberType, type A13Member, type A13ShareTxn } from "./mis-annexure-13"
import { buildA13Workbook } from "./mis-annexure-13-excel"
import { A13_NA_NOTE, a13Amount, a13Cells, a13FileTitle, buildA13Html, type A13Data } from "../print/mis-annexure-13"
import { REPORT_LOGO_PATH } from "../print/report-logo"

const TO = "2026-11-30"
let seq = 0
const member = (o: Partial<A13Member> = {}): A13Member => ({
  membershipNo: String(++seq),
  memberType: "INDIVIDUAL",
  joinDate: "2025-06-01",
  closeDate: null,
  status: "ACTIVE",
  ...o,
})
const sh = (membershipNo: string, date: string, credit: number, debit = 0): A13ShareTxn => ({ membershipNo, date, credit, debit })
const line = (r: ReturnType<typeof buildAnnexure13>, key: string) => r.lines.find((l) => l.key === key)!

describe("MIS Annexure XIII — figures", () => {
  it("month of the To Date; row by member type", () => {
    expect(monthStartOf(TO)).toBe("2026-11-01")
    expect(rowOfMemberType("INDIVIDUAL")).toBe("individuals")
    expect(rowOfMemberType(" individual ")).toBe("individuals")
    expect(rowOfMemberType("PLDB")).toBe("others")
    expect(rowOfMemberType(null)).toBe("others")
  })

  it("members: upto previous month, addition, reduction and total at the month boundaries", () => {
    const r = buildAnnexure13({
      to: TO,
      shares: [],
      members: [
        member({ joinDate: "2026-10-31" }), // previous
        member({ joinDate: "2026-11-01" }), // addition
        member({ joinDate: "2026-11-30" }), // addition (last day)
        member({ joinDate: "2026-12-01" }), // after: nowhere
        member({ joinDate: "2025-01-01", closeDate: "2026-10-31", status: "CLOSED" }), // gone before the month
        member({ joinDate: "2025-01-01", closeDate: "2026-11-01", status: "CLOSED" }), // previous + reduction
        member({ memberType: "PLDB" }), // others, previous
        member({ status: "CLOSED" }), // no close date: left out
      ],
    })
    expect(line(r, "individuals").members).toEqual({ previous: 2, addition: 2, reduction: 1, total: 3 })
    expect(line(r, "others").members).toEqual({ previous: 1, addition: 0, reduction: 0, total: 1 })
    expect(line(r, "government").members).toEqual({ previous: 0, addition: 0, reduction: 0, total: 0 })
    expect(line(r, "total").members).toEqual({ previous: 3, addition: 2, reduction: 1, total: 4 })
    expect(r.reconciled).toBe(true)
    expect(r.closedWithoutDate).toBe(1)
  })

  it("share capital in paise: before the month, deposits and withdrawals in it", () => {
    const a = member({ membershipNo: "A" })
    const b = member({ membershipNo: "B", memberType: "PLDB" })
    const r = buildAnnexure13({
      to: TO,
      members: [a, b],
      shares: [
        sh("A", "2026-03-31", 824_000_000), // ₹82,40,000 opening
        sh("A", "2026-10-31", 0, 100_000), // withdrawn before the month
        sh("A", "2026-11-01", 5_250_000),
        sh("A", "2026-11-30", 0, 800_000),
        sh("A", "2026-12-01", 999_999), // after the To Date: ignored
        sh("B", "2026-04-10", 150_000_000),
        sh("Z", "2026-11-15", 1_000), // no membership: Others
      ],
    })
    expect(line(r, "individuals").capital).toEqual({ previous: 823_900_000, addition: 5_250_000, reduction: 800_000, total: 828_350_000 })
    expect(line(r, "others").capital).toEqual({ previous: 150_000_000, addition: 1_000, reduction: 0, total: 150_001_000 })
    expect(line(r, "total").capital.total).toBe(978_351_000)
    expect(r.sharesWithoutMember).toBe(1)
    expect(a13Amount(828_350_000)).toBe("8,283.50")
    expect(r.lines.every((l) => l.planPercent === null)).toBe(true)
  })

  it("period text: month ended, or part of the month", () => {
    expect(a13PeriodText(TO)).toBe("For The Month Ended : 30-11-2026")
    expect(a13PeriodText("2026-11-15")).toBe("For The Period : 01-11-2026 to 15-11-2026")
    expect(a13PeriodText("2028-02-29")).toBe("For The Month Ended : 29-02-2028")
  })
})

describe("MIS Annexure XIII — print and Excel", () => {
  const data: A13Data = {
    to: TO,
    societyName: "No 245. Test PCARD Bank",
    generatedBy: "clerk",
    generatedOn: new Date(2026, 11, 12, 12, 20, 15),
    report: buildAnnexure13({ to: TO, members: [member({ membershipNo: "A" })], shares: [sh("A", "2026-03-31", 824_000_000)] }),
  }

  it("cells: counts, Rs.'000 amounts and N.A. for % to plan", () => {
    expect(a13Cells(data.report.lines[0])).toEqual(["1", "0", "0", "1", "8,240.00", "0.00", "0.00", "8,240.00", "N.A."])
  })

  it("print: logo top-left, headings and rows as the reference, one page", () => {
    const html = buildA13Html(data)
    expect(html.indexOf(REPORT_LOGO_PATH)).toBeLessThan(html.indexOf('class="titles"'))
    for (const t of [
      "No 245. Test PCARD Bank",
      "Growth In Share Capital (MIS Annexure XIII)",
      "For The Month Ended : 30-11-2026",
      "(Amt. Rs.&#39;000)",
      "Share Capital",
      "No. of members",
      "Share Capital (Amount)",
      "Total No. (col. 3 + Col. 4 - Col. 5)",
      "Total Amount at the end of the month (7 + 8 - 9)",
      "% achievement to plan",
      "Regular Members - individuals",
      "State Government",
      "Others",
      "Generated On : 12-12-2026 12:20:15",
      "1 of 1",
    ]) expect(html).toContain(t)
    expect(html).toContain(A13_NA_NOTE.replace(/'/g, "&#39;"))
  })

  it("Excel: amounts in thousands as numbers, numbered headings 1 … 11", () => {
    const x = buildA13Workbook(data)
    expect(x).toContain("For The Month Ended : 30-11-2026")
    expect(x).toContain('<Data ss:Type="Number">8240</Data>')
    expect(x).toContain('<Data ss:Type="String">N.A.</Data>')
    for (let i = 1; i <= 11; i++) expect(x).toContain(`<Cell ss:StyleID="hnum"><Data ss:Type="Number">${i}</Data></Cell>`)
  })

  it("file name", () => {
    expect(a13FileTitle(data)).toBe("MIS-Annexure-XIII-Growth-In-Share-Capital-30-11-2026")
  })
})
