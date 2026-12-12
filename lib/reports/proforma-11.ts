/**
 * Depreciation Chart (Proforma 11).
 *
 * Pure calculation, shared by the API (app/api/reports/fixed-assets/proforma-11) and the tests.
 * Nothing is calculated that the Fixed Assets module does not already record: depreciation
 * amounts are the ones posted by Fixed Assets › Depreciation (asset_depreciation_details), the
 * rate is the unit's depreciation configuration (asset_depreciation_master), costs are the
 * units' purchase values and disposals are Fixed Assets › Sales (asset_sales_details).
 *
 * Columns of the reference sheet, for the period [from, to]:
 *   1  Assets
 *   2  Opening balance at cost price            cost of units held at the start of the period
 *   3  WDV at the beginning of the year         2 − 8
 *   4  Addition for purchase                    cost of units purchased in the period
 *   5  WDV of asset sold / asset written off    cost − depreciation posted up to the sale date
 *   6  Book value (3+4−5)
 *   7  Rate of depreciation                     the unit's configured rate
 *   8  Accumulated depreciation up to the beginning of the year   posted before the period
 *   9  Depreciation for the year                posted in the period
 *  10  Accumulated depreciation at the end of the year            8 + 9
 *  11  WDV of asset at the end of the year (6−9)
 *
 * The reference prints one line per asset group. Here each group lists its asset units, then
 * the group's subtotal (the line the reference shows), and the report ends with the grand total.
 */
import { matchDisposals, paise, type P10Disposal, type P10Unit } from "./proforma-10"

export type P11Unit = {
  /** asset_items_details.id */
  id: string
  /** asset_items_details.asset_id — what depreciation and sale records refer to (not unique in old data) */
  assetId: number | null
  serialNumber: string | null
  status: string | null
  categoryId: number | null
  categoryName: string | null
  assetName: string
  purchaseDate: string // YYYY-MM-DD
  cost: number // purchase_value
  /** Configured depreciation rate (% p.a.), null when the unit has no depreciation configuration */
  rate: number | null
}

export type P11Depreciation = {
  /** asset_depreciation_details.id */
  id: string
  assetId: number | null
  date: string // YYYY-MM-DD
  amount: number
  /** Book value after this depreciation, as posted */
  bookValue: number | null
}

export type P11Disposal = P10Disposal

/** The amount columns (2, 3, 4, 5, 6, 8, 9, 10, 11), in sheet order. */
export const P11_AMOUNT_KEYS = [
  "openingCost",
  "openingWdv",
  "additions",
  "soldWdv",
  "bookValue",
  "accumulatedOpening",
  "depreciation",
  "accumulatedClosing",
  "closingWdv",
] as const
export type P11AmountKey = (typeof P11_AMOUNT_KEYS)[number]
export type P11Amounts = Record<P11AmountKey, number>

export type P11Row = P11Amounts & {
  unitId: string
  label: string
  serialNumber: string | null
  rate: number | null
}

export type P11Group = {
  key: string
  name: string
  rows: P11Row[]
  subtotal: P11Amounts
  /** Rate shown on the group line: one rate when every unit has it, else null */
  rate: number | null
  /** Rate text for the group line: "10%", "10% / 15%", or "" when no unit has a rate */
  rateLabel: string
}

export type P11Report = {
  groups: P11Group[]
  total: P11Amounts
}

/** Asset groups of the reference sheet, in its order; categories are matched by name. */
export const P11_REFERENCE_GROUPS = [
  { key: "FURNITURE", name: "Furniture and Fixtures", match: /furniture|fixture|fitting/i },
  { key: "COMPUTERS", name: "Computers and Electrical Installations", match: /computer|electric/i },
  { key: "LAND_BUILDINGS", name: "Land and Buildings", match: /\bland\b|building|godown/i },
] as const

