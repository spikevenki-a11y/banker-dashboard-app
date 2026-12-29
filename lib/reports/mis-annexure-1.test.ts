import { describe, it, expect } from "vitest"
import { A1_ROWS, annexure1Title, buildAnnexure1, loanBalances, type A1LedgerRow, type A1Member, type A1RowKey } from "./mis-annexure-1"
import { buildA1Workbook } from "./mis-annexure-1-excel"
import { A1_NOT_RECORDED_NOTE, a1Count, a1FileTitle, buildA1Html, type A1Data } from "../print/mis-annexure-1"
import { REPORT_LOGO_PATH } from "../print/report-logo"

const FROM = "2026-04-01"
const TO = "2026-11-30"

let seq = 0
const member = (o: Partial<A1Member> = {}): A1Member => ({
  membershipNo: String(++seq),
  joinDate: "2025-06-01",
  closeDate: null,
  status: "ACTIVE",
  gender: "male",
  casteCategory: "BC",
  religion: "Hinduism",
  ...o,
})
const tx = (o: Partial<A1LedgerRow> & Pick<A1LedgerRow, "loanNo" | "membershipNo" | "date">): A1LedgerRow => ({
  debit: 0,
  principal: 0,
  voucherStatus: "COMPLETED",
  ...o,
})

const row = (r: ReturnType<typeof buildAnnexure1>, key: A1RowKey) => r.lines.find((l) => l.key === key)!.cells
const build = (members: A1Member[], ledger: A1LedgerRow[] = [], defaulterLoans = new Set<string>()) =>
  buildAnnexure1({ from: FROM, to: TO, members, ledger, defaulterLoans })

describe("MIS Annexure I — members", () => {
  it("places members by join and close date, across the 31-03 / 01-04 boundary", () => {
    const r = build([
      member({ joinDate: "2026-03-31" }), // beginning, end
      member({ joinDate: "2026-04-01" }), // admitted, end
      member({ joinDate: "2026-11-30" }), // admitted (last day), end
      member({ joinDate: "2026-12-01" }), // after the period: nowhere
      member({ joinDate: "2025-01-01", closeDate: "2026-03-31", status: "CLOSED" }), // ceased before: nowhere
      member({ joinDate: "2025-01-01", closeDate: "2026-04-01", status: "CLOSED" }), // beginning + ceased
      member({ joinDate: "2026-05-01", closeDate: "2026-06-01", status: "CLOSED" }), // admitted + ceased
      member({ joinDate: "2025-01-01", closeDate: "2026-12-15", status: "CLOSED" }), // closed after: beginning, end
    ])
    expect(row(r, "start").total).toBe(3)
    expect(row(r, "admitted").total).toBe(3)
    expect(row(r, "ceased").total).toBe(2)
    expect(row(r, "end").total).toBe(4)
    expect(r.reconciled).toBe(true)
  })

  it("leaves CLOSED memberships with no close date and memberships with no join date out, and says so", () => {
    const r = build([member(), member({ status: "CLOSED" }), member({ joinDate: null })])
    expect(row(r, "start").total).toBe(1)
    expect(row(r, "end").total).toBe(1)
    expect(r.closedWithoutDate).toBe(1)
    expect(r.noJoinDate).toBe(1)
    expect(r.notes.join(" ")).toMatch(/1 closed membership\(s\) have no close date/)
    expect(r.reconciled).toBe(true)
  })

  it("SC/ST, minorities and women from the member record; unknown values count in Total only", () => {
    const r = build([
      member({ casteCategory: "SC", gender: "female" }),
      member({ casteCategory: "ST", religion: "Islam" }),
      member({ casteCategory: "MBC", religion: "Christianity", gender: "female" }),
      member({ casteCategory: null, religion: null, gender: null }),
    ])
    expect(row(r, "end")).toEqual({ sfmf: 0, others: 4, total: 4, scst: 2, minorities: 2, women: 2, sharecroppers: 0, shg: 0 })
    expect(r.gaps).toEqual({ caste: 1, gender: 1, religion: 1 })
  })

  it("row 1 and the unrecorded columns are 0, every member is under Others, and Col. 5 = Col. 3 + Col. 4", () => {
    const r = build([member(), member({ joinDate: "2026-05-01" })])
    expect(Object.values(row(r, "families")).every((v) => v === 0)).toBe(true)
    for (const l of r.lines) {
      expect(l.cells.sfmf).toBe(0)
      expect(l.cells.sharecroppers).toBe(0)
      expect(l.cells.shg).toBe(0)
      expect(l.cells.others).toBe(l.cells.total)
      expect((l.cells.sfmf ?? 0) + (l.cells.others ?? 0)).toBe(l.cells.total)
    }
    expect(row(r, "end").others).toBe(2)
    expect(r.lines.map((l) => l.no)).toEqual(A1_ROWS.map((x) => x.no))
  })
})

