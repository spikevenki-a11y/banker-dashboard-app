// Turns a ReportSpec into ONE parameterized SELECT. Every identifier comes from the catalog;
// user values only ever travel as $n parameters.
import { getDataset, type Field } from "./catalog"
import type { Filter, ReportSpec } from "./spec"
import type { KycLevel } from "./catalog-types"
import { fieldSql, normalizeSearch } from "./access"
import { PERSON_ORDER } from "./person"

const MAX_ROWS = 5000
const OPS = new Set(["=", "!=", ">", "<", ">=", "<=", "ILIKE", "NOT ILIKE", "BETWEEN"])
const ISO = /^\d{4}-\d{2}-\d{2}$/
/** 2026-02-31 matches the pattern but is not a day */
const realDate = (d: string) => {
  if (!ISO.test(d)) return false
  const [y, m, day] = d.split("-").map(Number)
  const t = new Date(Date.UTC(y, m - 1, day))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day
}

export type Header = { key: string; label: string; type: string; unit?: string; perMember?: boolean }
export type BuiltQuery = {
  sql: string
  params: unknown[]
  headers: Header[]
  /** Field.compute columns: rows carry the record key in "__key"; the caller fills the columns in */
  compute?: { kind: "loan_dues"; fields: string[] }
  /** filters / sort / limit on computed columns, applied by the caller once they are filled in */
  post?: { filters: Filter[]; sort?: ReportSpec["sort"]; limit?: number }
}
export const COMPUTE_KEY = "__key"

export type BuildOptions = {
  /** the user's KYC access (access.ts). Default "none": personal data is withheld unless the caller says otherwise */
  kyc?: KycLevel
}

/** Display unit of a column, so grams are not shown as rupees */
export function unitOf(f: Field): string | undefined {
  if (f.type !== "number") return undefined
  if (f.unit) return f.unit
  if (f.aggregate === "COUNT" || /^(count|items|quantity|karat)$/.test(f.key)) return "num"
  if (/weight/.test(f.key)) return "g"
  if (/days/.test(f.key)) return "days"
  if (/(^|_)rate$|interest_rate/.test(f.key)) return "pct"
  return "money"
}

/** The dataset's optional joins that the report actually reads (shown, grouped, filtered, sorted or dated on). */
function lazyJoins(ds: ReturnType<typeof getDataset>, spec: ReportSpec, F: (k: string) => Field): string {
  if (!ds.joins?.length) return ""
  const keys = new Set<string>([
    ...spec.groupBy, ...spec.columns, ...spec.filters.map(f => f.field),
    ...(spec.sort ? [spec.sort.field] : []),
    ...(spec.groupBy.length || spec.summary ? [ds.defaultMeasure] : ds.defaultColumns),
    ...(spec.from || spec.to ? [spec.dateField ?? ds.dateField] : []),
  ])
  const need = new Set<string>()
  for (const k of keys) {
    const f = ds.fields.find(x => x.key === k)
    if (!f) { F(k); continue } // unknown field → the usual error
    f.joins?.forEach(j => need.add(j))
  }
  return ds.joins.filter(j => need.has(j.key)).map(j => `\n  ${j.sql}`).join("")
}

