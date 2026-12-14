import { describe, it, expect } from "vitest"
import {
  P11_AMOUNT_KEYS,
  buildProforma11,
  groupOf,
  matchDepreciation,
  sumAmounts,
  type P11Amounts,
  type P11Depreciation,
  type P11Disposal,
  type P11Report,
  type P11Unit,
} from "./proforma-11"
import { buildProforma11Workbook } from "./proforma-11-excel"
import {
  amountFontPt,
  amt,
  buildProforma11Html,
  estimateProforma11Layout,
  paginateProforma11,
  printLines,
  type Proforma11Data,
} from "../print/proforma-11"

let seq = 0
function unit(p: Partial<P11Unit> & { assetName: string; categoryName: string; purchaseDate: string; cost: number }): P11Unit {
  seq++
  return { id: `u${seq}`, assetId: 500 + seq, serialNumber: `S${seq}`, status: "active", categoryId: seq, rate: null, ...p }
}
let dseq = 0
const dep = (u: P11Unit, date: string, amount: number, bookValue: number | null = null): P11Depreciation => ({
  id: `d${++dseq}`, assetId: u.assetId, date, amount, bookValue,
})
const sale = (u: P11Unit, saleDate: string): P11Disposal => ({
  id: `s-${u.id}`, assetId: u.assetId, saleDate, voucherNo: "J/1", remarks: `[SALE] | Serial: ${u.serialNumber}`,
})

const FROM = "2026-11-01"
const TO = "2026-11-30"

/** Grand total equals the sum of the group subtotals, and each subtotal the sum of its rows. */
function expectTotalsConsistent(r: P11Report) {
  for (const g of r.groups) expect(g.subtotal).toEqual(sumAmounts(g.rows))
  expect(r.total).toEqual(sumAmounts(r.groups.map((g) => g.subtotal)))
}

const figures = (a: P11Amounts) => P11_AMOUNT_KEYS.map((k) => a[k])

describe("Proforma 11 — the reference sheet's figures (01-11-2026 to 30-11-2026)", () => {
  // Furniture: 2,45,000 held with 1,00,000 depreciated; 18,500 bought; 10% on 1,63,500 = 16,350
  const table = unit({ assetName: "Office Table", categoryId: 2, categoryName: "Furniture and Fixtures", purchaseDate: "2018-04-01", cost: 245000, rate: 10 })
  const chair = unit({ assetName: "Chair", categoryId: 2, categoryName: "Furniture and Fixtures", purchaseDate: "2026-11-05", cost: 18500, rate: 10 })
  // Computers: 2,10,000 held with 1,26,000 depreciated; 52,000 bought; 40% on 1,36,000 = 54,400
  const server = unit({ assetName: "Server", categoryId: 5, categoryName: "Computers and Electrical Installations", purchaseDate: "2022-04-01", cost: 210000, rate: 40 })
  const ups = unit({ assetName: "UPS", categoryId: 5, categoryName: "Computers and Electrical Installations", purchaseDate: "2026-11-10", cost: 52000, rate: 40 })
  // Land and Buildings: 25,00,000 held with 6,50,000 depreciated; 5% on 18,50,000 = 92,500
  const office = unit({ assetName: "Office Building", categoryId: 3, categoryName: "Buildings including Godowns", purchaseDate: "2010-04-01", cost: 2500000, rate: 5 })

  const deps = [
    dep(table, "2025-03-31", 60000, 185000), dep(table, "2026-03-31", 40000, 145000), dep(table, "2026-11-30", 14500, 130500),
    dep(chair, "2026-11-30", 1850, 16650),
    dep(server, "2025-03-31", 84000, 126000), dep(server, "2026-03-31", 42000, 84000), dep(server, "2026-11-30", 33600, 50400),
    dep(ups, "2026-11-30", 20800, 31200),
    dep(office, "2026-03-31", 650000, 1850000), dep(office, "2026-11-30", 92500, 1757500),
  ]
  const report = buildProforma11([table, chair, server, ups, office], deps, [], FROM, TO)
  const [furniture, computers, landBuildings] = report.groups

  it("shows the reference's asset groups, in its order", () => {
    expect(report.groups.map((g) => g.name)).toEqual(["Furniture and Fixtures", "Computers and Electrical Installations", "Land and Buildings"])
  })

  it("gives each group the reference line as its subtotal", () => {
    //                                  2         3         4       5   6         8         9       10        11
    expect(figures(furniture.subtotal)).toEqual([245000, 145000, 18500, 0, 163500, 100000, 16350, 116350, 147150])
    expect(figures(computers.subtotal)).toEqual([210000, 84000, 52000, 0, 136000, 126000, 54400, 180400, 81600])
    expect(figures(landBuildings.subtotal)).toEqual([2500000, 1850000, 0, 0, 1850000, 650000, 92500, 742500, 1757500])
    expect([furniture.rateLabel, computers.rateLabel, landBuildings.rateLabel]).toEqual(["10%", "40%", "5%"])
  })

  it("ends with the reference's Total line, the sum of the subtotals", () => {
    expect(figures(report.total)).toEqual([2955000, 2079000, 70500, 0, 2149500, 876000, 163250, 1039250, 1986250])
    expectTotalsConsistent(report)
  })

  it("lists each asset under its group", () => {
    expect(furniture.rows.map((r) => [r.label, r.openingCost, r.additions, r.depreciation])).toEqual([
      ["Chair (S2)", 0, 18500, 1850],
      ["Office Table (S1)", 245000, 0, 14500],
    ])
  })

  it("formats amounts in Indian grouping with two decimals", () => {
    expect(amt(125000)).toBe("1,25,000.00")
    expect(amt(1250000.5)).toBe("12,50,000.50")
    expect(amt(12345678.9)).toBe("1,23,45,678.90")
    expect(amt(report.total.closingWdv)).toBe("19,86,250.00")
  })
})

