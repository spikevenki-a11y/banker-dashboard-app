import { describe, it, expect } from "vitest"
import {
  boardResolutionText,
  buildProforma1,
  compareMembershipNo,
  initialsOf,
  type P1Member,
  type P1Report,
  type P1Txn,
} from "./proforma-1"
import { buildProforma1Workbook } from "./proforma-1-excel"
import {
  bodyFontPt,
  buildProforma1Html,
  cnt,
  estimateProforma1Layout,
  paginateProforma1,
  printLines,
  type Proforma1Data,
} from "../print/proforma-1"
import { amt } from "../print/proforma-11"

const FROM = "2026-11-01"
const TO = "2026-11-30"

let seq = 0
const allot = (membershipNo: string, date: string, value: number, voucherNo = "1"): P1Txn =>
  ({ id: `t${++seq}`, membershipNo, date, voucherNo, credit: value, debit: 0, initials: "SK" })
const redeem = (membershipNo: string, date: string, value: number, voucherNo = "2"): P1Txn =>
  ({ id: `t${++seq}`, membershipNo, date, voucherNo, credit: 0, debit: value, initials: "SK" })
const member = (membershipNo: string, name: string, br: string | null = null, brDate: string | null = null): P1Member =>
  ({ membershipNo, name, boardResolutionNo: br, boardResolutionDate: brDate })

/** Every member's balance = allotted − redeemed; grand totals = the sums of the members' figures. */
function expectReconciled(r: P1Report) {
  const cents = (n: number) => Math.round(n * 100)
  for (const m of r.members) {
    expect(cents(m.balance.value)).toBe(cents(m.allotted.value) - cents(m.redeemed.value))
    expect(m.balance).toEqual(m.rows[m.rows.length - 1].balance)
  }
  const sum = (pick: (m: P1Report["members"][number]) => number) => r.members.reduce((s, m) => s + cents(pick(m)), 0)
  expect(cents(r.total.allotted.value)).toBe(sum((m) => m.allotted.value))
  expect(cents(r.total.redeemed.value)).toBe(sum((m) => m.redeemed.value))
  expect(cents(r.total.balance.value)).toBe(sum((m) => m.balance.value))
  expect(cents(r.total.balance.value)).toBe(cents(r.total.allotted.value) - cents(r.total.redeemed.value))
  expect(cents(r.total.products)).toBe(sum((m) => m.products))
  expect(r.total.members).toBe(r.members.length)
}

describe("Share Capital Ledger — the reference member (01-11-2026 to 30-11-2026)", () => {
  // 200 shares of ₹100 allotted on 05-04-2025, 50 more on 05-11-2026
  const r = buildProforma1(
    [member("023456", "Murugesan Palanisamy", "BR 42", "2025-04-02")],
    [allot("023456", "2025-04-05", 20000, "14"), allot("023456", "2026-11-05", 5000, "112")],
    FROM, TO, 100,
  )
  const m = r.members[0]

  it("lists the member's ledger from the first allotment, with the running balance", () => {
    expect(m.membershipNo).toBe("023456")
    expect(m.name).toBe("Murugesan Palanisamy")
    expect(m.rows.map((x) => [x.date, x.particulars, x.allotted?.count, x.allotted?.value, x.balance.count, x.balance.value])).toEqual([
      ["2025-04-05", "Allotment", 200, 20000, 200, 20000],
      ["2026-11-05", "Allotment", 50, 5000, 250, 25000],
    ])
  })

  it("puts the member's board resolution on the first allotment and the voucher as day book folio", () => {
    expect(m.rows.map((x) => [x.boardResolution, x.dayBookFolio])).toEqual([["BR 42 / 02-04-2025", "14"], ["", "112"]])
  })

  it("counts the days each balance was held, up to and including the To date, and its products", () => {
    // 05-04-2025 → 05-11-2026 = 579 days; 05-11-2026 → 30-11-2026 inclusive = 26 days
    expect(m.rows.map((x) => [x.days, x.products])).toEqual([[579, 11580000], [26, 650000]])
    expect(m.products).toBe(12230000)
  })

  it("totals allotted, redeemed and balance for the member and for all members", () => {
    expect([m.allotted, m.redeemed, m.balance]).toEqual([{ count: 250, value: 25000 }, { count: 0, value: 0 }, { count: 250, value: 25000 }])
    expect(r.total).toEqual({ members: 1, allotted: { count: 250, value: 25000 }, redeemed: { count: 0, value: 0 }, balance: { count: 250, value: 25000 }, products: 12230000 })
    expectReconciled(r)
  })

  it("formats values in Indian grouping with two decimals and counts as whole numbers", () => {
    expect(amt(125000)).toBe("1,25,000.00")
    expect(amt(1250000.5)).toBe("12,50,000.50")
    expect(amt(12345678.9)).toBe("1,23,45,678.90")
    expect(cnt(250)).toBe("250")
    expect(cnt(1234567)).toBe("12,34,567")
  })
})