describe("MIS Annexure I — borrowers and defaulters", () => {
  const a = member({ membershipNo: "A", casteCategory: "SC" })
  const b = member({ membershipNo: "B", gender: "female" })
  const c = member({ membershipNo: "C" })
  const d = member({ membershipNo: "D" })

  const ledger: A1LedgerRow[] = [
    // A: disbursed before the year, part repaid → borrowing at both dates
    tx({ loanNo: "L1", membershipNo: "A", date: "2025-05-01", debit: 10_000_000 }),
    tx({ loanNo: "L1", membershipNo: "A", date: "2026-05-01", principal: 2_000_000 }),
    // A again: a second loan — still counted once
    tx({ loanNo: "L2", membershipNo: "A", date: "2026-06-01", debit: 500_000 }),
    // B: borrowing at the beginning, fully repaid in the year → not at the end
    tx({ loanNo: "L3", membershipNo: "B", date: "2025-09-01", debit: 1_000_000 }),
    tx({ loanNo: "L3", membershipNo: "B", date: "2026-07-01", principal: 1_000_000 }),
    // C: disbursed on the From Date → only at the end
    tx({ loanNo: "L4", membershipNo: "C", date: FROM, debit: 300_000 }),
    // D: disbursement voucher pending / rejected → no balance anywhere
    tx({ loanNo: "L5", membershipNo: "D", date: "2025-09-01", debit: 300_000, voucherStatus: "PENDING" }),
    tx({ loanNo: "L6", membershipNo: "D", date: "2025-09-01", debit: 300_000, voucherStatus: "REJECTED" }),
    tx({ loanNo: "L7", membershipNo: "D", date: "2025-09-01", debit: 300_000, voucherStatus: null }),
  ]

  it("loan balances count only verified rows, before / up to the cut-off", () => {
    expect(loanBalances(ledger, { before: FROM })).toEqual(new Map([["L1", 10_000_000], ["L3", 1_000_000]]))
    expect(loanBalances(ledger, { upTo: TO })).toEqual(new Map([["L1", 8_000_000], ["L2", 500_000], ["L3", 0], ["L4", 300_000]]))
    // a legacy verified status counts too
    expect(loanBalances([tx({ loanNo: "X", membershipNo: "A", date: FROM, debit: 100, voucherStatus: "posted" })], { upTo: TO }).get("X")).toBe(100)
  })

  it("borrowing members at the beginning and end; indebted = end", () => {
    const r = build([a, b, c, d], ledger)
    expect(row(r, "borrowStart").total).toBe(2) // A, B
    expect(row(r, "borrowEnd").total).toBe(2) // A, C
    expect(row(r, "borrowEnd").scst).toBe(1)
    expect(row(r, "borrowStart").women).toBe(1)
    expect(row(r, "indebted")).toEqual(row(r, "borrowEnd"))
    expect(r.ledgerExcluded).toBe(3)
    expect(r.ledgerNoVoucher).toBe(1)
    expect(r.notes.join(" ")).toMatch(/1 loan ledger row\(s\) have no GL voucher/)
    expect(r.notes.join(" ")).toMatch(/2 loan ledger row\(s\) whose voucher is pending or rejected/)
  })

  it("defaulters: overdue loans still outstanding, one count per member", () => {
    const r = build([a, b, c, d], ledger, new Set(["L1", "L2", "L3"]))
    // A (L1, L2) once; B's L3 is repaid, so B is not a defaulter
    expect(row(r, "defaulters").total).toBe(1)
    expect(row(r, "defaulters").scst).toBe(1)
  })

  it("a borrower with no membership record counts in Total only", () => {
    const r = build([a], [tx({ loanNo: "L9", membershipNo: "Z", date: "2026-05-01", debit: 100 })])
    expect(row(r, "borrowEnd")).toMatchObject({ total: 1, scst: 0, women: 0, minorities: 0 })
    expect(r.borrowersNotMembers).toBe(1)
  })
})

