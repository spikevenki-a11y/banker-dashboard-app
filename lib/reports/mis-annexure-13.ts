/**
 * MIS Annexure XIII – Growth in Share Capital: the calculation, kept free of the database so it
 * can be tested on its own.
 *
 * The month is the month of the To Date: "upto previous month" is everything before its first
 * day, "during the month" its first day to the To Date.
 *
 * No. of members (memberships of the branch, as MIS Annexure I)
 *   col 3  upto previous month: joined before the month and not ceased before it
 *   col 4  addition: joined in the month
 *   col 5  reduction: membership closed (close date) in the month
 *   col 6  = 3 + 4 − 5
 *   A membership marked CLOSED without a close date, or with no join date, cannot be placed in
 *   time: it is left out and reported in the notes.
 *
 * Share capital (member_share_transactions, as the Share Capital Ledger, Proforma 1): only
 * COMPLETED rows — the approved ones posted to the member's share balance; PENDING and REJECTED
 * rows never reach it.
 *   col 7  upto previous month: allotted (credit) − redeemed (debit) before the month
 *   col 8  addition: allotted in the month · col 9 reduction: redeemed in the month
 *   col 10 = 7 + 8 − 9
 *
 * Rows, from the membership's member type: INDIVIDUAL → Regular Members - individuals; any other
 * type → Others. Nothing in the application marks a member as State Government, so that row is 0
 * (and said so in the notes). Column 11, % achievement to plan, needs a share capital plan that is
 * not recorded anywhere: N.A.
 *
 * Amounts are kept in paise; they are shown in Rs.'000 only when displayed or exported.
 */

export type A13RowKey = "individuals" | "government" | "others"

export const A13_ROWS: { key: A13RowKey; no: number; label: string }[] = [
  { key: "individuals", no: 1, label: "Regular Members - individuals" },
  { key: "government", no: 2, label: "State Government" },
  { key: "others", no: 3, label: "Others" },
]

export const A13_HEADINGS = {
  members: "No. of members",
  capital: "Share Capital (Amount)",
  cols: [
    "Upto previous month",
    "Addition during the month",
    "Reduction during the month",
    "Total No. (col. 3 + Col. 4 - Col. 5)",
    "Upto previous month",
    "Addition during the month",
    "Reduction during the month",
    "Total Amount at the end of the month (7 + 8 - 9)",
    "% achievement to plan",
  ],
}

export type A13Member = {
  membershipNo: string
  memberType: string | null
  joinDate: string | null
  closeDate: string | null
  status: string | null
}

/** A COMPLETED share transaction (amounts in paise). */
export type A13ShareTxn = { membershipNo: string; date: string; credit: number; debit: number }

export type A13Counts = { previous: number; addition: number; reduction: number; total: number }
export type A13Line = {
  key: A13RowKey | "total"
  no: number | null
  label: string
  members: A13Counts
  /** paise */
  capital: A13Counts
  /** null = no plan recorded (N.A.) */
  planPercent: number | null
}

export type A13Report = {
  monthStart: string
  lines: A13Line[]
  /** Members at the end counted directly equal col 6 */
  reconciled: boolean
  closedWithoutDate: number
  noJoinDate: number
  /** Share transactions of a membership not on record in the branch (counted under Others) */
  sharesWithoutMember: number
  notes: string[]
}

const isClosed = (s: string | null) => String(s ?? "").trim().toUpperCase() === "CLOSED"
const zero = (): A13Counts => ({ previous: 0, addition: 0, reduction: 0, total: 0 })

/** First day of the month of an ISO date. */
export const monthStartOf = (iso: string) => `${iso.slice(0, 7)}-01`

/** Annexure row of a member type. */
export function rowOfMemberType(t: string | null | undefined): A13RowKey {
  return String(t ?? "").trim().toUpperCase() === "INDIVIDUAL" ? "individuals" : "others"
}

