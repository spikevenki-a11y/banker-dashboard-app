import { describe, it, expect } from "vitest"
import {
  addressText,
  ageOn,
  buildHistory,
  genderText,
  membershipNoFilter,
  nomineeItems,
  sortRegister,
  type P2Entry,
  type P2Member,
} from "./proforma-2"
import { buildProforma2Workbook } from "./proforma-2-excel"
import {
  amt,
  buildProforma2Html,
  cardRows,
  estimateProforma2Layout,
  paginateProforma2,
  printBlocks,
  proforma2FileTitle,
  proforma2PeriodLines,
  type Proforma2Data,
} from "../print/proforma-2"

const FROM = "2026-11-01"
const TO = "2026-11-30"

const entry = (date: string, kind: P2Entry["kind"], amount: number, remark = "", initials = "SK", membershipNo = "023456"): P2Entry =>
  ({ membershipNo, date, kind, amount, remark, initials })

function member(p: Partial<P2Member> & { membershipNo: string }): P2Member {
  return {
    joinDate: "2026-11-05", status: "ACTIVE", customerCode: "C1", boardResolution: "", name: "", gender: "", dateOfBirth: null,
    fatherOrHusbandName: "", qualification: "", community: "", occupation: "", address: "", rationCardNo: "", voterId: "", pan: "",
    sbAccountNos: "", telephone: "", nomineeNameAndAddress: "", nomineeRelation: "", nomineeDobIfMinor: null, nominationDate: null,
    photoId: null, history: [], ...p,
  }
}

// The reference sheet's member
const REFERENCE = member({
  membershipNo: "023456",
  boardResolution: "BR 42 / 02-04-2025",
  name: "Murugesan Palanisamy",
  gender: "Male",
  dateOfBirth: "1972-06-14",
  fatherOrHusbandName: "Palanisamy Ramasamy",
  qualification: "SSLC",
  community: "BC",
  occupation: "Agriculture",
  address: "12, Mettu Street, Omalur, Salem - 636455",
  rationCardNo: "33G0451278",
  voterId: "TNX1458723",
  pan: "ABCPM1234K",
  sbAccountNos: "000812",
  telephone: "98430 12345",
  nomineeNameAndAddress: "Saraswathi Murugesan, 12, Mettu Street, Omalur",
  nomineeRelation: "Wife",
  nominationDate: "2025-04-05",
  history: buildHistory([
    entry("2025-04-05", "share", 20000),
    entry("2025-04-05", "loan", 850000, "Tractor Loan"),
    entry("2026-11-05", "share", 5000),
    entry("2026-11-05", "loan", 180000, "Solar Fencing Loan"),
    entry("2026-11-05", "deposit", 300000, "FD"),
  ]).get("023456")!,
})

describe("Membership Register — the reference member", () => {
  it("lays out the particulars in the reference's order", () => {
    const rows = cardRows(REFERENCE)
    expect(rows.map(([l1, , l2]) => [l1, l2])).toEqual([
      ["Membership No.:", "PHOTO"],
      ["Board Resolution No. and date:", "Male / Female:"],
      ["Name:", "Ration Card No.:"],
      ["Date of Birth:", "Voter ID No.:"],
      ["Father’s/Husband’s Name:", "IT PAN No.:"],
      ["Educational Qualification:", "S.B.A/c. No.:"],
      ["Category of Community:", "Telephone No.:"],
      ["Occupation:", "Small Farmer/Marginal Farmer/others :"],
      ["Address:", ""],
      ["No. of Family Members:", "Name and address of Nominee:"],
      ["Number of Dependents:", "Relationship of Nominee to member:"],
      ["", "Date of Birth of Nominee if minor:"],
      ["", "Name and address of guardian, if nominee is minor:"],
      ["", "Date of nomination:"],
    ])
    expect(rows[3][1]).toBe("14-06-1972")
    expect(rows[13][3]).toBe("05-04-2025")
  })

  it("puts each date's share capital, borrowings and deposits on one line, as on the reference", () => {
    expect(REFERENCE.history).toEqual([
      { date: "2025-04-05", shareCapital: 20000, borrowed: 850000, deposits: null, remarks: "Tractor Loan", initials: "SK" },
      { date: "2026-11-05", shareCapital: 5000, borrowed: 180000, deposits: 300000, remarks: "Solar Fencing Loan, FD", initials: "SK" },
    ])
    expect([amt(850000), amt(180000), amt(300000)]).toEqual(["8,50,000.00", "1,80,000.00", "3,00,000.00"])
    expect([amt(125000), amt(1250000.5), amt(12345678.9)]).toEqual(["1,25,000.00", "12,50,000.50", "1,23,45,678.90"])
  })
})