describe("Proforma 11 — asset records", () => {
  it("counts depreciation once when units share an asset_id (old data)", () => {
    const a = unit({ assetName: "Laptop", categoryName: "Computers", purchaseDate: "2025-01-01", cost: 60000, assetId: 7, rate: 40 })
    const b = unit({ assetName: "Laptop", categoryName: "Computers", purchaseDate: "2025-01-01", cost: 50000, assetId: 7, rate: 40 })
    const deps = [dep(a, "2026-03-31", 24000, 36000), dep(b, "2026-03-31", 20000, 30000), dep(b, "2026-11-30", 12000, 18000)]
    const matched = matchDepreciation([a, b], deps)
    expect([...matched.values()].map((u) => u.id)).toEqual([a.id, b.id, b.id])

    const r = buildProforma11([a, b], deps, [], FROM, TO)
    const rows = r.groups.find((g) => g.name.startsWith("Computers"))!.rows
    expect(rows.map((x) => [x.accumulatedOpening, x.depreciation])).toEqual([[24000, 0], [20000, 12000]])
    expect(r.total.accumulatedClosing).toBe(56000) // 24,000 + 20,000 + 12,000, nothing twice
  })

  it("shows assets with no depreciation in the period with nil depreciation", () => {
    const desk = unit({ assetName: "Desk", categoryName: "Furniture", purchaseDate: "2024-06-01", cost: 9000 })
    const r = buildProforma11([desk], [], [], FROM, TO)
    const row = r.groups[0].rows[0]
    expect(figures(row)).toEqual([9000, 9000, 0, 0, 9000, 0, 0, 0, 9000])
    expect(r.groups[0].rateLabel).toBe("")
  })

  it("takes an asset sold in the period out at its written down value", () => {
    const car = unit({ assetName: "Car", categoryName: "Vehicles", purchaseDate: "2023-01-01", cost: 800000, rate: 15, status: "sold" })
    const deps = [dep(car, "2026-03-31", 300000, 500000), dep(car, "2026-11-10", 20000, 480000)]
    const r = buildProforma11([car], deps, [sale(car, "2026-11-15")], FROM, TO)
    const vehicles = r.groups.find((g) => g.name === "Vehicles")!
    const row = vehicles.rows[0]
    expect(row.soldWdv).toBe(480000) // 8,00,000 − 3,20,000 posted up to the sale
    expect(row.bookValue).toBe(20000) // 5,00,000 − 4,80,000
    expect(row.closingWdv).toBe(0)
    expect(row.accumulatedClosing).toBe(320000)
  })

  it("leaves out assets sold before the period and bought after it", () => {
    const old = unit({ assetName: "Old Fan", categoryName: "Furniture", purchaseDate: "2020-01-01", cost: 2000, status: "sold" })
    const later = unit({ assetName: "New Fan", categoryName: "Furniture", purchaseDate: "2026-12-05", cost: 2500 })
    const r = buildProforma11([old, later], [], [sale(old, "2026-10-01")], FROM, TO)
    expect(r.groups.flatMap((g) => g.rows)).toEqual([])
  })

  it("puts Land and Buildings together, and other categories after the reference groups", () => {
    expect(groupOf(4, "Land").name).toBe("Land and Buildings")
    expect(groupOf(3, "Buildings including Godowns").name).toBe("Land and Buildings")
    expect(groupOf(6, "Vehicles").name).toBe("Vehicles")
    const r = buildProforma11(
      [
        unit({ assetName: "Jeep", categoryId: 6, categoryName: "Vehicles", purchaseDate: "2025-01-01", cost: 500000 }),
        unit({ assetName: "Site", categoryId: 4, categoryName: "Land", purchaseDate: "2000-01-01", cost: 1000000 }),
        unit({ assetName: "Godown", categoryId: 3, categoryName: "Buildings including Godowns", purchaseDate: "2001-01-01", cost: 700000 }),
        unit({ assetName: "Scrap", categoryId: 1, categoryName: "Condemned Others", purchaseDate: "2001-01-01", cost: 100 }),
      ],
      [], [], FROM, TO
    )
    expect(r.groups.map((g) => [g.name, g.rows.length])).toEqual([
      ["Furniture and Fixtures", 0],
      ["Computers and Electrical Installations", 0],
      ["Land and Buildings", 2],
      ["Condemned Others", 1],
      ["Vehicles", 1],
    ])
    expect(r.groups[2].subtotal.openingCost).toBe(1700000)
  })

  it("shows the group rate only when every asset has it", () => {
    const r = buildProforma11(
      [
        unit({ assetName: "PC", categoryName: "Computers", purchaseDate: "2025-01-01", cost: 1000, rate: 40 }),
        unit({ assetName: "Printer", categoryName: "Computers", purchaseDate: "2025-01-01", cost: 1000, rate: 15 }),
      ],
      [], [], FROM, TO
    )
    expect(r.groups[1].rate).toBeNull()
    expect(r.groups[1].rateLabel).toBe("15% / 40%")
  })

  it("prints the reference groups with nil totals when there are no assets", () => {
    const r = buildProforma11([], [], [], FROM, TO)
    expect(r.groups.map((g) => g.name)).toEqual(["Furniture and Fixtures", "Computers and Electrical Installations", "Land and Buildings"])
    expect(figures(r.total)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it("keeps totals exact for many assets and large amounts", () => {
    const units: P11Unit[] = []
    const deps: P11Depreciation[] = []
    const cats = ["Furniture and Fixtures", "Computers and Electrical Installations", "Land", "Vehicles", "Other Fixed Assets"]
    for (let i = 0; i < 300; i++) {
      const u = unit({ assetName: `Asset ${i}`, categoryId: i % 5, categoryName: cats[i % 5], purchaseDate: i % 3 ? "2020-01-01" : "2026-11-02", cost: 123456789.37 + i * 1000.01, rate: 10 })
      units.push(u)
      deps.push(dep(u, "2026-11-30", 1234.57 + i))
      if (i % 3) deps.push(dep(u, "2025-03-31", 98765.43))
    }
    const r = buildProforma11(units, deps, [], FROM, TO)
    expectTotalsConsistent(r)
    expect(r.groups.reduce((s, g) => s + g.rows.length, 0)).toBe(300)
    // Exact to the paisa: integer paise, no float drift
    for (const k of P11_AMOUNT_KEYS) expect(Math.round(r.total[k] * 100)).toBe(r.total[k] * 100)
    expect(r.total.depreciation).toBe(Math.round(deps.filter((d) => d.date >= FROM).reduce((s, d) => s + d.amount * 100, 0)) / 100)
  })
})

describe("Proforma 11 — printed format", () => {
  const many = (n: number): Proforma11Data => {
    const units = Array.from({ length: n }, (_, i) =>
      unit({ assetName: `Steel Almirah ${i + 1}`, categoryId: (i % 3) + 1, categoryName: ["Furniture and Fixtures", "Computers and Electrical Installations", "Land"][i % 3], purchaseDate: "2024-01-01", cost: 10000 + i, rate: 10 })
    )
    return { ...buildProforma11(units, [], [], FROM, TO), from: FROM, to: TO, societyName: "No 245. Salem PCARDB", generatedBy: "sldb00011", generatedOn: new Date(2026, 11, 10, 13, 45, 58) }
  }

  it("repeats the header and headings on every page, with Page x of y", () => {
    const d = many(120)
    const html = buildProforma11Html(d)
    const sheets = html.split('<section class="sheet">').length - 1
    expect(sheets).toBeGreaterThan(2)
    expect(html.split("<thead>").length - 1).toBe(sheets)
    expect(html.split("Depreciation Chart (Proforma 11)</div>").length - 1).toBe(sheets)
    expect(html.split("From Date : 01-11-2026").length - 1).toBe(sheets)
    for (let p = 1; p <= sheets; p++) expect(html).toContain(`Page ${p} of ${sheets}`)
    expect(html).toContain("size: A4 landscape")
    // Generated On / By only once, on the last page, after the grand total
    expect(html.split("Generated On : 10-12-2026 13:45:58").length - 1).toBe(1)
    expect(html.lastIndexOf("Grand Total")).toBeLessThan(html.indexOf("Generated On"))
  })

  it("never ends a page on a group heading or starts one with a lone subtotal", () => {
    const d = many(150)
    const lines = printLines(d)
    const layout = estimateProforma11Layout(d)
    const pages = paginateProforma11(lines, layout)
    expect(pages.flat()).toEqual(lines.map((_, i) => i)) // every line once, in order
    for (const p of pages) {
      expect(lines[p[p.length - 1]].kind === "group" && p !== pages[pages.length - 1]).toBe(false)
      if (lines[p[0]].kind === "subtotal") throw new Error("subtotal separated from its group's assets")
    }
    // Tight pages: force a break on every possible line
    const tight = paginateProforma11(lines, { ...layout, bodyMm: 60 })
    for (const p of tight) {
      expect(lines[p[0]].kind).not.toBe("subtotal")
      expect(p.length).toBeGreaterThan(0)
    }
  })

  it("prints very large amounts smaller instead of clipping them", () => {
    expect(amountFontPt(many(3))).toBe(9)
    const big = buildProforma11(
      [unit({ assetName: "Head Office", categoryName: "Buildings", purchaseDate: "2000-01-01", cost: 1001162300 })],
      [], [], FROM, TO
    )
    expect(amt(big.total.openingCost)).toBe("1,00,11,62,300.00")
    expect(amountFontPt(big)).toBeLessThan(9)
  })

  it("prints an empty chart on one page with its groups and nil totals", () => {
    const d: Proforma11Data = { ...buildProforma11([], [], [], FROM, TO), from: FROM, to: TO, societyName: "Society" }
    const html = buildProforma11Html(d)
    expect(html.split('<section class="sheet">').length - 1).toBe(1)
    expect(html).toContain("Page 1 of 1")
    expect(html).toContain("Sub Total – Land and Buildings")
    expect(html).toContain("Grand Total")
  })
})

describe("Proforma 11 — Excel", () => {
  const u = unit({ assetName: "Chair", categoryName: "Furniture and Fixtures", purchaseDate: "2020-01-01", cost: 1234567.5, rate: 10 })
  const d: Proforma11Data = {
    ...buildProforma11([u], [dep(u, "2026-11-30", 1000.25)], [], FROM, TO),
    from: FROM, to: TO, societyName: "Society & Co", generatedBy: "clerk", generatedOn: new Date(2026, 11, 10, 9, 0, 0),
  }
  const x = buildProforma11Workbook(d)

  it("has the header, headings, groups, subtotals and grand total", () => {
    expect(x).toContain("Society &amp; Co")
    expect(x).toContain("Depreciation Chart (Proforma 11)")
    expect(x).toContain("From Date : 01-11-2026")
    expect(x).toContain("To : 30-11-2026")
    expect(x).toContain("Book value (3+4-5)")
    expect(x).toContain("Sub Total – Furniture and Fixtures")
    expect(x).toContain("Sub Total – Land and Buildings")
    expect(x).toContain("Grand Total")
    expect(x).toContain("Page &amp;P of &amp;N")
  })

  it("writes amounts as numbers with the Indian two-decimal format", () => {
    expect(x).toContain('<Data ss:Type="Number">1234567.5</Data>')
    expect(x).toContain('<Data ss:Type="Number">1233567.25</Data>') // closing WDV
    expect(x).toContain("##\\,##\\,##0.00")
    expect(x).not.toMatch(/<Data ss:Type="String">[\d,]+\.\d\d<\/Data>/) // no amount stored as text
    expect(x.match(/<Row/g)!.length).toBeGreaterThan(10)
  })
})
