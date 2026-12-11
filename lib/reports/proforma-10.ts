/**
 * Furniture, Fittings, Office Equipment and Other Moveable Assets Register (Proforma 10).
 *
 * Pure calculation, shared by the API (app/api/reports/fixed-assets/proforma-10) and the tests.
 *
 * Source records (Fixed Assets module, nothing new is stored):
 *  - asset_items_details: one row per asset unit, created when a purchase is confirmed.
 *    `purchase_value` is the unit's original cost (incl. GST) — the undepreciated cost.
 *  - asset_purchase_details: the purchase the unit came from (Bill No. = invoice_no).
 *  - asset_sales_details: a sale or scrap of one unit (Voucher No. = voucher_no).
 *  - asset_items (Asset Master): the stock item a unit belongs to (same category + asset name).
 *
 * One register row per movement of a stock item in the period:
 *  - a purchase  → Purchase Cost: Bill No., Qty (units), Amount (their cost)
 *  - a disposal  → Cost of items sold/reduced/damaged: Voucher No., Qty, Amount (their original cost)
 * Opening = the stock item's balance just before the movement; Closing = Opening + Purchase − Disposal
 * (columns 11 = 2 + 6 − 9 and 12 = 3 + 7 − 10). Amounts are undepreciated cost, so depreciation
 * does not enter the register.
 */

export type P10Unit = {
  /** asset_items_details.id */
  id: string
  /** asset_items_details.asset_id — the id asset_sales_details refers to (not unique in old data) */
  assetId: number | null
  serialNumber: string | null
  status: string | null
  categoryId: number | null
  categoryName: string | null
  assetName: string
  /** Asset Master id of the stock item (asset_items.asset_id), when found */
  stockId: number | null
  purchaseId: number | null
  invoiceNo: string | null
  purchaseDate: string // YYYY-MM-DD
  cost: number // purchase_value
}

export type P10Disposal = {
  /** asset_sales_details.id */
  id: string
  assetId: number | null
  saleDate: string // YYYY-MM-DD
  voucherNo: string | null
  remarks: string | null
}

export type P10Row = {
  date: string // YYYY-MM-DD
  openingQty: number
  openingCost: number
  stockNo: string
  billNo: string
  purchaseQty: number | null
  purchaseAmount: number | null
  voucherNo: string
  disposalQty: number | null
  disposalAmount: number | null
  closingQty: number
  closingAmount: number
}

export type P10Category = {
  categoryId: number | null
  categoryName: string
  rows: P10Row[]
  /** For reconciliation on screen; not part of the printed format */
  summary: {
    purchaseQty: number
    purchaseAmount: number
    disposalQty: number
    disposalAmount: number
    /** All stock items of the category (moved in the period or not) as at the start / end of the period */
    openingQty: number
    openingAmount: number
    closingQty: number
    closingAmount: number
  }
}

/** Land and buildings are immovable property, so they are not part of Proforma 10. */
export function isMoveableCategory(name: string | null | undefined): boolean {
  return !/\bland\b|building/i.test(String(name ?? ""))
}

/** Rounds to paise, so sums of DECIMAL(15,2) values never show float noise. */
export const paise = (n: number) => Math.round(n * 100) / 100

const stockKey = (u: Pick<P10Unit, "categoryId" | "assetName">) => `${u.categoryId ?? ""}|${u.assetName.trim().toLowerCase()}`

const stockLabel = (u: P10Unit) => (u.stockId != null ? `${u.stockId} - ${u.assetName}` : u.assetName)

const serialInRemarks = (remarks: string | null): string | null => {
  const m = /Serial:\s*([^|]+)/i.exec(remarks ?? "")
  return m ? m[1].trim() : null
}

/**
 * Links each disposal to the unit it disposed of. asset_sales_details stores only the unit's
 * asset_id, which older purchases did not keep unique, so among units with that asset_id the
 * one whose serial number is in the sale's remarks wins, then a unit no longer active, and a
 * unit is never used for two disposals.
 */
export function matchDisposals(units: P10Unit[], disposals: P10Disposal[]): Map<string, P10Unit> {
  const byAssetId = new Map<number, P10Unit[]>()
  for (const u of units) {
    if (u.assetId == null) continue
    const list = byAssetId.get(u.assetId) ?? []
    list.push(u)
    byAssetId.set(u.assetId, list)
  }

  const used = new Set<string>()
  const out = new Map<string, P10Unit>()
  const ordered = [...disposals].sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.id.localeCompare(b.id))
  for (const d of ordered) {
    if (d.assetId == null) continue
    const serial = serialInRemarks(d.remarks)
    const candidates = (byAssetId.get(d.assetId) ?? []).filter((u) => !used.has(u.id) && u.purchaseDate <= d.saleDate)
    const score = (u: P10Unit) =>
      (serial && u.serialNumber === serial ? 2 : 0) + (u.status && u.status.toLowerCase() !== "active" ? 1 : 0)
    const best = candidates.sort((a, b) => score(b) - score(a) || a.purchaseDate.localeCompare(b.purchaseDate) || a.id.localeCompare(b.id))[0]
    if (!best) continue
    used.add(best.id)
    out.set(d.id, best)
  }
  return out
}

type Movement =
  | { kind: "P"; date: string; key: string; label: string; ref: string; sortRef: number; units: P10Unit[] }
  | { kind: "D"; date: string; key: string; label: string; ref: string; sortRef: number; units: P10Unit[] }