describe("Share Capital Ledger — members and periods", () => {
  const members = [
    member("2", "Only Allotments"), member("10", "Allot And Redeem"), member("3", "Redeemed To Zero"),
    member("4", "Closed Before Period"), member("5", "Brought Forward Only"), member("6", "Redemption Only In Period"),
  ]
  const txns = [
    allot("2", "2026-11-03", 1000), allot("2", "2026-11-20", 500),
    allot("10", "2026-01-10", 3000), redeem("10", "2026-11-15", 1000),
    allot("3", "2026-02-01", 2000), redeem("3", "2026-11-10", 2000),
    allot("4", "2025-01-01", 700), redeem("4", "2025-06-30", 700),
    allot("5", "2024-04-01", 900),
    allot("6", "2025-05-05", 1500), redeem("6", "2026-11-25", 500),
    allot("2", "2026-12-02", 9999), // after the To date: not in this ledger
  ]
  const r = buildProforma1(members, txns, FROM, TO, 10)
  const byNo = Object.fromEntries(r.members.map((m) => [m.membershipNo, m]))

  it("includes every member who held shares in the period, in membership number order", () => {
    expect(r.members.map((m) => m.membershipNo)).toEqual(["2", "3", "5", "6", "10"])
  })

  it("leaves out a member whose shares were all redeemed before the period", () => {
    expect(byNo["4"]).toBeUndefined()
  })

  it("handles members with only allotments", () => {
    expect([byNo["2"].allotted, byNo["2"].redeemed, byNo["2"].balance]).toEqual([{ count: 150, value: 1500 }, { count: 0, value: 0 }, { count: 150, value: 1500 }])
    expect(byNo["2"].rows).toHaveLength(2) // the December allotment is after the To date
  })

  it("handles allotments and redemptions, and members redeemed down to zero", () => {
    expect(byNo["10"].rows.map((x) => [x.particulars, x.redeemed?.count ?? null, x.balance.value])).toEqual([["Allotment", null, 3000], ["Redemption", 100, 2000]])
    expect(byNo["3"].balance).toEqual({ count: 0, value: 0 })
    expect(byNo["3"].rows[1].products).toBe(0)
  })

  it("keeps a member with only a balance brought forward, and one with only a redemption in the period", () => {
    expect(byNo["5"].rows.map((x) => [x.days, x.products])).toEqual([[974, 876600]]) // 01-04-2024 → 30-11-2026 inclusive
    expect(byNo["6"].rows.map((x) => x.particulars)).toEqual(["Allotment", "Redemption"])
    expect(byNo["6"].balance.value).toBe(1000)
  })

  it("reconciles every member and the grand total", () => {
    expectReconciled(r)
    expect(r.total.balance.value).toBe(1500 + 0 + 900 + 1000 + 2000)
  })

  it("gives same-day entries no days, so the day's closing balance carries the products", () => {
    const s = buildProforma1([member("1", "A")], [allot("1", "2026-11-05", 100), allot("1", "2026-11-05", 50), redeem("1", "2026-11-05", 30)], FROM, TO, 1)
    expect(s.members[0].rows.map((x) => [x.days, x.balance.value])).toEqual([[0, 100], [0, 150], [26, 120]])
    expect(s.members[0].products).toBe(120 * 26)
  })

  it("is empty when nobody held shares in the period", () => {
    const e = buildProforma1(members, [allot("4", "2025-01-01", 700), redeem("4", "2025-06-30", 700)], FROM, TO, 10)
    expect(e.members).toEqual([])
    expect(e.total).toEqual({ members: 0, allotted: { count: 0, value: 0 }, redeemed: { count: 0, value: 0 }, balance: { count: 0, value: 0 }, products: 0 })
  })

  it("shows values but no counts when the share face value is not configured", () => {
    const n = buildProforma1(members, txns, FROM, TO, null)
    expect(n.faceValue).toBeNull()
    expect(n.total.balance).toEqual({ count: null, value: 5400 })
    expect(n.members[0].rows[0].allotted).toEqual({ count: null, value: 1000 })
  })

  it("names a member without a membership record by number only", () => {
    const o = buildProforma1([], [allot("77", "2026-11-02", 100)], FROM, TO, 1)
    expect([o.members[0].membershipNo, o.members[0].name]).toEqual(["77", ""])
  })

  it("keeps large share holdings exact to the paisa", () => {
    const big: P1Txn[] = []
    const ms: P1Member[] = []
    for (let i = 0; i < 400; i++) {
      const no = String(231170010100000 + i)
      ms.push(member(no, `Member ${i}`))
      big.push(allot(no, "2026-03-31", 25000000.37 + i), allot(no, "2026-11-10", 1234567.89))
      if (i % 3 === 0) big.push(redeem(no, "2026-11-20", 100000.01))
    }
    const b = buildProforma1(ms, big, FROM, TO, 0.01)
    expectReconciled(b)
    expect(b.members).toHaveLength(400)
    const cents = Math.round(b.total.allotted.value * 100)
    expect(cents).toBe(ms.reduce((s, _, i) => s + 2500000037 + i * 100 + 123456789, 0))
    expect(b.total.allotted.count).toBe(cents) // ₹0.01 shares
  })
})

