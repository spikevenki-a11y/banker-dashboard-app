// Member-specific understanding, used by parser.ts:
//   * names and mobile numbers ("member named Ravi Kumar", "mobile 98765") → search filters
//   * "members with / having / who have …" → the Members report even when a module word is louder
//   * module words → member-level columns ("with savings details" → SB a/c nos + savings balance)
//   * "who have loans but no savings", "both savings and FD" → Has Loan / Has Savings filters
//   * an amount with no column named ("balances above 50,000") → the one balance column shown, or a question
import { MEMBER_BUNDLES, MEMBER_SUMMARY_COLUMNS } from "./catalog-members"
import type { Dataset } from "./catalog-types"
import type { Filter, ReportSpec } from "./spec"
import { extractIds } from "./person-parse"

/** Placeholder field for an amount condition that named no column (resolved by resolveMemberAmounts) */
export const ANY_AMOUNT = "__amount__"

// words that end a name ("member named ravi kumar with savings")
const NAME_END = String.raw`(?=\s+(?:with|and|in|from|who|whose|having|that|which|mobile|phone|village|branch|his|her|their|details?|profile|loans?|savings|deposits?|fd|account|accounts)\b|\s*[,.?!]|\s*$)`
const NAME_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:named|name is|name like|name starts with|name starting with|called|by name|whose name is)\s+([a-z][a-z. ]{1,40}?)${NAME_END}`),
  new RegExp(String.raw`\b(?:find|search|search for|look up|lookup|locate)\s+(?:a\s+|the\s+)?members?\s+([a-z][a-z. ]{1,40}?)${NAME_END}`),
]
// words that can follow "find member" without being a name
const NOT_A_NAME = /^(no|number|list|details?|profile|with|by|wise|count|register|summary|who|whose|having|named|that|which|in|from|all|active|inactive|closed)\b/

/**
 * Pull person search terms out of the raw question before spelling correction touches them
 * (names are not vocabulary — "Ravi" must not be "corrected").
 */
export function extractPeople(text: string): { text: string; filters: Filter[]; found: string[] } {
  // Aadhaar / PAN first: they look like amounts and misspellings
  const ids = extractIds(text)
  let t = " " + ids.text.toLowerCase().replace(/[“”"'`]/g, "").replace(/\s+/g, " ").trim() + " "
  const filters: Filter[] = [...ids.filters], found: string[] = [...ids.found]
  for (const re of NAME_PATTERNS) {
    const m = re.exec(t)
    if (!m) continue
    const name = m[1].trim().replace(/\.$/, "")
    if (name.length < 2 || NOT_A_NAME.test(name)) continue
    filters.push({ field: "member_name", op: "ILIKE", value: `%${name}%` })
    found.push(`name "${name}"`)
    // keep the trigger's "member" word for choosing the report, drop the name itself
    t = t.replace(m[0], /members?/.test(m[0]) ? " member " : " ")
    break
  }
  const mob = /\b(?:mobile|phone|cell|contact)(?:\s*(?:no|number|num))?\s*[:#]?\s*(\+?91[\s-]?)?(\d[\d\s-]{3,12}\d)\b/.exec(t) ?? /(?<![\d.])(\+?91[\s-]?)?([6-9]\d{9})(?![\d.])/.exec(t)
  if (mob) {
    const digits = mob[2].replace(/\D/g, "")
    if (digits.length >= 4) {
      filters.push({ field: "mobile", op: "ILIKE", value: `%${digits}%` })
      found.push(`mobile ${digits}`)
      t = t.replace(mob[0], " ")
    }
  }
  return { text: t.trim(), filters, found }
}

/** "members with …", "members who have …", "member wise savings", "member list having loans" */
export function isMemberCentric(q: string): boolean {
  return /\bmembers?\b(?:\s+(?:list|register|details))?\s+(?:[a-z]+\s+){0,3}?(?:with|having|who have|who has|that have|which have|along with|and their|their|holding|but|without)\b/.test(q) ||
    /\bmember[ -]?wise\b/.test(q) ||
    /\b(?:member|members) (?:financial|account|consolidated|complete) summary\b|\bsummary of (?:all )?members\b/.test(q)
}