const numericRef = (s: string) => {
  const n = Number(s)
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER
}

/**
 * Builds the register for [from, to], one section per category (in category name order).
 * `categoryFilter`: a category id, or null for every moveable category.
 */
export function buildProforma10(
  units: P10Unit[],
  disposals: P10Disposal[],
  from: string,
  to: string,
  categoryFilter: number | null = null,
): P10Category[] {
  const unitsToDate = units.filter((u) => u.purchaseDate && u.purchaseDate <= to)
  const disposalOf = matchDisposals(unitsToDate, disposals.filter((d) => d.saleDate <= to))
  const disposalDate = new Map<string, { date: string; voucherNo: string }>() // unit id → its disposal
  for (const d of disposals) {
    const u = disposalOf.get(d.id)
    if (u) disposalDate.set(u.id, { date: d.saleDate, voucherNo: d.voucherNo ?? "" })
  }

  const inScope = (u: P10Unit) =>
    categoryFilter != null ? u.categoryId === categoryFilter : isMoveableCategory(u.categoryName)

  const byCategory = new Map<string, P10Unit[]>()
  for (const u of unitsToDate.filter(inScope)) {
    const k = String(u.categoryId ?? "")
    const list = byCategory.get(k) ?? []
    list.push(u)
    byCategory.set(k, list)
  }

  const sections: P10Category[] = []
  for (const catUnits of byCategory.values()) {
    const first = catUnits[0]
    const balance = new Map<string, { qty: number; cost: number }>()
    const bal = (k: string) => balance.get(k) ?? { qty: 0, cost: 0 }

    // Opening balance of every stock item at the start of the period
    for (const u of catUnits) {
      const disposed = disposalDate.get(u.id)
      if (u.purchaseDate < from && !(disposed && disposed.date < from)) {
        const b = bal(stockKey(u))
        balance.set(stockKey(u), { qty: b.qty + 1, cost: paise(b.cost + u.cost) })
      }
    }
    let openingQty = 0
    let openingAmount = 0
    for (const b of balance.values()) {
      openingQty += b.qty
      openingAmount = paise(openingAmount + b.cost)
    }

    // Movements in the period, grouped: one purchase of a stock item, or one disposal voucher of a stock item
    const moves = new Map<string, Movement>()
    for (const u of catUnits) {
      if (u.purchaseDate >= from) {
        const ref = u.invoiceNo ?? ""
        const id = `P|${u.purchaseDate}|${u.purchaseId ?? ""}|${stockKey(u)}`
        const m = moves.get(id) ?? { kind: "P" as const, date: u.purchaseDate, key: stockKey(u), label: stockLabel(u), ref, sortRef: u.purchaseId ?? 0, units: [] }
        m.units.push(u)
        moves.set(id, m)
      }
      const disposed = disposalDate.get(u.id)
      if (disposed && disposed.date >= from && disposed.date <= to) {
        const id = `D|${disposed.date}|${disposed.voucherNo}|${stockKey(u)}`
        const m = moves.get(id) ?? { kind: "D" as const, date: disposed.date, key: stockKey(u), label: stockLabel(u), ref: disposed.voucherNo, sortRef: numericRef(disposed.voucherNo), units: [] }
        m.units.push(u)
        moves.set(id, m)
      }
    }

    // Date order; on the same date purchases come before disposals (an item bought and sold the same day)
    const ordered = [...moves.values()].sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.kind === b.kind ? 0 : a.kind === "P" ? -1 : 1) ||
        a.sortRef - b.sortRef ||
        a.label.localeCompare(b.label),
    )

    const summary = { purchaseQty: 0, purchaseAmount: 0, disposalQty: 0, disposalAmount: 0, openingQty, openingAmount, closingQty: 0, closingAmount: 0 }
    const rows: P10Row[] = ordered.map((m) => {
      const open = bal(m.key)
      const qty = m.units.length
      const amount = paise(m.units.reduce((s, u) => s + u.cost, 0))
      const isP = m.kind === "P"
      const closingQty = open.qty + (isP ? qty : -qty)
      const closingAmount = paise(open.cost + (isP ? amount : -amount))
      balance.set(m.key, { qty: closingQty, cost: closingAmount })
      if (isP) {
        summary.purchaseQty += qty
        summary.purchaseAmount = paise(summary.purchaseAmount + amount)
      } else {
        summary.disposalQty += qty
        summary.disposalAmount = paise(summary.disposalAmount + amount)
      }
      return {
        date: m.date,
        openingQty: open.qty,
        openingCost: open.cost,
        stockNo: m.label,
        billNo: isP ? m.ref : "",
        purchaseQty: isP ? qty : null,
        purchaseAmount: isP ? amount : null,
        voucherNo: isP ? "" : m.ref,
        disposalQty: isP ? null : qty,
        disposalAmount: isP ? null : amount,
        closingQty,
        closingAmount,
      }
    })

    for (const b of balance.values()) {
      summary.closingQty += b.qty
      summary.closingAmount = paise(summary.closingAmount + b.cost)
    }

    sections.push({
      categoryId: first.categoryId,
      categoryName: first.categoryName ?? (first.categoryId != null ? `Category ${first.categoryId}` : "Uncategorised"),
      rows,
      summary,
    })
  }

  return sections.sort((a, b) => a.categoryName.localeCompare(b.categoryName))
}