describe("Share Capital Ledger — helpers", () => {
  it("orders membership numbers numerically", () => {
    expect(["231080010100011", "23108010100007", "9", "010"].sort(compareMembershipNo)).toEqual(["9", "010", "23108010100007", "231080010100011"])
  })
  it("writes the board resolution and the approver's initials", () => {
    expect(boardResolutionText({ boardResolutionNo: "1999/125", boardResolutionDate: null })).toBe("1999/125")
    expect(boardResolutionText({ boardResolutionNo: null, boardResolutionDate: null })).toBe("")
    expect(initialsOf("Senthil Kumar")).toBe("SK")
    expect(initialsOf("R. Senthil kumar")).toBe("RSK")
    expect(initialsOf("admin", "sldb00011")).toBe("admin")
    expect(initialsOf(null, "sldb00011")).toBe("sldb00011")
  })
})

describe("Share Capital Ledger — printed format", () => {
  const data = (members: number, rowsEach: number): Proforma1Data => {
    const ms: P1Member[] = []
    const ts: P1Txn[] = []
    for (let i = 0; i < members; i++) {
      const no = String(1000 + i)
      ms.push(member(no, `Member Name ${i}`, `BR ${i}`, "2025-04-02"))
      for (let j = 0; j < rowsEach; j++) ts.push(allot(no, `2026-11-${String(1 + j).padStart(2, "0")}`, 100 + j))
    }
    return { ...buildProforma1(ms, ts, FROM, TO, 10), from: FROM, to: TO, societyName: "No 245. Salem PCARDB", generatedBy: "sldb00011", generatedOn: new Date(2026, 11, 10, 13, 45, 58) }
  }

  it("repeats the header and headings on every page, with Page x of y", () => {
    const html = buildProforma1Html(data(40, 3))
    const sheets = html.split('<section class="sheet">').length - 1
    expect(sheets).toBeGreaterThan(2)
    expect(html.split("<thead>").length - 1).toBeGreaterThanOrEqual(sheets) // ledger headings (+ the grand total table)
    expect(html.split("Share Capital Ledger (Proforma 1)</div>").length - 1).toBe(sheets)
    expect(html.split("From Date : 01-11-2026").length - 1).toBe(sheets)
    for (let p = 1; p <= sheets; p++) expect(html).toContain(`Page ${p} of ${sheets}`)
    expect(html).toContain("size: A4 landscape")
    expect(html.split("Grand Total – All Members (40 members)").length - 1).toBe(1)
    expect(html.split("Generated On : 10-12-2026 13:45:58").length - 1).toBe(1)
    expect(html.indexOf("Grand Total – All Members")).toBeGreaterThan(html.lastIndexOf('class="tot"'))
  })

  it("never ends a page on a member's band, never starts one with a Total, and repeats the band when a member continues", () => {
    const d = data(6, 30)
    const lines = printLines(d)
    const pages = paginateProforma1(lines, estimateProforma1Layout(d))
    expect(pages.flatMap((p) => p.lines)).toEqual(lines.map((_, i) => i))
    for (const p of pages) {
      if (!p.lines.length) continue
      expect(lines[p.lines[p.lines.length - 1]].kind).not.toBe("member")
      expect(lines[p.lines[0]].kind).not.toBe("total")
      const lead = lines[p.lines[0]]
      expect(p.contd).toBe(lead.kind === "member" ? null : lead.member)
    }
    expect(pages.some((p) => p.contd !== null)).toBe(true)
    expect(buildProforma1Html(d)).toContain("(contd.)")
  })

  it("prints large figures smaller instead of clipping them", () => {
    expect(bodyFontPt(data(2, 2))).toBe(7)
    // ₹100 crore held 01-04-2024 → 30-11-2026 (974 days)
    const big = buildProforma1([member("1", "A")], [allot("1", "2024-04-01", 1000000000.55)], FROM, TO, 1)
    expect(amt(big.total.balance.value)).toBe("1,00,00,00,000.55")
    expect(amt(big.total.products)).toBe("9,74,00,00,00,535.70")
    expect(bodyFontPt(big)).toBeLessThan(7)
  })

  it("prints an empty ledger on one page with nil grand totals", () => {
    const d: Proforma1Data = { ...buildProforma1([], [], FROM, TO, 10), from: FROM, to: TO, societyName: "Society" }
    const html = buildProforma1Html(d)
    expect(html.split('<section class="sheet">').length - 1).toBe(1)
    expect(html).toContain("Page 1 of 1")
    expect(html).toContain("No share capital transactions for this period.")
    expect(html).toContain("Grand Total – All Members (0 members)")
  })
})