export function buildSQL(spec: ReportSpec, branchIds: (number | string)[], opts: BuildOptions = {}): BuiltQuery {
  if (!branchIds.length) throw new Error("No branch in session")
  const level: KycLevel = opts.kyc ?? "none"
  const ds = getDataset(spec.dataset)
  const F = (k: string): Field => {
    const f = ds.fields.find(x => x.key === k)
    if (!f) throw new Error(`Field "${k}" is not available in ${ds.label}`)
    return f
  }
  /** the SQL of a field at the user's KYC level — personal data they may not see never reaches the query */
  const S = (f: Field): string => {
    const sql = fieldSql(f, level)
    if (sql === null) throw new Error(`${f.label} is restricted: it needs KYC access`)
    return sql
  }
  const visibleTo = (f: Field) => fieldSql(f, level) !== null

  const params: unknown[] = [branchIds.map(Number)]
  const p = (v: unknown) => { params.push(v); return `$${params.length}` }

  for (const d of [spec.from, spec.to]) if (d && !realDate(d)) throw new Error(`${d.split("-").reverse().join("-")} is not a valid date`)
  // {{AS_ON}} = report date (default today), {{FROM}} = period start (default: beginning of time)
  let from = ds.from + lazyJoins(ds, spec, F)
  if (from.includes("{{AS_ON}}")) { const ph = `${p(spec.to ?? new Date().toISOString().slice(0, 10))}::date`; from = from.replaceAll("{{AS_ON}}", ph) }
  if (from.includes("{{FROM}}")) { const ph = `${p(spec.from ?? "1900-01-01")}::date`; from = from.replaceAll("{{FROM}}", ph) }

  const grouped = spec.groupBy.length > 0 || !!spec.summary
  const groupFields = spec.groupBy.map(F)
  if (groupFields.some(f => f.aggregate)) throw new Error("Cannot group by an amount column")
  if (groupFields.some(f => f.sensitive)) throw new Error("Reports cannot be grouped by Aadhaar, PAN or address")
  if (groupFields.some(f => f.compute)) throw new Error("Cannot group by a worked-out column")
  if (spec.sort && F(spec.sort.field).sensitive) throw new Error("Reports cannot be sorted by Aadhaar, PAN or address")

  // ---------- SELECT ----------
  let colFields: Field[]
  if (grouped) {
    colFields = (spec.columns.length ? spec.columns : [ds.defaultMeasure]).map(F).filter(f => f.aggregate)
    if (!colFields.length) colFields = [F(ds.defaultMeasure)]
    if (!colFields.some(f => f.aggregate === "COUNT")) colFields.push(F("count")) // always show count when grouping
    // sorting by an amount that isn't shown yet → show it
    const sf = spec.sort && F(spec.sort.field)
    if (sf?.aggregate && !colFields.includes(sf)) colFields.push(sf)
  } else {
    // detail listing = the dataset's standard columns + whatever the user asked for
    // ("as on" balance replaces the current-balance column instead of sitting next to it)
    // overdue comes from today's schedule status, so it is meaningless in a past-date report
    const asOnReport = spec.columns.includes("outstanding_as_on")
    // standard columns the user may not see are left out (the reply says so); asked-for ones fail in S()
    const base = ds.defaultColumns.filter(k => !(asOnReport && (k === "outstanding" || k === "overdue_amount")) && visibleTo(F(k)))
    const keys = Array.from(new Set([...base, ...spec.columns, ...(spec.sort ? [spec.sort.field] : [])]))
    colFields = keys.map(F).filter(f => f.aggregate !== "COUNT")
    // personal data / worked-out figures in a list: the person first (Member No, Name, Aadhaar, PAN, Mobile,
    // Address), then the dataset's statement order, then anything else as asked
    if (colFields.some(f => f.sensitive || f.compute)) {
      const order = [...PERSON_ORDER, ...(ds.listOrder ?? [])]
      const rank = (f: Field) => { const i = order.indexOf(f.key); return i < 0 ? order.length : i }
      colFields = colFields.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map(x => x.f)
    }
  }
  // a worked-out column that is filtered or sorted on must be worked out, so it is shown
  if (!grouped) {
    for (const k of [...spec.filters.map(x => x.field), ...(spec.sort ? [spec.sort.field] : [])]) {
      const f = F(k)
      if (f.compute && !colFields.includes(f)) colFields.push(f)
    }
  }
  const computed = colFields.filter(f => f.compute)
  if (grouped && (computed.length || spec.filters.some(x => F(x.field).compute))) {
    throw new Error(`${(computed[0] ?? F(spec.filters.find(x => F(x.field).compute)!.field)).label} is worked out loan by loan, as on the Loan Collection screen — ask for a loan-wise list instead (e.g. "gold loan outstanding with interest and penal")`)
  }
  if (computed.length && !ds.computeKey) throw new Error(`${computed[0].label} is not available in ${ds.label}`)

  const aggExpr = (f: Field) => {
    // once per member: sum the distinct (member, value) pairs of the group
    if (f.perMember) return `(SELECT COALESCE(SUM((e->>1)::numeric),0) FROM unnest(ARRAY_AGG(DISTINCT jsonb_build_array((${f.perMember})::text, ${S(f)}))) e)`
    if (f.aggregate === "COUNT") return f.distinct ? `COUNT(DISTINCT ${S(f)})` : `COUNT(${S(f)})`
    if (f.aggregate === "AVG") return `ROUND(AVG(${S(f)})::numeric, 2)`
    return `${f.aggregate}(${S(f)})`
  }

  // dates leave the DB as plain 'YYYY-MM-DD' strings (no timezone shifts in JSON)
  const show = (f: Field, expr: string) => (f.type === "date" ? `TO_CHAR(${expr}, 'YYYY-MM-DD')` : expr)
  const select = [
    ...groupFields.map(f => `${show(f, S(f))} AS "${f.key}"`),
    // computed columns are filled in by the caller: the query only carries the record key
    ...colFields.map(f => `${grouped ? aggExpr(f) : f.compute ? "NULL::numeric" : show(f, S(f))} AS "${f.key}"`),
    ...(computed.length ? [`${ds.computeKey} AS "${COMPUTE_KEY}"`] : []),
  ]

  // ---------- WHERE / HAVING ----------
  const where = [`${ds.branchColumn} = ANY($1::bigint[])`, ...(ds.baseWhere ?? [])]
  const having: string[] = []

  const postFilters: Filter[] = []
  for (const flt of spec.filters) {
    if (!OPS.has(flt.op)) throw new Error(`Operator not allowed: ${flt.op}`)
    const f = F(flt.field)
    // worked-out columns are compared once they are filled in
    if (f.compute) { postFilters.push(flt); continue }
    // personal data: exact match on the whole number only, and only with KYC access
    if (f.sensitive) {
      if (level === "none") throw new Error(`Searching by ${f.label} needs KYC access`)
      if (!f.sensitive.search || flt.op !== "=") throw new Error(`${f.label} can only be searched with the complete number`)
      const v = normalizeSearch(String(flt.value), f.sensitive.normalize)
      if (!v) throw new Error(`Give the complete ${f.label} to search`)
      where.push(`${f.sensitive.search} = ${p(v)}::text`)
      continue
    }
    if (f.aggregate === "COUNT") {
      // "villages with more than 50 loans" — a count can only be compared per group
      if (!grouped) throw new Error("A count filter needs a grouped report (e.g. village wise)")
      flt.scope = "group"
    }
    const cast = f.type === "number" ? "::numeric" : f.type === "date" ? "::date" : "::text"
    const lhs = f.type === "text" ? `(${S(f)})::text` : f.aggregate === "COUNT" ? aggExpr(f) : S(f)
    let cond: string
    if (flt.op === "BETWEEN") cond = `${lhs} BETWEEN ${p(flt.value)}${cast} AND ${p(flt.value2)}${cast}`
    else if (flt.op === "ILIKE") cond = `${lhs} ILIKE ${p(String(flt.value))}`
    else if (flt.op === "NOT ILIKE") cond = `COALESCE(${lhs}, '') NOT ILIKE ${p(String(flt.value))}`
    else if (flt.op === "!=" && f.type === "text") cond = `COALESCE(UPPER(${lhs}), '') <> UPPER(${p(String(flt.value))})`
    else if (f.type === "text") cond = `UPPER(${lhs}) ${flt.op} UPPER(${p(String(flt.value))})`
    else cond = `${lhs} ${flt.op} ${p(flt.value)}${cast}`

    // scope "group" → filter on the group total ("villages with total overdue above 10 lakh")
    if (grouped && f.aggregate && flt.scope === "group") having.push(f.aggregate === "COUNT" ? cond : cond.replace(lhs, aggExpr(f)))
    else where.push(cond)
  }

  if (ds.dateMode !== "param") {
    const dateField = F(spec.dateField ?? ds.dateField)
    if (dateField.type !== "date") throw new Error("Date range must use a date field")
    if (spec.from) where.push(`${S(dateField)} >= ${p(spec.from)}::date`)
    if (spec.to) where.push(`${S(dateField)} <= ${p(spec.to)}::date`)
  }

  // ---------- assemble ----------
  let sql = `SELECT ${select.join(",\n       ")}\nFROM ${from}\nWHERE ${where.join("\n  AND ")}`
  if (groupFields.length) sql += `\nGROUP BY ${groupFields.map(S).join(", ")}`
  if (having.length) sql += `\nHAVING ${having.join(" AND ")}`

  const shown = [...groupFields, ...colFields]
  const sortField = spec.sort ? shown.find(f => f.key === spec.sort!.field) : undefined
  if (spec.sort && !sortField) throw new Error(`Sort column "${spec.sort.field}" is not in this report`)
  // sorting / filtering on a worked-out column happens after it is filled in, so the query returns every row
  const late = !!sortField?.compute || postFilters.length > 0
  if (sortField && !sortField.compute) {
    sql += `\nORDER BY "${sortField.key}" ${spec.sort!.dir === "ASC" ? "ASC" : "DESC"} NULLS LAST`
  } else if (groupFields.length) {
    sql += `\nORDER BY ${groupFields.map(f => `"${f.key}"`).join(", ")}`
  }
  const limit = Math.max(1, Math.min(Number(spec.limit) || MAX_ROWS, MAX_ROWS))
  sql += `\nLIMIT ${late ? MAX_ROWS : limit}`

  return {
    sql,
    params,
    headers: shown.map(f => ({ key: f.key, label: f.label, type: f.type, unit: unitOf(f), perMember: !!f.perMember })),
    ...(computed.length ? { compute: { kind: "loan_dues" as const, fields: computed.map(f => f.key) } } : {}),
    ...(late ? { post: { filters: postFilters, sort: sortField?.compute ? spec.sort : undefined, limit: spec.limit } } : {}),
  }
}

/** Filters / sort / limit on worked-out columns, once the caller has filled them in. */
export function applyPost(rows: Record<string, unknown>[], post: NonNullable<BuiltQuery["post"]>): Record<string, unknown>[] {
  const test = (v: unknown, f: Filter) => {
    if (v === null || v === undefined) return false // not worked out → never matches an amount condition
    const n = Number(v), a = Number(f.value), b = Number(f.value2)
    switch (f.op) {
      case "=": return n === a
      case "!=": return n !== a
      case ">": return n > a
      case "<": return n < a
      case ">=": return n >= a
      case "<=": return n <= a
      case "BETWEEN": return n >= a && n <= b
      default: return false
    }
  }
  let out = rows.filter(r => post.filters.every(f => test(r[f.field], f)))
  if (post.sort) {
    const { field, dir } = post.sort
    const k = dir === "ASC" ? 1 : -1
    out = [...out].sort((x, y) => {
      const a = x[field], b = y[field]
      if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1 // blanks last
      if (b === null || b === undefined) return -1
      return k * (Number(a) - Number(b))
    })
  }
  if (post.limit) out = out.slice(0, Math.max(1, Math.min(Number(post.limit), MAX_ROWS)))
  return out
}