export function buildAnnexure13(input: { to: string; members: A13Member[]; shares: A13ShareTxn[] }): A13Report {
  const { to } = input
  const ms = monthStartOf(to)
  const byRow: Record<A13RowKey, { members: A13Counts; capital: A13Counts }> = {
    individuals: { members: zero(), capital: zero() },
    government: { members: zero(), capital: zero() },
    others: { members: zero(), capital: zero() },
  }

  let closedWithoutDate = 0
  let noJoinDate = 0
  let atEndDirect = 0
  const rowOfNo = new Map<string, A13RowKey>()
  for (const m of input.members) {
    const row = rowOfMemberType(m.memberType)
    rowOfNo.set(String(m.membershipNo).trim(), row)
    if (!m.closeDate && isClosed(m.status)) { closedWithoutDate++; continue }
    if (!m.joinDate) { noJoinDate++; continue }
    const j = m.joinDate
    const c = m.closeDate
    const k = byRow[row].members
    if (j < ms && (c === null || c >= ms)) k.previous++
    if (j >= ms && j <= to) k.addition++
    if (c !== null && c >= ms && c <= to) k.reduction++
    if (j <= to && (c === null || c > to)) atEndDirect++
  }

  let sharesWithoutMember = 0
  for (const t of input.shares) {
    if (t.date > to) continue
    const no = String(t.membershipNo).trim()
    let row = rowOfNo.get(no)
    if (!row) { sharesWithoutMember++; row = "others" }
    const k = byRow[row].capital
    if (t.date < ms) k.previous += t.credit - t.debit
    else {
      k.addition += t.credit
      k.reduction += t.debit
    }
  }

  const finish = (k: A13Counts) => ({ ...k, total: k.previous + k.addition - k.reduction })
  const lines: A13Line[] = A13_ROWS.map((r) => ({
    key: r.key,
    no: r.no,
    label: r.label,
    members: finish(byRow[r.key].members),
    capital: finish(byRow[r.key].capital),
    planPercent: null,
  }))
  const add = (f: "members" | "capital") =>
    lines.reduce(
      (t, l) => ({
        previous: t.previous + l[f].previous,
        addition: t.addition + l[f].addition,
        reduction: t.reduction + l[f].reduction,
        total: t.total + l[f].total,
      }),
      zero()
    )
  lines.push({ key: "total", no: null, label: "Total", members: add("members"), capital: add("capital"), planPercent: null })

  const reconciled = lines[lines.length - 1].members.total === atEndDirect
  const notes: string[] = ["State Government: no member is recorded as State Government, so the row is 0."]
  if (closedWithoutDate) notes.push(`${closedWithoutDate} closed membership(s) have no close date and are left out of the member counts.`)
  if (noJoinDate) notes.push(`${noJoinDate} membership(s) have no join date and are left out of the member counts.`)
  if (sharesWithoutMember) notes.push(`${sharesWithoutMember} share transaction(s) belong to a membership not on record in this branch; they are shown under Others.`)
  if (!reconciled) notes.push("Members at the end do not equal upto previous month + addition − reduction; check join and close dates.")

  return { monthStart: ms, lines, reconciled, closedWithoutDate, noJoinDate, sharesWithoutMember, notes }
}

// ── Display ──────────────────────────────────────────────────────────────────

const dmy = (iso: string) => {
  const [y, m, d] = iso.split("-")
  return `${d}-${m}-${y}`
}
const isMonthEnd = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate() === d
}

/** "For The Month Ended : dd-mm-yyyy", or the part month when the To Date is not a month end. */
export function a13PeriodText(to: string): string {
  return isMonthEnd(to) ? `For The Month Ended : ${dmy(to)}` : `For The Period : ${dmy(monthStartOf(to))} to ${dmy(to)}`
}

/** Paise → Rs. thousands (unrounded; rounded to 2 decimals only when shown). */
export const a13Thousands = (paise: number) => paise / 100000