describe("Share Capital Ledger — Excel", () => {
  const d: Proforma1Data = {
    ...buildProforma1([member("023456", "Murugesan & Sons", "BR 42", "2025-04-02")], [allot("023456", "2025-04-05", 1234567.5), redeem("023456", "2026-11-05", 1000.25)], FROM, TO, 0.25),
    from: FROM, to: TO, societyName: "Society", generatedBy: "clerk", generatedOn: new Date(2026, 11, 10, 9, 0, 0),
  }
  const x = buildProforma1Workbook(d)

  it("has the header, the two heading rows, the member band, totals and the grand total", () => {
    expect(x).toContain("Share Capital Ledger (Proforma 1)")
    expect(x).toContain("From Date : 01-11-2026")
    expect(x).toContain('ss:MergeAcross="1"><Data ss:Type="String">Shares Allotted')
    expect(x).toContain('ss:MergeDown="1"><Data ss:Type="String">Distinctive Nos. of Shares Redeemed')
    expect(x).toContain("Murugesan &amp; Sons")
    expect(x).toContain('<Data ss:Type="String">023456</Data>') // membership number kept as text
    expect(x).toContain("Grand Total – All Members (1 member)")
    expect(x).toContain("Total Share Balance")
    expect(x).toContain("Page &amp;P of &amp;N")
  })

  it("stores counts, values, days and products as numbers with Indian formats", () => {
    expect(x).toContain('<Data ss:Type="Number">4938270</Data>') // 1,234,567.50 ÷ 0.25
    expect(x).toContain('<Data ss:Type="Number">1234567.5</Data>')
    expect(x).toContain('<Data ss:Type="Number">1233567.25</Data>') // balance
    expect(x).toContain('<Data ss:Type="Number">579</Data>') // days
    expect(x).toContain("##\\,##\\,##0.00")
    expect(x).toContain("##\\,##\\,##0;")
    expect(x).not.toMatch(/<Data ss:Type="String">[\d,]+\.\d\d<\/Data>/)
  })
})

describe("Proforma 1 — file name", () => {
  it("names a whole run by its period, and one member's ledger by the membership number", async () => {
    const { proforma1FileTitle } = await import("@/lib/print/proforma-1")
    const base = { from: "2026-04-01", to: "2026-11-30" }
    expect(proforma1FileTitle(base)).toBe("Proforma-1-Share-Capital-Ledger-01-04-2026-to-30-11-2026")
    expect(proforma1FileTitle({ ...base, membershipNo: null })).toBe("Proforma-1-Share-Capital-Ledger-01-04-2026-to-30-11-2026")
    expect(proforma1FileTitle({ ...base, membershipNo: "1203/A" })).toBe("Proforma-1-Share-Capital-Ledger-Member-1203-A-01-04-2026-to-30-11-2026")
  })
})
