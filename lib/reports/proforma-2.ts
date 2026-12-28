/**
 * Membership Register (Proforma 2) — the member particulars and the history table.
 *
 * Read-only, from the Member Management / Membership modules:
 *   memberships — membership no., board resolution no. and date, join (registration) date
 *   customers, customer_kycdetails, customer_address — the member's particulars
 *   savings_accounts — S.B. A/c No.
 *   nominee_details (account_number = membership no.) — the membership's nominee(s)
 *   customer_documents (PHOTO) — the member's photo
 * and, for "Particulars of Share Capital, Borrowings, etc", one line per date with
 *   share capital contributed — approved (COMPLETED) share deposits less withdrawals
 *   amount borrowed           — loan disbursements (loan_transaction_details DISBURSEMENT)
 *   deposits kept             — completed deposits into term / recurring deposit accounts
 * up to the To date, with the loan scheme / FD / RD as remarks and the approving officer's
 * initials.
 *
 * A member is in the register when the membership was registered (join_date) between the From
 * and To dates, whatever the membership's status now — the rule of the Member List report.
 *
 * The register's other items (family members, dependents, small / marginal farmer, guardian of
 * a minor nominee, land, houses, farm machinery and vehicles) are not recorded anywhere in the
 * application, so they print empty, ready to be filled in by hand.
 */
import { toPaise } from "@/lib/money"

export type P2Nominee = {
  name: string
  address: string
  relation: string
  dob: string | null // YYYY-MM-DD
  age: number | null
  createdOn: string | null // YYYY-MM-DD
}

export type P2HistoryRow = {
  date: string // YYYY-MM-DD
  shareCapital: number | null
  borrowed: number | null
  deposits: number | null
  remarks: string
  initials: string
}

export type P2Member = {
  membershipNo: string
  joinDate: string
  status: string
  customerCode: string
  boardResolution: string
  name: string
  gender: string
  dateOfBirth: string | null
  fatherOrHusbandName: string
  qualification: string
  community: string
  occupation: string
  address: string
  rationCardNo: string
  voterId: string
  pan: string
  sbAccountNos: string
  telephone: string
  nomineeNameAndAddress: string
  nomineeRelation: string
  /** Shown only for a nominee who is a minor at the To date */
  nomineeDobIfMinor: string | null
  nominationDate: string | null
  /** customer_documents id of the current photo (the image is fetched separately) */
  photoId: string | null
  /** The photo as a data: URL, filled in by the browser before printing */
  photoDataUrl?: string
  history: P2HistoryRow[]
}

export type P2Report = {
  members: P2Member[]
  /** Memberships of the branch registered in the period (for reconciliation) */
  registeredCount: number
}

/** One history amount before grouping by date. */
export type P2Entry = {
  membershipNo: string
  date: string
  kind: "share" | "loan" | "deposit"
  /** Rupees; a share withdrawal is negative */
  amount: number
  remark: string
  initials: string
}

const clean = (v: unknown) => {
  const t = v == null ? "" : String(v).trim()
  return t && !/^(null|undefined)$/i.test(t) ? t : ""
}

/** "Male" / "Female" / "Others" from the stored gender. */
export function genderText(g: unknown): string {
  const t = clean(g).toLowerCase()
  return t ? t[0].toUpperCase() + t.slice(1) : ""
}

/** The member's current address on one line: house no., street, village, taluk, district, state - pincode. */
export function addressText(a: Record<string, unknown> | null | undefined): string {
  if (!a) return ""
  const parts = ["house_no", "street", "village", "thaluk", "district", "state"].map((k) => clean(a[k])).filter(Boolean)
  const pin = clean(a.pincode)
  const line = parts.join(", ")
  return pin ? (line ? `${line} - ${pin}` : pin) : line
}

/** Whole years from a date of birth to a date (YYYY-MM-DD). */
export function ageOn(dob: string, on: string): number {
  const [y1, m1, d1] = dob.split("-").map(Number)
  const [y2, m2, d2] = on.split("-").map(Number)
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0)
}

/** Nominee items of the register from the membership's nominee(s). */
export function nomineeItems(list: P2Nominee[], asOf: string) {
  const minor = (n: P2Nominee) => (n.dob ? ageOn(n.dob, asOf) < 18 : n.age != null && n.age < 18)
  return {
    nomineeNameAndAddress: list.map((n) => [n.name, n.address].map(clean).filter(Boolean).join(", ")).filter(Boolean).join("; "),
    nomineeRelation: [...new Set(list.map((n) => clean(n.relation)).filter(Boolean))].join(", "),
    nomineeDobIfMinor: list.filter((n) => minor(n) && n.dob).map((n) => n.dob!).sort()[0] ?? null,
    nominationDate: list.map((n) => n.createdOn).filter((d): d is string => !!d).sort()[0] ?? null,
  }
}

/**
 * Groups the history amounts into one line per member and date (in date order): share
 * capital, borrowings and deposits summed in paise; remarks and initials listed once each.
 */
export function buildHistory(entries: P2Entry[]): Map<string, P2HistoryRow[]> {
  type Acc = { share: number; loan: number; deposit: number; has: Set<string>; remarks: string[]; initials: string[] }
  const byMember = new Map<string, Map<string, Acc>>()
  for (const e of entries) {
    const dates = byMember.get(e.membershipNo) ?? byMember.set(e.membershipNo, new Map()).get(e.membershipNo)!
    const acc = dates.get(e.date) ?? dates.set(e.date, { share: 0, loan: 0, deposit: 0, has: new Set(), remarks: [], initials: [] }).get(e.date)!
    acc[e.kind] += toPaise(e.amount)
    acc.has.add(e.kind)
    const remark = clean(e.remark)
    if (remark && !acc.remarks.includes(remark)) acc.remarks.push(remark)
    const ini = clean(e.initials)
    if (ini && !acc.initials.includes(ini)) acc.initials.push(ini)
  }
  const out = new Map<string, P2HistoryRow[]>()
  for (const [no, dates] of byMember) {
    out.set(
      no,
      [...dates.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([date, a]) => ({
          date,
          shareCapital: a.has.has("share") ? a.share / 100 : null,
          borrowed: a.has.has("loan") ? a.loan / 100 : null,
          deposits: a.has.has("deposit") ? a.deposit / 100 : null,
          remarks: a.remarks.join(", "),
          initials: a.initials.join(", "),
        }))
    )
  }
  return out
}

/** Membership numbers are digit strings of different lengths: compare them as numbers. */
export function compareMembershipNo(a: string, b: string): number {
  const x = a.replace(/^0+/, "")
  const y = b.replace(/^0+/, "")
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0)
}

/**
 * The optional Membership No filter (single-member register), trimmed.
 * "" → no filter (null); a malformed value → undefined (reject the request).
 */
export function membershipNoFilter(raw: string | null | undefined): string | null | undefined {
  const v = String(raw ?? "").trim()
  if (!v) return null
  return /^[A-Za-z0-9/-]{1,30}$/.test(v) ? v : undefined
}

/** Register order: by registration date, then membership number. */
export function sortRegister(members: P2Member[]): P2Member[] {
  return [...members].sort((a, b) => (a.joinDate < b.joinDate ? -1 : a.joinDate > b.joinDate ? 1 : compareMembershipNo(a.membershipNo, b.membershipNo)))
}
