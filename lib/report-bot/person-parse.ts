// Understanding questions about the people behind the accounts, for every member report:
//   * Aadhaar / PAN numbers typed in a question → exact search filters ("loans of aadhaar 1234 5678 9012")
//   * "member details", "KYC details", "contact details" → that group of columns
//   * a loan list with personal data → the loan account statement columns, with Loan Collection's
//     interest / penal / total outstanding ("gold loan outstanding with aadhaar, pan and address")
// What a user may then actually see is decided by access.ts, never here.
import type { Dataset } from "./catalog-types"
import type { Filter, ReportSpec } from "./spec"

// ---------------------------------------------------------------------------
// ID numbers (taken out of the question before spelling correction and amounts)
// ---------------------------------------------------------------------------
const AADHAAR_KEYED = /\b(?:aadhaa?r|aadhar|adhaa?r|uid)(?:\s*card)?(?:\s*(?:no|number|num|#))?\.?\s*[:#-]?\s*(\d{4}[\s-]?\d{4}[\s-]?\d{4})(?!\d)/i
// written in groups of four without the word ("1234 5678 9012") — never a bare 12-digit run (account numbers)
const AADHAAR_GROUPED = /(?<![\d.,])(\d{4}[\s-]\d{4}[\s-]\d{4})(?![\d.,])/
const PAN = /\b(?:pan(?:\s*card)?(?:\s*(?:no|number))?\.?\s*[:#-]?\s*)?([a-z]{5}\d{4}[a-z])\b/i

export function extractIds(text: string): { text: string; filters: Filter[]; found: string[] } {
  let t = text
  const filters: Filter[] = [], found: string[] = []
  const a = AADHAAR_KEYED.exec(t) ?? AADHAAR_GROUPED.exec(t)
  if (a) {
    const digits = a[1].replace(/\D/g, "")
    filters.push({ field: "aadhaar", op: "=", value: digits })
    found.push(`Aadhaar XXXX-XXXX-${digits.slice(-4)}`)
    t = t.replace(a[0], " ")
  }
  const p = PAN.exec(t)
  if (p) {
    const pan = p[1].toUpperCase()
    filters.push({ field: "pan", op: "=", value: pan })
    found.push(`PAN XXXXXX${pan.slice(-4)}`)
    t = t.replace(p[0], " ")
  }
  return { text: t, filters, found }
}

/** Fields an ID search needs, for the message when the report chosen has no member */
export const ID_FIELDS = new Set(["aadhaar", "pan"])

// ---------------------------------------------------------------------------
// column groups
// ---------------------------------------------------------------------------
const MEMBER_DETAILS = /\b(?:members?|borrowers?|customers?|depositors?|their|personal|holders?|account holders?)(?:'?s)? (?:details?|info|information|particulars|profile|data)\b/
const KYC_DETAILS = /\bkyc(?: details?| info(?:rmation)?| documents?| data| numbers?)?\b/
const CONTACT_DETAILS = /\bcontact(?: details?| info(?:rmation)?| nos?| numbers?| address)?\b/

const PERSONAL = ["aadhaar", "pan", "address", "permanent_address"]

/** Loan account columns shown with a borrower's personal data (Loan No, Scheme, Sanction Date and Status are standard) */
export const LOAN_STATEMENT = ["branch", "opened_on", "sanctioned", "disbursed", "outstanding", "interest_outstanding", "penal_outstanding", "total_outstanding", "maturity_date"]

/** Does the question ask for people's details (so "total outstanding" is a column, not a grand total)? */
export function asksForPeople(q: string, ds: Dataset): boolean {
  if (MEMBER_DETAILS.test(q) || KYC_DETAILS.test(q) || CONTACT_DETAILS.test(q)) return true
  return ds.fields.some(f => f.sensitive && f.synonyms.some(s => s.length > 2 && new RegExp(`(^|[^a-z])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(q)))
}

/**
 * Add the column groups the question names. Listing reports only; Members has its own module
 * bundles (member-parse.ts), so only "contact details" applies there. Returns the words used.
 */
export function applyPersonBundles(q: string, spec: ReportSpec, ds: Dataset): string[] {
  const used: string[] = []
  if (spec.groupBy.length || spec.summary) return used
  const add = (k: string) => { if (ds.fields.some(f => f.key === k) && !spec.columns.includes(k)) spec.columns.push(k) }
  // Members has its own module bundles; Member KYC already shows the ID numbers
  const members = ds.key === "members" || ds.key === "kyc"

  const md = q.match(MEMBER_DETAILS)
  if (md && !members) {
    ;["membership_no", "member_name", "aadhaar", "pan", "mobile", "address", "branch"].forEach(add)
    used.push(...md[0].split(" "), "details", "detail", "information", "info")
  }
  const kyc = q.match(KYC_DETAILS)
  if (kyc && !members) {
    ;["aadhaar", "pan", "address"].forEach(add)
    used.push(...kyc[0].split(" "))
  }
  const contact = q.match(CONTACT_DETAILS)
  if (contact) {
    ;["mobile", "address"].forEach(add)
    used.push(...contact[0].split(" "))
  }

  // a loan list with personal data is a borrower statement: the loan's figures as on the screens
  if (ds.key === "loans" && spec.columns.some(c => PERSONAL.includes(c))) {
    LOAN_STATEMENT.forEach(add)
    // "outstanding" / "borrowers" → loans that still owe something (unless a status / amount was asked)
    if (/\b(outstanding|balances?|borrowers?|dues?|owe|owing)\b/.test(q) && !spec.filters.some(f => ["status", "outstanding", "outstanding_as_on"].includes(f.field))) {
      spec.filters.push({ field: "outstanding", op: ">", value: 0 })
      used.push("outstanding", "balance", "balances", "borrower", "borrowers", "due", "dues", "owe", "owing")
    }
    used.push("member", "members", "loan", "details", "account", "accounts")
  }
  return used
}

/** "grouped by branch and loan scheme", "group by village, taluk", "split by scheme & status" */
export function listGroups(q: string): string[] {
  const m = q.match(/\b(?:grouped|group|split|broken down|categori[sz]ed|classified|summari[sz]ed|totalled|totaled) by ([a-z ,&]+?)(?= with\b| for\b| in\b| as on\b| from\b| where\b| above\b| below\b| sorted\b| order\b|$)/)
    ?? q.match(/\b([a-z]+(?: [a-z]+)?(?: ?, ?[a-z]+(?: [a-z]+)?)* (?:and|&) [a-z]+(?: [a-z]+)?) wise\b/)
  if (!m) return []
  return m[1].split(/\s*(?:,|&|\band\b)\s*/).map(s => s.trim()).filter(Boolean)
}

/**
 * "show full aadhaar", "unmasked", "without masking" → true; "mask it again", "hide the numbers" → false.
 * Only a request: access.ts decides whether it is honoured (unmask permission + a stated purpose).
 */
export function revealWanted(q: string): { reveal?: boolean; used: string[] } {
  const on = q.match(/\b(unmask(?:ed)?|without mask(?:ing)?|no mask(?:ing)?|reveal|full (?:aadhaa?r|pan|address|kyc|id|numbers?)|complete (?:aadhaa?r|pan)(?: no| number)?|entire (?:aadhaa?r|pan))\b/)
  if (on) return { reveal: true, used: [...on[0].split(" "), "show", "number", "numbers"] }
  const off = q.match(/\b(mask(?:ed)? (?:it|them|again|the numbers?)|hide (?:the )?(?:aadhaa?r|pan|numbers?|kyc)|masked)\b/)
  if (off) return { reveal: false, used: off[0].split(" ") }
  return { used: [] }
}
