import { describe, it, expect } from "vitest"
import { buildProforma10, isMoveableCategory, matchDisposals, type P10Disposal, type P10Unit } from "./proforma-10"
import { buildProforma10Workbook, sheetNames, INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"
import { amt, buildProforma10Html, estimateProforma10Layout, paginateProforma10, type Proforma10Data } from "../print/proforma-10"

let seq = 0
function unit(p: Partial<P10Unit> & { assetName: string; purchaseDate: string; cost: number }): P10Unit {
  seq++
  return {
    id: `u${seq}`, assetId: 1000 + seq, serialNumber: `S${seq}`, status: "active",
    categoryId: 4, categoryName: "FURNITURE", stockId: null, purchaseId: null, invoiceNo: null, ...p,
  }
}
const units = (n: number, p: Parameters<typeof unit>[0]) => Array.from({ length: n }, () => unit(p))
const sale = (u: P10Unit, saleDate: string, voucherNo: string, extra: Partial<P10Disposal> = {}): P10Disposal => ({
  id: `d-${u.id}`, assetId: u.assetId, saleDate, voucherNo, remarks: `[SALE] | Serial: ${u.serialNumber}`, ...extra,
})

describe("Proforma 10 register — the reference sheet's figures", () => {
  // Reference (Nov 2026): FUR/041 4 @ 62,000 + 1 @ 18,500 → 5 / 80,500
  //                       EQP/112 2 @ 84,000 + 1 @ 52,000 → 3 / 1,36,000
  //                       EQP/009 1 @ 3,500, 1 sold for its cost 3,500 → 0 / 0.00
  const chairs = [...units(2, { assetName: "Chair", stockId: 41, purchaseDate: "2026-06-01", cost: 15000 }),
                  ...units(2, { assetName: "Chair", stockId: 41, purchaseDate: "2026-07-01", cost: 16000 })]
  const newChair = unit({ assetName: "Chair", stockId: 41, purchaseDate: "2026-11-05", cost: 18500, purchaseId: 7, invoiceNo: "B-2281" })
  const copiers = units(2, { assetName: "Copier", stockId: 112, purchaseDate: "2026-04-01", cost: 42000 })
  const newCopier = unit({ assetName: "Copier", stockId: 112, purchaseDate: "2026-11-12", cost: 52000, purchaseId: 9, invoiceNo: "B-9045" })
  const fan = unit({ assetName: "Fan", stockId: 9, purchaseDate: "2025-01-10", cost: 3500, status: "sold" })
  const all = [...chairs, newChair, ...copiers, newCopier, fan]

  const [cat] = buildProforma10(all, [sale(fan, "2026-11-20", "J/0117")], "2026-11-01", "2026-11-30")

  it("produces one row per movement, in date order", () => {
    expect(cat.categoryName).toBe("FURNITURE")
    expect(cat.rows.map((r) => [r.date, r.stockNo])).toEqual([
      ["2026-11-05", "41 - Chair"],
      ["2026-11-12", "112 - Copier"],
      ["2026-11-20", "9 - Fan"],
    ])
  })

  it("matches the reference row by row (columns 2–12)", () => {
    expect(cat.rows[0]).toMatchObject({ openingQty: 4, openingCost: 62000, billNo: "B-2281", purchaseQty: 1, purchaseAmount: 18500, voucherNo: "", disposalQty: null, closingQty: 5, closingAmount: 80500 })
    expect(cat.rows[1]).toMatchObject({ openingQty: 2, openingCost: 84000, billNo: "B-9045", purchaseQty: 1, purchaseAmount: 52000, closingQty: 3, closingAmount: 136000 })
    expect(cat.rows[2]).toMatchObject({ openingQty: 1, openingCost: 3500, billNo: "", purchaseQty: null, voucherNo: "J/0117", disposalQty: 1, disposalAmount: 3500, closingQty: 0, closingAmount: 0 })
  })

  it("closing = opening + purchases − disposals on every row (11 = 2+6−9, 12 = 3+7−10)", () => {
    for (const r of cat.rows) {
      expect(r.closingQty).toBe(r.openingQty + (r.purchaseQty ?? 0) - (r.disposalQty ?? 0))
      expect(r.closingAmount).toBeCloseTo(r.openingCost + (r.purchaseAmount ?? 0) - (r.disposalAmount ?? 0), 2)
    }
  })

  it("reconciles with the asset records", () => {
    // Closing = cost of every unit still held at the To date
    const held = all.filter((u) => u !== fan)
    expect(cat.summary.closingQty).toBe(held.length)
    expect(cat.summary.closingAmount).toBe(held.reduce((s, u) => s + u.cost, 0))
    expect(cat.summary.openingAmount + cat.summary.purchaseAmount - cat.summary.disposalAmount).toBe(cat.summary.closingAmount)
    expect(cat.summary).toMatchObject({ purchaseQty: 2, purchaseAmount: 70500, disposalQty: 1, disposalAmount: 3500 })
  })
})

describe("Proforma 10 register — rules", () => {
  it("groups the units of one purchase of a stock item into one row", () => {
    const bought = units(3, { assetName: "Table", purchaseDate: "2026-11-02", cost: 33.33, purchaseId: 3, invoiceNo: "INV-1" })
    const [cat] = buildProforma10(bought, [], "2026-11-01", "2026-11-30")
    expect(cat.rows).toHaveLength(1)
    expect(cat.rows[0]).toMatchObject({ purchaseQty: 3, purchaseAmount: 99.99, closingAmount: 99.99 }) // paise exact, no float noise
  })

  it("lists a purchase before a disposal on the same day", () => {
    const u = unit({ assetName: "Desk", purchaseDate: "2026-11-10", cost: 500, purchaseId: 1, status: "scrapped" })
    const [cat] = buildProforma10([u], [sale(u, "2026-11-10", "15")], "2026-11-01", "2026-11-30")
    expect(cat.rows.map((r) => [r.purchaseQty, r.disposalQty, r.closingQty])).toEqual([[1, null, 1], [null, 1, 0]])
  })

  it("leaves units disposed before the period out of the opening balance", () => {
    const a = unit({ assetName: "Rack", purchaseDate: "2025-01-01", cost: 1000, status: "sold" })
    const b = unit({ assetName: "Rack", purchaseDate: "2025-01-01", cost: 1000 })
    const c = unit({ assetName: "Rack", purchaseDate: "2026-11-03", cost: 1200, purchaseId: 4 })
    const [cat] = buildProforma10([a, b, c], [sale(a, "2026-10-31", "3")], "2026-11-01", "2026-11-30")
    expect(cat.rows).toHaveLength(1)
    expect(cat.rows[0]).toMatchObject({ openingQty: 1, openingCost: 1000, closingQty: 2, closingAmount: 2200 })
  })

  it("ignores movements after the To date", () => {
    const a = unit({ assetName: "Rack", purchaseDate: "2026-01-01", cost: 1000, status: "sold" })
    const late = unit({ assetName: "Rack", purchaseDate: "2026-12-05", cost: 900 })
    const [cat] = buildProforma10([a, late], [sale(a, "2026-12-02", "8")], "2026-11-01", "2026-11-30")
    expect(cat.rows).toEqual([])
    expect(cat.summary).toMatchObject({ openingQty: 1, closingQty: 1, closingAmount: 1000 })
  })

  it("returns no rows but the balances when nothing moved (no-record period)", () => {
    const [cat] = buildProforma10(units(2, { assetName: "Cupboard", purchaseDate: "2024-01-01", cost: 7000 }), [], "2026-11-01", "2026-11-30")
    expect(cat.rows).toEqual([])
    expect(cat.summary).toMatchObject({ openingQty: 2, openingAmount: 14000, closingQty: 2, closingAmount: 14000 })
    expect(buildProforma10([], [], "2026-11-01", "2026-11-30")).toEqual([])
  })

  it("links a sale to the right unit when asset ids repeat (older data)", () => {
    const a = unit({ assetName: "Chair", purchaseDate: "2026-01-01", cost: 100, assetId: 5, serialNumber: "X1" })
    const b = unit({ assetName: "Sofa", purchaseDate: "2026-01-01", cost: 900, assetId: 5, serialNumber: "X2", status: "sold" })
    const d: P10Disposal = { id: "d1", assetId: 5, saleDate: "2026-11-10", voucherNo: "4", remarks: "[SALE] | Serial: X2" }
    expect(matchDisposals([a, b], [d]).get("d1")?.id).toBe(b.id)
    const [cat] = buildProforma10([a, b], [d], "2026-11-01", "2026-11-30")
    expect(cat.rows[0]).toMatchObject({ stockNo: "Sofa", disposalAmount: 900 })
  })

  it("never uses one unit for two disposals", () => {
    const a = unit({ assetName: "Chair", purchaseDate: "2026-01-01", cost: 100, assetId: 6 })
    const d1: P10Disposal = { id: "d1", assetId: 6, saleDate: "2026-11-10", voucherNo: "1", remarks: null }
    const d2: P10Disposal = { id: "d2", assetId: 6, saleDate: "2026-11-11", voucherNo: "2", remarks: null }
    expect(matchDisposals([a], [d1, d2]).size).toBe(1)
  })

  it("covers moveable categories only, or the chosen one", () => {
    expect(isMoveableCategory("Furniture and Fixtures")).toBe(true)
    expect(isMoveableCategory("Vehicles")).toBe(true)
    expect(isMoveableCategory("Land")).toBe(false)
    expect(isMoveableCategory("Buildings including Godowns")).toBe(false)
    const f = unit({ assetName: "Chair", purchaseDate: "2026-11-02", cost: 1, categoryId: 4, categoryName: "Furniture and Fixtures" })
    const l = unit({ assetName: "Plot", purchaseDate: "2026-11-02", cost: 1, categoryId: 5, categoryName: "Land" })
    const v = unit({ assetName: "Jeep", purchaseDate: "2026-11-02", cost: 1, categoryId: 7, categoryName: "Vehicles" })
    expect(buildProforma10([f, l, v], [], "2026-11-01", "2026-11-30").map((c) => c.categoryName)).toEqual(["Furniture and Fixtures", "Vehicles"])
    expect(buildProforma10([f, l, v], [], "2026-11-01", "2026-11-30", 7).map((c) => c.categoryName)).toEqual(["Vehicles"])
  })
})

const sample = (rows = 3): Proforma10Data => {
  const bought = Array.from({ length: rows }, (_, i) =>
    unit({ assetName: `Item ${i}`, stockId: i, purchaseDate: "2026-11-05", cost: 12345678.9, purchaseId: i + 1, invoiceNo: `B-${i}` }))
  return {
    from: "2026-11-01", to: "2026-11-30", bankName: "Bank", branchName: "No 245. Salem PCARDB",
    generatedBy: "sldb00011", generatedOn: new Date(2026, 11, 10, 13, 45, 58),
    categories: buildProforma10(bought, [], "2026-11-01", "2026-11-30"),
  }
}

describe("Proforma 10 printed format", () => {
  it("uses Indian grouping with exactly two decimals", () => {
    expect(amt(125000)).toBe("1,25,000.00")
    expect(amt(1250000.5)).toBe("12,50,000.50")
    expect(amt(12345678.9)).toBe("1,23,45,678.90")
    expect(amt(0)).toBe("0.00")
    expect(amt(null)).toBe("")
  })

  it("has the reference header, headings, column numbers and footer", () => {
    const html = buildProforma10Html(sample())
    for (const s of [
      "No 245. Salem PCARDB",
      "Furniture, Fittings, Office Equipment And Other Moveable Assets Register (Proforma 10)",
      "Category", "FURNITURE", "From Date : 01-11-2026", "To : 30-11-2026",
      "Opening balance", "Stock No.", "Purchase Cost", "Cost of items sold/reduced/damaged", "Closing Balance<br>(undepreciated)",
      "Bill No.", "Voucher No.", "Qty. (2+6-9)", "Amount (3+7-10)",
      "Generated On : 10-12-2026 13:45:58", "Generated By : sldb00011", "Page 1 of 1",
      "1,23,45,678.90", "size: A4 landscape",
    ]) expect(html).toContain(s)
    expect(html.match(/<tr class="nums">/g)).toHaveLength(1)
    expect((html.match(/<tr class="nums">(.*?)<\/tr>/)![1].match(/<th>/g) ?? []).length).toBe(12)
  })

  it("repeats the header and headings on every page of a long register", () => {
    const d = sample(120)
    const pages = paginateProforma10(d, estimateProforma10Layout(d))
    expect(pages.length).toBeGreaterThan(2)
    expect(pages.flatMap((p) => p.rows)).toEqual(Array.from({ length: 120 }, (_, i) => i)) // every row once, in order
    expect(pages.filter((p) => p.end)).toHaveLength(1)
    const html = buildProforma10Html(d)
    expect(html.match(/<section class="sheet">/g)).toHaveLength(pages.length)
    expect(html.match(/<thead>/g)).toHaveLength(pages.length)
    expect(html).toContain(`Page ${pages.length} of ${pages.length}`)
    expect(html.match(/Generated By/g)).toHaveLength(1)
  })

  it("starts every category on its own page and prints an empty register", () => {
    const two = buildProforma10(
      [unit({ assetName: "A", purchaseDate: "2026-11-02", cost: 1, categoryId: 1, categoryName: "Furniture" }),
       unit({ assetName: "B", purchaseDate: "2026-11-02", cost: 1, categoryId: 2, categoryName: "Vehicles" })],
      [], "2026-11-01", "2026-11-30")
    const html = buildProforma10Html({ ...sample(), categories: two })
    expect(html.match(/<section class="sheet">/g)).toHaveLength(2)
    const empty = buildProforma10Html({ ...sample(), categories: [], categoryLabel: "All moveable assets" })
    expect(empty).toContain("No purchases or disposals in this period")
    expect(empty).toContain("All moveable assets")
  })

  it("escapes text from the records", () => {
    const d = sample(1)
    d.categories[0].rows[0].stockNo = `<img src=x onerror=alert(1)>`
    expect(buildProforma10Html(d)).not.toContain("<img src=x")
  })
})

/** Every opening tag has its closing tag (a well-formed check without an XML library). */
function wellFormed(x: string): boolean {
  const stack: string[] = []
  const re = /<(\/?)([A-Za-z][\w:.-]*)[^>]*?(\/?)>/g
  let m: RegExpExecArray | null
  const body = x.replace(/<\?[\s\S]*?\?>/g, "")
  while ((m = re.exec(body))) {
    if (m[3] === "/") continue
    if (m[1]) { if (stack.pop() !== m[2]) return false } else stack.push(m[2])
  }
  return stack.length === 0
}

describe("Proforma 10 Excel workbook", () => {
  it("is well-formed and keeps amounts as numbers with the Indian format", () => {
    const x = buildProforma10Workbook(sample(2))
    expect(wellFormed(x)).toBe(true)
    expect(x).toContain('<Data ss:Type="Number">12345678.9</Data>')
    expect(x).not.toContain("1,23,45,678.90") // no formatted text in the cells
    expect(x).toContain(INDIAN_AMOUNT_FORMAT.replace(/>/g, "&gt;"))
    expect(x).toContain('<Data ss:Type="DateTime">2026-11-05T00:00:00.000</Data>')
    expect(x).toContain('ss:MergeAcross="2"><Data ss:Type="String">Purchase Cost')
    expect(x).toContain('x:Orientation="Landscape"')
    expect(x).toContain("Print_Titles")
    expect(x).toContain("Generated By : sldb00011")
  })

  it("has one sheet per category with valid, unique names", () => {
    expect(sheetNames(["Furniture / Fixtures [old]", "Furniture / Fixtures [old]", "x".repeat(40)])).toEqual([
      "Furniture Fixtures old", "Furniture Fixtures old 2", "x".repeat(31),
    ])
    const x = buildProforma10Workbook({ ...sample(), categories: [], categoryLabel: "All moveable assets" })
    expect(x.match(/<Worksheet /g)).toHaveLength(1)
    expect(x).toContain("No purchases or disposals in this period")
  })
})
