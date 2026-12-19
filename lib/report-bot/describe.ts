// Human-readable "Understood as …" line and chips for the UI. Built only from the spec + catalog.
// Every chip except the report itself can be removed: removeChip() returns the spec without it.
import { getDataset } from "./catalog"
import type { ReportSpec } from "./spec"
import { maskAadhaar, maskPan } from "./access"

const fmtDate = (d?: string) => (d ? d.split("-").reverse().join("-") : "")
const fmtNum = (key: string, v: unknown) => {
  const n = Number(v)
  if (/weight/.test(key)) return `${n} g`
  if (/days/.test(key)) return `${n} days`
  if (/rate/.test(key)) return `${n}%`
  if (/count|items|quantity|installment_no|karat/.test(key)) return String(n)
  return "₹" + n.toLocaleString("en-IN")
}
const OP_TEXT: Record<string, string> = { "=": "is", "!=": "is not", ">": ">", "<": "<", ">=": "≥", "<=": "≤", ILIKE: "contains", "NOT ILIKE": "does not contain", BETWEEN: "between" }

export type ChipKind = "dataset" | "group" | "summary" | "column" | "filter" | "date" | "sort" | "reveal"
export type Chip = {
  kind: ChipKind
  label: string
  /** group / column: the field key; filter: its position in spec.filters */
  key?: string
  index?: number
  /** false for the report chip (change it by asking again) */
  removable: boolean
}

export function describe(spec: ReportSpec): { text: string; chips: Chip[] } {
  const ds = getDataset(spec.dataset)
  const label = (k: string) => ds.fields.find(f => f.key === k)?.label ?? k
  const chips: Chip[] = [{ kind: "dataset", label: ds.label, removable: false }]
  spec.groupBy.forEach(g => chips.push({ kind: "group", label: `${label(g)}-wise`, key: g, removable: true }))
  if (spec.summary) chips.push({ kind: "summary", label: "Totals only", removable: true })
  spec.filters.forEach((f, i) => {
    const fd = ds.fields.find(x => x.key === f.field)
    // a searched Aadhaar / PAN is shown masked in the chips (and so in the chat history)
    const kind = fd?.sensitive?.kind
    const val = (v: unknown) => (kind === "aadhaar" ? maskAadhaar(String(v)) : kind === "pan" ? maskPan(String(v))
      : fd?.type === "number" ? fmtNum(f.field, v) : fd?.type === "date" ? fmtDate(String(v)) : String(v).replace(/%/g, ""))
    const starts = /ILIKE/.test(f.op) && /^[^%].*%$/.test(String(f.value))
    const text = starts ? `${label(f.field)} ${f.op === "ILIKE" ? "starts with" : "does not start with"} ${val(f.value)}` : f.op === "BETWEEN"
      ? `${label(f.field)} ${val(f.value)} – ${val(f.value2)}`
      : `${label(f.field)} ${OP_TEXT[f.op] ?? f.op} ${val(f.value)}`
    chips.push({ kind: "filter", label: f.scope === "group" ? `${text} (group total)` : text, index: i, removable: true })
  })
  const dateLabel = spec.dateField ? label(spec.dateField) : ""
  if (spec.from && spec.to) chips.push({ kind: "date", label: `${dateLabel ? dateLabel + " " : ""}${fmtDate(spec.from)} to ${fmtDate(spec.to)}`, removable: true })
  else if (spec.to) chips.push({ kind: "date", label: `${dateLabel ? dateLabel + " up to" : "As on"} ${fmtDate(spec.to)}`, removable: true })
  else if (spec.from) chips.push({ kind: "date", label: `${dateLabel ? dateLabel + " from" : "From"} ${fmtDate(spec.from)}`, removable: true })
  spec.columns.forEach(c => chips.push({ kind: "column", label: label(c), key: c, removable: spec.columns.length > 1 || !(spec.groupBy.length || spec.summary) }))
  if (spec.sort) chips.push({ kind: "sort", label: `${spec.sort.dir === "DESC" ? "Highest" : "Lowest"} ${label(spec.sort.field)}${spec.limit ? ` (top ${spec.limit})` : ""}`, removable: true })
  if (spec.reveal) chips.push({ kind: "reveal", label: "Unmasked Aadhaar / PAN / address", removable: true })
  const text = chips.filter(c => c.kind !== "column").map(c => c.label).join(" · ")
  return { text, chips }
}

/** The spec without one chip — used when the user clicks ✕ on it. */
export function removeChip(spec: ReportSpec, chip: Pick<Chip, "kind" | "key" | "index">): ReportSpec {
  const s: ReportSpec = JSON.parse(JSON.stringify(spec))
  switch (chip.kind) {
    case "group": s.groupBy = s.groupBy.filter(g => g !== chip.key); break
    case "summary": delete s.summary; break
    case "filter": s.filters = s.filters.filter((_, i) => i !== chip.index); break
    case "date": delete s.from; delete s.to; delete s.dateField
      // a past-date loan report used the rebuilt "as on" balance; without a date, go back to today's balance
      s.columns = s.columns.map(c => (c === "outstanding_as_on" ? "outstanding" : c))
      s.filters = s.filters.filter(f => f.field !== "outstanding_as_on")
      break
    case "column": s.columns = s.columns.filter(c => c !== chip.key); s.filters = s.filters.filter(f => f.field !== chip.key); break
    case "sort": delete s.sort; delete s.limit; break
    case "reveal": delete s.reveal; break
  }
  return s
}