describe("Membership Register — data", () => {
  it("adds amounts of a date exactly, nets share withdrawals and lists remarks and initials once", () => {
    const h = buildHistory([
      entry("2026-11-10", "share", 0.1), entry("2026-11-10", "share", 0.2), entry("2026-11-10", "share", -100, "Share Withdrawal", "RK"),
      entry("2026-11-10", "loan", 1000.55, "Jewel Loan"), entry("2026-11-10", "loan", 2000.45, "Jewel Loan"),
      entry("2026-11-01", "deposit", 5000, "RD", "SK", "9"),
    ])
    expect(h.get("023456")).toEqual([
      { date: "2026-11-10", shareCapital: -99.7, borrowed: 3001, deposits: null, remarks: "Share Withdrawal, Jewel Loan", initials: "SK, RK" },
    ])
    expect(h.get("9")![0].deposits).toBe(5000)
  })

  it("keeps history lines in date order", () => {
    const h = buildHistory([entry("2026-11-20", "share", 1), entry("2025-01-01", "share", 2), entry("2026-03-31", "loan", 3)])
    expect(h.get("023456")!.map((r) => r.date)).toEqual(["2025-01-01", "2026-03-31", "2026-11-20"])
  })

  it("writes the address on one line and leaves out missing parts", () => {
    expect(addressText({ house_no: "12", street: "Mettu Street", village: "Omalur", thaluk: null, district: "Salem", state: "", pincode: "636455" }))
      .toBe("12, Mettu Street, Omalur, Salem - 636455")
    expect(addressText({ house_no: "null", pincode: null })).toBe("")
    expect(addressText(null)).toBe("")
  })

  it("shows the gender as on the register", () => {
    expect([genderText("male"), genderText("FEMALE"), genderText(null)]).toEqual(["Male", "Female", ""])
  })

  it("takes the nominee's date of birth only when the nominee is a minor at the To date", () => {
    expect(ageOn("2008-12-01", TO)).toBe(17)
    expect(ageOn("2008-11-30", TO)).toBe(18)
    const adult = { name: "Saraswathi", address: "Omalur", relation: "Wife", dob: "1975-01-01", age: 51, createdOn: "2025-04-05" }
    const minor = { name: "Kavin", address: "", relation: "Son", dob: "2015-06-01", age: 11, createdOn: "2025-04-06" }
    expect(nomineeItems([adult], TO)).toEqual({
      nomineeNameAndAddress: "Saraswathi, Omalur", nomineeRelation: "Wife", nomineeDobIfMinor: null, nominationDate: "2025-04-05",
    })
    expect(nomineeItems([adult, minor], TO)).toEqual({
      nomineeNameAndAddress: "Saraswathi, Omalur; Kavin", nomineeRelation: "Wife, Son", nomineeDobIfMinor: "2015-06-01", nominationDate: "2025-04-05",
    })
    expect(nomineeItems([], TO)).toEqual({ nomineeNameAndAddress: "", nomineeRelation: "", nomineeDobIfMinor: null, nominationDate: null })
  })

  it("orders the register by registration date, then membership number", () => {
    const list = sortRegister([
      member({ membershipNo: "231080010100011", joinDate: "2026-11-02" }),
      member({ membershipNo: "23108010100007", joinDate: "2026-11-02" }),
      member({ membershipNo: "5", joinDate: "2026-11-30" }),
      member({ membershipNo: "9", joinDate: "2026-11-01" }),
    ])
    expect(list.map((m) => m.membershipNo)).toEqual(["9", "23108010100007", "231080010100011", "5"])
  })
})

