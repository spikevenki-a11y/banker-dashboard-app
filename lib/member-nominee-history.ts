// Edit Member → Nominees: what changed between the member's saved nominees and the list
// saved now, for member_edit_history (section 'nominees', scripts/112). Pure, so the rules
// are unit-tested; PUT /api/members/nominees reads the rows and writes the history.
//
// Nominees are matched by their nominee_details id (the client sends back the id of every
// nominee it kept), not by position, so removing nominee 2 of 3 is one removal — not a
// change to nominee 2 and a removal of nominee 3.
//   added    — no id, or an id that isn't one of the saved nominees: Previous empty
//   modified — same id, details differ: Previous / Updated = full details
//   removed  — a saved id the new list doesn't keep: Updated empty
// Unchanged nominees (and a reordered list) record nothing.

import { formatDate } from "@/lib/date-format"

export const NOMINEE_HISTORY_SECTION = "nominees"
/** member_edit_history.field_name is VARCHAR(50) */
const FIELD_NAME_MAX = 50

export type NomineeRecord = {
  /** nominee_details.id of a saved nominee; null for a new one */
  id: string | null
  name: string
  relation: string
  is_member: boolean
  member_id: string | null
  dob: string | null // YYYY-MM-DD
  gender: string | null
  age: number | null
  address: string | null
  phone: string | null
  percentage: number | null
  guardian_name: string | null
}

export type NomineeHistoryChange = {
  kind: "added" | "modified" | "removed"
  field_name: string
  old_value: string | null
  new_value: string | null
}

const text = (v: unknown) => (v == null ? "" : String(v).trim())

/** Hundredths, so 50 and "50.00" compare equal. */
const pct = (v: number | string | null | undefined) => {
  const n = Number(v)
  return v == null || v === "" || !Number.isFinite(n) ? null : Math.round(n * 100) / 100
}

/** One line with every detail of a nominee, as recorded in the history. */
export function nomineeSummary(n: NomineeRecord): string {
  const share = pct(n.percentage)
  return [
    `Name: ${text(n.name)}`,
    `Relationship: ${text(n.relation)}`,
    n.is_member && text(n.member_id) ? `Member No: ${text(n.member_id)}` : "Non-member",
    text(n.dob) ? `DOB: ${formatDate(text(n.dob))}` : null,
    text(n.gender) ? `Gender: ${text(n.gender)}` : null,
    text(n.phone) ? `Phone: ${text(n.phone)}` : null,
    text(n.address) ? `Address: ${text(n.address)}` : null,
    text(n.guardian_name) ? `Guardian: ${text(n.guardian_name)}` : null,
    share !== null ? `Share: ${share}%` : null,
  ]
    .filter(Boolean)
    .join("; ")
}

/**
 * History field name for a nominee: "Nominee - <name>", within the column's 50 characters.
 * `prefix` names where the nominee belongs when it isn't the membership itself, e.g.
 * "A/c 2310800101000025 " for a savings account's nominee.
 */
export function nomineeFieldName(n: Pick<NomineeRecord, "name">, prefix = ""): string {
  const name = text(n.name) || "(no name)"
  return `${prefix}Nominee - ${name}`.slice(0, FIELD_NAME_MAX)
}

/** Field-name prefix for a savings account's nominees in member_edit_history. */
export const savingsNomineeFieldPrefix = (accountNumber: string | number) => `A/c ${String(accountNumber).trim()} `

/** History rows for replacing `before` (saved) with `after` (as stored after the save). */
export function diffNominees(
  before: NomineeRecord[],
  after: NomineeRecord[],
  opts: { fieldPrefix?: string } = {}
): NomineeHistoryChange[] {
  const fieldName = (n: NomineeRecord) => nomineeFieldName(n, opts.fieldPrefix)
  const saved = new Map(before.filter((n) => n.id).map((n) => [String(n.id), n]))
  const kept = new Set<string>()
  const changes: NomineeHistoryChange[] = []

  for (const n of after) {
    const id = n.id ? String(n.id) : ""
    const prev = id && !kept.has(id) ? saved.get(id) : undefined
    if (!prev) {
      changes.push({ kind: "added", field_name: fieldName(n), old_value: null, new_value: nomineeSummary(n) })
      continue
    }
    kept.add(id)
    const oldText = nomineeSummary(prev)
    const newText = nomineeSummary(n)
    if (oldText !== newText) {
      changes.push({ kind: "modified", field_name: fieldName(n), old_value: oldText, new_value: newText })
    }
  }

  for (const n of before) {
    if (n.id && kept.has(String(n.id))) continue
    changes.push({ kind: "removed", field_name: fieldName(n), old_value: nomineeSummary(n), new_value: null })
  }
  return changes
}

/**
 * A nominee listed twice: the same member nominee (membership no), or a non-member with
 * the same name (case and spacing ignored) and date of birth. Returns an error or null.
 */
export function duplicateNomineeError(
  nominees: { name?: string | null; dob?: string | null; is_member?: boolean; membership_id?: string | number | null }[]
): string | null {
  const seen = new Map<string, number>()
  for (const [i, n] of nominees.entries()) {
    const key = n.is_member
      ? `M:${text(n.membership_id)}`
      : `N:${text(n.name).toLowerCase().replace(/\s+/g, " ")}|${text(n.dob)}`
    const first = seen.get(key)
    if (first !== undefined) return `Nominee ${i + 1} is the same person as nominee ${first + 1}.`
    seen.set(key, i)
  }
  return null
}