describe("MIS Annexure I — title, print and Excel", () => {
  it("title names the month end, or the period", () => {
    expect(annexure1Title(FROM, TO)).toBe("Coverage Of Membership For The Month Ended 30-11-2026 (MIS Annexure I)")
    expect(annexure1Title(FROM, "2026-11-29")).toBe("Coverage Of Membership For The Period 01-04-2026 to 29-11-2026 (MIS Annexure I)")
    expect(annexure1Title(FROM, "2028-02-29")).toBe("Coverage Of Membership For The Month Ended 29-02-2028 (MIS Annexure I)")
  })

  it("counts use Indian grouping; N.A. for unrecorded", () => {
    expect(a1Count(4179)).toBe("4,179")
    expect(a1Count(123456)).toBe("1,23,456")
    expect(a1Count(0)).toBe("0")
    expect(a1Count(null)).toBe("N.A.")
  })

  const data: A1Data = {
    from: FROM,
    to: TO,
    societyName: "No 245. Test PCARD Bank",
    generatedBy: "clerk",
    generatedOn: new Date(2026, 11, 12, 12, 20, 15),
    report: build([member({ casteCategory: "SC" }), member({ joinDate: "2026-05-01", gender: "female" })]),
  }

  it("print: logo top-left, society, title, dates, scheme, all rows and columns, one page", () => {
    const html = buildA1Html(data)
    expect(html.indexOf(REPORT_LOGO_PATH)).toBeLessThan(html.indexOf('class="titles"'))
    for (const t of [
      "No 245. Test PCARD Bank",
      "Coverage Of Membership For The Month Ended 30-11-2026 (MIS Annexure I)",
      "From Date : 01-04-2026",
      "To : 30-11-2026",
      "Scheme :",
      "All Members",
      "Of the Total",
      "Share croppers / Oral Lessees / Tenant Farmers",
      "Total No. of defaulters",
      "Generated On : 12-12-2026 12:20:15",
      "Generated By : clerk",
      "1 of 1",
      "size: A4 landscape",
    ]) expect(html).toContain(t)
    expect(html).toContain(A1_NOT_RECORDED_NOTE.replace(/'/g, "&#39;"))
    expect(html).not.toContain("N.A.")
    expect((html.match(/<tr class="(b)?"><td>/g) ?? []).length).toBe(9)
  })

  it("Excel: headings numbered 1 … 10, counts (including the unrecorded zeros) as numbers", () => {
    const x = buildA1Workbook(data)
    expect(x).toContain("Coverage Of Membership For The Month Ended 30-11-2026 (MIS Annexure I)")
    expect(x).toContain("From Date : 01-04-2026")
    expect(x).not.toContain('<Data ss:Type="String">N.A.</Data>')
    expect(x).toContain('<Data ss:Type="Number">0</Data>')
    expect(x).toContain('<Data ss:Type="String">Total No. of members at the end of the month under report</Data>')
    expect(x).toContain('<Layout x:Orientation="Landscape"')
    for (let i = 1; i <= 10; i++) expect(x).toContain(`<Cell ss:StyleID="hnum"><Data ss:Type="Number">${i}</Data></Cell>`)
  })

  it("file name", () => {
    expect(a1FileTitle(data)).toBe("MIS-Annexure-I-Coverage-Of-Membership-01-04-2026-to-30-11-2026")
  })
})