describe("Membership Register — printed format", () => {
  const data = (members: P2Member[]): Proforma2Data => ({
    members, registeredCount: members.length, from: FROM, to: TO, societyName: "No 245. Salem PCARDB",
    generatedBy: "sldb00011", generatedOn: new Date(2026, 11, 10, 13, 45, 58),
  })

  it("prints the reference member on one A4 portrait page with every section", () => {
    const html = buildProforma2Html(data([REFERENCE]))
    expect(html).toContain("size: A4 portrait")
    // The whole member is on the first page (the reference itself puts Generated On / By on page 2)
    const sheets = html.split('<section class="sheet">').slice(1)
    expect(sheets.length).toBeLessThanOrEqual(2)
    expect(sheets[0]).toContain("Solar Fencing Loan, FD")
    expect(sheets[0]).toContain("Land owned / cultivated by Member:")
    for (const text of ["Membership Register (Proforma 2)", "From Date : 01-11-2026", "To : 30-11-2026", "(Affix Photo)", "Murugesan Palanisamy",
      "House(s) owned by Member", "Details of farm machinery owned", "Power Tiller", "Two-Wheeler",
      "Particulars of Share Capital, Borrowings, etc", "Deposits Kept with Society (Rs.)", "8,50,000.00", "Solar Fencing Loan, FD",
      "Land owned / cultivated by Member:", "Generated On : 10-12-2026 13:45:58", "Generated By : sldb00011"]) {
      expect(html).toContain(text)
    }
    expect(html).not.toMatch(/>(null|undefined)</)
  })

  it("starts every member on a new page, with the header and Page x of y on each", () => {
    const members = Array.from({ length: 25 }, (_, i) => member({ membershipNo: String(100 + i), name: `Member ${i}` }))
    const d = data(members)
    const html = buildProforma2Html(d)
    const sheets = html.split('<section class="sheet">').length - 1
    expect(sheets).toBeGreaterThanOrEqual(25)
    expect(html.split("Membership Register (Proforma 2)</div>").length - 1).toBe(sheets)
    for (let p = 1; p <= sheets; p++) expect(html).toContain(`Page ${p} of ${sheets}`)
    const blocks = printBlocks(d)
    const pages = paginateProforma2(blocks, estimateProforma2Layout(d))
    const cardPages = pages.map((p) => p.blocks.filter((i) => blocks[i].kind === "card").length)
    expect(cardPages.every((n) => n <= 1)).toBe(true)
    expect(pages.flatMap((p) => p.blocks)).toEqual(blocks.map((_, i) => i))
    expect(html.split("Generated On").length - 1).toBe(1)
  })

  it("continues a long history on the next page under its title and headings", () => {
    const history = buildHistory(Array.from({ length: 60 }, (_, i) =>
      entry(`2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, i % 2 ? "loan" : "share", 1000 + i, i % 2 ? "Crop Loan" : "")
    )).get("023456")!
    const d = data([{ ...REFERENCE, history }])
    const blocks = printBlocks(d)
    const pages = paginateProforma2(blocks, estimateProforma2Layout(d))
    expect(pages.length).toBeGreaterThan(1)
    const contd = pages.filter((p) => p.contd !== null)
    expect(contd.length).toBeGreaterThan(0)
    for (const p of pages) expect(blocks[p.blocks[p.blocks.length - 1]]?.kind).not.toBe("histHead")
    const html = buildProforma2Html(d)
    expect(html).toContain("Membership No. 023456 (contd.)")
    expect(html.split("<th>Share Capital Contributed (Rs)</th>").length - 1).toBe(1 + contd.length)
  })

  it("prints members with missing particulars and no history without breaking", () => {
    const html = buildProforma2Html(data([member({ membershipNo: "7" })]))
    expect(html).toContain("Membership No.:")
    expect(html.match(/<tr class="blank">/g)!.length).toBe(4) // two house lines, two empty history lines
    expect(html).not.toMatch(/>(null|undefined|NaN)</)
  })

  it("prints an empty register on one page", () => {
    const html = buildProforma2Html(data([]))
    expect(html.split('<section class="sheet">').length - 1).toBe(1)
    expect(html).toContain("No memberships were registered in this period.")
    expect(html).toContain("Page 1 of 1")
  })

  it("handles a large register", () => {
    const members = Array.from({ length: 600 }, (_, i) => member({ membershipNo: String(231170010100000 + i), name: `Member ${i}`, address: "x".repeat(i % 120) }))
    const html = buildProforma2Html(data(members))
    expect(html.split('<section class="sheet">').length - 1).toBeGreaterThanOrEqual(600)
  })
})

describe("Membership Register — Excel", () => {
  const d: Proforma2Data = {
    members: [REFERENCE, member({ membershipNo: "007", name: "No History & Co" })], registeredCount: 2,
    from: FROM, to: TO, societyName: "Society", generatedBy: "clerk", generatedOn: new Date(2026, 11, 10, 9, 0, 0),
  }
  const x = buildProforma2Workbook(d)

  it("has the header and every section per member, in order", () => {
    expect(x).toContain("Membership Register (Proforma 2)")
    expect(x).toContain("From Date : 01-11-2026")
    const order = ["Membership No.:", "Land owned / cultivated by Member:", "House(s) owned by Member", "Details of farm machinery owned", "Particulars of Share Capital, Borrowings, etc"]
    const at = order.map((t) => x.indexOf(t))
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(x).toContain("No History &amp; Co")
    expect(x).toContain("Page &amp;P of &amp;N")
    expect(x).toContain('<Layout x:Orientation="Portrait"')
    expect(x.match(/<RowBreak>/g)!.length).toBe(1) // the second member starts a new printed page
  })

  it("keeps dates as dates, amounts as numbers and numbers-as-identifiers as text", () => {
    expect(x).toContain('<Data ss:Type="DateTime">2026-11-05T00:00:00.000</Data>')
    expect(x).toContain('<Data ss:Type="DateTime">1972-06-14T00:00:00.000</Data>')
    expect(x).toContain('<Data ss:Type="Number">850000</Data>')
    expect(x).toContain('<Data ss:Type="Number">300000</Data>')
    expect(x).toContain('<Data ss:Type="String">023456</Data>')
    expect(x).toContain('<Data ss:Type="String">000812</Data>')
    expect(x).toContain("##\\,##\\,##0.00")
    expect(x).not.toMatch(/<Data ss:Type="String">[\d,]+\.\d\d<\/Data>/)
  })
})

describe("Membership Register — single member", () => {
  it("reads the Membership No filter: blank = all members, bad input rejected", () => {
    expect(membershipNoFilter(null)).toBeNull()
    expect(membershipNoFilter("   ")).toBeNull()
    expect(membershipNoFilter(" 1001 ")).toBe("1001")
    expect(membershipNoFilter("A-12/3")).toBe("A-12/3")
    expect(membershipNoFilter("1001' OR 1=1")).toBeUndefined()
    expect(membershipNoFilter("1".repeat(31))).toBeUndefined()
  })

  it("header shows the period, or the member and the as-on date", () => {
    expect(proforma2PeriodLines({ from: FROM, to: TO })).toEqual(["From Date : 01-11-2026", "To : 30-11-2026"])
    expect(proforma2PeriodLines({ from: FROM, to: TO, membershipNo: "1001" })).toEqual(["Membership No : 1001", "As on : 30-11-2026"])
  })

  it("file name names the member", () => {
    expect(proforma2FileTitle({ from: FROM, to: TO })).toBe("Proforma-2-Membership-Register-01-11-2026-to-30-11-2026")
    expect(proforma2FileTitle({ from: FROM, to: TO, membershipNo: "A/12" })).toBe("Proforma-2-Membership-Register-A-12-as-on-30-11-2026")
  })

  it("print and Excel carry the single-member header", () => {
    const d: Proforma2Data = {
      members: [REFERENCE], registeredCount: 1, from: TO, to: TO, membershipNo: "1001",
      societyName: "Society", generatedBy: "clerk", generatedOn: new Date(2026, 11, 10, 9, 0, 0),
    }
    for (const out of [buildProforma2Html(d), buildProforma2Workbook(d)]) {
      expect(out).toContain("Membership No : 1001")
      expect(out).toContain("As on : 30-11-2026")
      expect(out).not.toContain("From Date :")
    }
  })
})