/** The group an asset category belongs to: a reference group, or the category itself. */
export function groupOf(categoryId: number | null, categoryName: string | null): { key: string; name: string } {
  const name = String(categoryName ?? "").trim()
  const ref = P11_REFERENCE_GROUPS.find((g) => g.match.test(name))
  if (ref) return { key: ref.key, name: ref.name }
  if (categoryId == null && !name) return { key: "UNCATEGORISED", name: "Uncategorised Assets" }
  return { key: `CAT:${categoryId ?? name.toLowerCase()}`, name: name || `Category ${categoryId}` }
}

export const zeroAmounts = (): P11Amounts =>
  Object.fromEntries(P11_AMOUNT_KEYS.map((k) => [k, 0])) as P11Amounts

/** Sum of amount lines, column by column, rounded to paise (numbers, never formatted text). */
export function sumAmounts(lines: P11Amounts[]): P11Amounts {
  const out = zeroAmounts()
  for (const l of lines) for (const k of P11_AMOUNT_KEYS) out[k] = paise(out[k] + (Number(l[k]) || 0))
  return out
}

/** "10%", "7.5%" */
export const rateText = (r: number | null | undefined) =>
  r === null || r === undefined || !Number.isFinite(r) ? "" : `${Number(r.toFixed(2))}%`

/**
 * Links each posted depreciation to the one asset unit it was posted for, so no depreciation
 * is counted twice. asset_depreciation_details keeps only the unit's asset_id, which older
 * purchases did not keep unique; among units with that asset_id (bought by then, not yet
 * disposed of) the unit whose running book value matches the posted book value wins, then a
 * unit with a depreciation rate configured (only those are depreciated), then the earliest.
 */
export function matchDepreciation(
  units: P11Unit[],
  depreciation: P11Depreciation[],
  disposedOn: Map<string, string> = new Map(),
): Map<string, P11Unit> {
  const byAssetId = new Map<number, P11Unit[]>()
  for (const u of units) {
    if (u.assetId == null) continue
    const list = byAssetId.get(u.assetId) ?? []
    list.push(u)
    byAssetId.set(u.assetId, list)
  }
  const accumulated = new Map<string, number>()
  const out = new Map<string, P11Unit>()
  const ordered = [...depreciation].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  for (const d of ordered) {
    if (d.assetId == null) continue
    const candidates = (byAssetId.get(d.assetId) ?? []).filter((u) => {
      const disposed = disposedOn.get(u.id)
      return u.purchaseDate <= d.date && !(disposed && disposed < d.date)
    })
    if (candidates.length === 0) continue
    const score = (u: P11Unit) => {
      const after = paise(u.cost - (accumulated.get(u.id) ?? 0) - d.amount)
      return (d.bookValue != null && Math.abs(after - d.bookValue) < 0.01 ? 2 : 0) + (u.rate != null ? 1 : 0)
    }
    const best = candidates.sort((a, b) => score(b) - score(a) || a.purchaseDate.localeCompare(b.purchaseDate) || a.id.localeCompare(b.id))[0]
    accumulated.set(best.id, paise((accumulated.get(best.id) ?? 0) + d.amount))
    out.set(d.id, best)
  }
  return out
}

const unitLabel = (u: P11Unit) => (u.serialNumber ? `${u.assetName} (${u.serialNumber})` : u.assetName)

/**
 * Builds the Depreciation Chart for [from, to]. Every reference group is shown (empty ones
 * with zero subtotals, as on the sheet); other categories follow, when they have assets.
 */