const SUMMARY_WORDS = /\b(financial summary|account summary|all modules|across all modules|across modules|consolidated|complete summary|360|assets and liabilities|net position)\b/

/**
 * Members report: module columns, has / has-not filters, "member wise" = one row per member.
 * Returns the phrases it used.
 */
export function applyMemberRules(q: string, spec: ReportSpec, ds: Dataset): string[] {
  const used: string[] = []
  if (ds.key !== "members") return used
  const add = (k: string) => { if (ds.fields.some(f => f.key === k) && !spec.columns.includes(k)) spec.columns.push(k) }
  const setHasEarly = (field: string, value: "YES" | "NO") => {
    spec.filters = spec.filters.filter(f => f.field !== field)
    spec.filters.push({ field, op: "=", value })
  }

  // the Members report is already one row per member — "member wise" is not a grouping by name
  if (spec.groupBy.some(g => g === "member_name" || g === "membership_no")) {
    spec.groupBy = spec.groupBy.filter(g => g !== "member_name" && g !== "membership_no")
    used.push("member wise", "member-wise", "memberwise")
  }

  // "complete member financial summary", "account summary across all modules", "assets and liabilities"
  const summary = SUMMARY_WORDS.test(q)
  if (summary) {
    MEMBER_SUMMARY_COLUMNS.forEach(add)
    used.push(...(q.match(SUMMARY_WORDS) ?? []), "financial", "summary", "consolidated", "modules", "across", "complete", "assets", "liabilities")
    if (!/\b(how many|count|number of|total no)\b/.test(q)) delete spec.summary
  }

  // module words → that module's member-level columns
  for (const b of MEMBER_BUNDLES) {
    const m = q.match(b.words)
    if (!m) continue
    // a single amount column was asked for ("total savings balance") — don't add the account list too
    const amountOnly = b.module !== "kyc" && b.columns.slice(1).some(c => spec.columns.includes(c)) && !/\b(account|details?|no|number|numbers)\b/.test(q)
    for (const c of b.columns) if (!(amountOnly && c === b.columns[0])) add(c)
    used.push(m[0], "details", "detail", "account", "accounts", "number", "numbers")
  }

  // gold loans asked for, other loans not: the loan columns are the gold-loan ones
  const goldAsked = MEMBER_BUNDLES.find(b => b.module === "gold loan")!.words.test(q) && /\b(gold|jewel)\b/.test(q)
  const otherLoans = MEMBER_BUNDLES.find(b => b.module === "loan")!.words.test(q)
  if (goldAsked && !otherLoans) {
    spec.columns = spec.columns.filter(c => c !== "loan_accounts").map(c => (c === "loan_outstanding" ? "gold_outstanding" : c))
    spec.columns = Array.from(new Set(spec.columns))
    spec.filters.forEach(f => { if (f.field === "loan_outstanding") f.field = "gold_outstanding" })
    used.push("gold", "jewel", "loan", "loans", "outstanding", "balance", "balances")
  }
  // "overdue gold loans" → members with an overdue gold loan, and how much is overdue
  if (goldAsked && /\b(overdue|arrears?|defaulters?|defaulted)\b/.test(q)) {
    setHasEarly("has_overdue_gold", "YES")
    add("gold_overdue")
    used.push("overdue", "arrear", "arrears", "defaulter", "defaulters", "defaulted")
  }
  // "active loan accounts" is about the loans (live = something outstanding), not the member's status
  if (/\bactive (?:gold |jewel )?loans?\b/.test(q) && !/\bactive members?\b/.test(q)) {
    spec.filters = spec.filters.filter(f => !(f.field === "status" && String(f.value).toUpperCase() === "ACTIVE"))
    setHasEarly(goldAsked && !otherLoans ? "has_gold_loan" : "has_loan", "YES")
    used.push("active")
  }

  // has / has-not: "who have loans but no savings", "having both savings and fd", "without locker"
  const setHas = (field: string, value: "YES" | "NO") => {
    if (!field) return
    spec.filters = spec.filters.filter(f => f.field !== field)
    spec.filters.push({ field, op: "=", value })
  }
  const possession = q.match(/\b(?:who have|who has|that have|that has|which have|having|have|has|holding|with both|both)\b(.*)$/)
  if (possession) {
    const [yesPart, noPart = ""] = possession[1].split(/\b(?:but no|but not|but without|but don'?t have|but do not have|and no|without|but)\b/)
    for (const b of MEMBER_BUNDLES) {
      if (b.has && b.words.test(yesPart) && !/\b(no|not|without)\s+(?:any\s+)?$/.test(yesPart.slice(0, yesPart.search(b.words)))) { setHas(b.has, "YES"); used.push("have", "has", "having", "holding", "both", "who") }
      if (b.has && b.words.test(noPart)) { setHas(b.has, "NO"); used.push("but", "no", "not", "without") }
    }
  }
  for (const b of MEMBER_BUNDLES) {
    if (!b.has) continue
    const neg = new RegExp(String.raw`\b(?:no|without|not having|don'?t have|do not have|doesn'?t have|does not have|with no|zero)\s+(?:any\s+|a\s+)?` + b.words.source.replace(/^\\b|\\b$/g, "") + String.raw`\b`)
    if (neg.test(q)) { setHas(b.has, "NO"); used.push("no", "without", "not", "having", "don't", "dont", "do", "have", "with", "zero", "any") }
  }

  // "from this branch" — every report is already limited to the user's branch
  if (/\b(this|my|our|current) branch\b/.test(q)) used.push("this branch", "my branch", "our branch", "current branch", "branch")
  return used
}

/**
 * Amount conditions that named no column ("filter balances above ₹50,000"):
 * the only amount column the user asked for wins; otherwise ask which one.
 */
export function resolveMemberAmounts(q: string, spec: ReportSpec, ds: Dataset, previousColumns: string[] = []): { ask?: string } {
  const open = spec.filters.filter(f => f.field === ANY_AMOUNT)
  if (!open.length) return {}
  const money = (k: string) => ds.fields.find(f => f.key === k && f.type === "number" && f.aggregate === "SUM" && (f.unit ?? "money") === "money")
  const asked = Array.from(new Set([...previousColumns, ...spec.columns])).filter(k => money(k))
  const saysBalance = /\bbalances?\b/.test(q)
  let pool = saysBalance ? asked.filter(k => /balance/.test(k)) : asked
  if (!pool.length && saysBalance) pool = asked
  if (pool.length === 1) {
    open.forEach(f => (f.field = pool[0]))
    if (!spec.columns.includes(pool[0])) spec.columns.push(pool[0])
    return {}
  }
  const options = (pool.length ? pool : ["sb_balance", "dep_balance", "loan_outstanding", "share_balance"]).map(k => money(k)?.label).filter(Boolean)
  const shown = open.map(f => (f.op === "BETWEEN" ? `between ${f.value} and ${f.value2}` : `${f.op} ${Number(f.value).toLocaleString("en-IN")}`)).join(", ")
  return { ask: `Which amount should be ${shown}? ${options.join(", ")}. For example: "savings balance above 50000" or "loan outstanding above 1 lakh".` }
}

/** Borrowings / investments asked about in a member report: they are the society's own accounts. */
export function memberOnlyNote(q: string, datasetKey: string): string | null {
  if (datasetKey !== "members" || !/\b(borrowings?|investments?)\b/.test(q)) return null
  return "Borrowings and investments are the society's own accounts with other banks (Bank Level) — they are not linked to members, so they can't be shown per member. Ask for \"borrowings balance\" or \"investments balance\" to see them."
}