export function buildProforma11(
  units: P11Unit[],
  depreciation: P11Depreciation[],
  disposals: P11Disposal[],
  from: string,
  to: string,
): P11Report {
  const unitsToDate = units.filter((u) => u.purchaseDate && u.purchaseDate <= to)

  // When each unit was sold / written off (matching as in Proforma 10)
  const asP10 = unitsToDate.map((u): P10Unit => ({
    id: u.id, assetId: u.assetId, serialNumber: u.serialNumber, status: u.status, categoryId: u.categoryId,
    categoryName: u.categoryName, assetName: u.assetName, stockId: null, purchaseId: null, invoiceNo: null,
    purchaseDate: u.purchaseDate, cost: u.cost,
  }))
  const disposalOf = matchDisposals(asP10, disposals.filter((d) => d.saleDate <= to))
  const disposedOn = new Map<string, string>()
  for (const d of disposals) {
    const u = disposalOf.get(d.id)
    if (u) disposedOn.set(u.id, d.saleDate)
  }

  // Depreciation posted up to the To date, per unit
  const depOf = matchDepreciation(unitsToDate, depreciation.filter((d) => d.date <= to), disposedOn)
  const posted = new Map<string, P11Depreciation[]>()
  for (const d of depreciation) {
    const u = depOf.get(d.id)
    if (!u) continue
    const list = posted.get(u.id) ?? []
    list.push(d)
    posted.set(u.id, list)
  }
  const depSum = (unitId: string, test: (d: P11Depreciation) => boolean) =>
    paise((posted.get(unitId) ?? []).filter(test).reduce((s, d) => s + d.amount, 0))

  const groups = new Map<string, P11Group & { order: number }>()
  P11_REFERENCE_GROUPS.forEach((g, i) =>
    groups.set(g.key, { key: g.key, name: g.name, rows: [], subtotal: zeroAmounts(), rate: null, rateLabel: "", order: i })
  )

  const ordered = [...unitsToDate].sort(
    (a, b) => a.assetName.localeCompare(b.assetName) || a.purchaseDate.localeCompare(b.purchaseDate) || String(a.serialNumber ?? "").localeCompare(String(b.serialNumber ?? "")) || a.id.localeCompare(b.id)
  )
  for (const u of ordered) {
    const disposed = disposedOn.get(u.id)
    if (disposed && disposed < from) continue // gone before the period

    const opening = u.purchaseDate < from
    const accumulatedOpening = opening ? depSum(u.id, (d) => d.date < from) : 0
    const depreciationInPeriod = depSum(u.id, (d) => d.date >= from && d.date <= to)
    const openingCost = opening ? paise(u.cost) : 0
    const openingWdv = paise(openingCost - accumulatedOpening)
    const additions = opening ? 0 : paise(u.cost)
    const soldWdv =
      disposed && disposed >= from && disposed <= to
        ? Math.max(0, paise(u.cost - depSum(u.id, (d) => d.date <= disposed)))
        : 0
    const bookValue = paise(openingWdv + additions - soldWdv)

    const g = groupOf(u.categoryId, u.categoryName)
    if (!groups.has(g.key)) {
      groups.set(g.key, { key: g.key, name: g.name, rows: [], subtotal: zeroAmounts(), rate: null, rateLabel: "", order: 100 })
    }
    groups.get(g.key)!.rows.push({
      unitId: u.id,
      label: unitLabel(u),
      serialNumber: u.serialNumber,
      rate: u.rate,
      openingCost,
      openingWdv,
      additions,
      soldWdv,
      bookValue,
      accumulatedOpening,
      depreciation: depreciationInPeriod,
      accumulatedClosing: paise(accumulatedOpening + depreciationInPeriod),
      closingWdv: paise(bookValue - depreciationInPeriod),
    })
  }

  const out = [...groups.values()]
    .filter((g) => g.order < 100 || g.rows.length > 0)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map(({ order: _order, ...g }) => {
      const rates = [...new Set(g.rows.map((r) => r.rate).filter((r): r is number => r != null))].sort((a, b) => a - b)
      return {
        ...g,
        subtotal: sumAmounts(g.rows),
        rate: rates.length === 1 && g.rows.every((r) => r.rate === rates[0]) ? rates[0] : null,
        rateLabel: rates.map(rateText).join(" / "),
      }
    })

  // Grand total = the sum of the group subtotals
  return { groups: out, total: sumAmounts(out.map((g) => g.subtotal)) }
}
