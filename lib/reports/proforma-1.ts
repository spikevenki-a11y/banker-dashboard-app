/**
 * Share Capital Ledger (Proforma 1) — the figures.
 *
 * Built only from the Share module's own records, read-only:
 *   member_share_transactions — one row per share deposit (credit_amount: shares allotted) or
 *     withdrawal (debit_amount: shares redeemed). Only COMPLETED rows count: those are the
 *     approved vouchers that applyApprovedShareTransactions (lib/share-balance.ts) has posted to
 *     the member's share balance; PENDING and REJECTED rows never reach it.
 *   memberships — member name (via customers), board resolution number and date.
 *   config_share.share_face_value — value of one share, so No. of shares = value ÷ face value.
 *
 * As on the reference sheet, a member's ledger lists every approved transaction up to the To
 * date (the balance runs from the first allotment), so for every member and for the grand total
 *   Balance = Allotted − Redeemed.
 * A member is in the report when the member had shares during the period: a transaction between
 * the From and To dates, or a balance brought forward into the period.
 *
 * No. of Days (column 17) is how long the balance after the row was held: up to the next row's
 * date, or for the last row up to and including the To date. Products (column 18) = balance
 * value × days, the usual basis for dividend on a daily-product method.
 *
 * Money is added in whole paise so totals are exact; share counts come from the summed value.
 */
import { toPaise } from "@/lib/money"

export type P1Member = {
  membershipNo: string
  name: string
  boardResolutionNo: string | null
  boardResolutionDate: string | null // YYYY-MM-DD
}

export type P1Txn = {
  id: string
  membershipNo: string
  date: string // YYYY-MM-DD
  voucherNo: string | null
  credit: number // rupees: shares allotted
  debit: number // rupees: shares redeemed
  initials: string
}

/** A share count and its value (rupees). count is null when the face value is not configured. */
export type P1Qty = { count: number | null; value: number }

export type P1Row = {
  id: string
  date: string
  particulars: "Allotment" | "Redemption"
  boardResolution: string
  dayBookFolio: string
  allotted: P1Qty | null
  redeemed: P1Qty | null
  balance: P1Qty
  days: number
  products: number
  initials: string
}

export type P1Totals = { allotted: P1Qty; redeemed: P1Qty; balance: P1Qty; products: number }

export type P1Ledger = P1Totals & {
  membershipNo: string
  name: string
  rows: P1Row[]
}

export type P1Report = {
  /** Value of one share (rupees); null when the branch has no share configuration */
  faceValue: number | null
  members: P1Ledger[]
  total: P1Totals & { members: number }
}

const DAY_MS = 86_400_000
const dayNo = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS

const dmy = (iso: string | null) => {
  if (!iso) return ""
  const [y, m, d] = iso.split("-")
  return `${d}-${m}-${y}`
}

/** Membership numbers are digit strings of different lengths: compare them as numbers. */
export function compareMembershipNo(a: string, b: string): number {
  const x = a.replace(/^0+/, "")
  const y = b.replace(/^0+/, "")
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0)
}

/** Initials of the officer who approved the entry: "Senthil Kumar" → "SK" (a single word stays whole). */
export function initialsOf(fullName: string | null | undefined, username?: string | null): string {
  const words = String(fullName ?? "").trim().split(/[\s.]+/).filter(Boolean)
  if (words.length > 1) return words.map((w) => w[0]!.toUpperCase()).join("")
  return words[0] ?? String(username ?? "").trim()
}

/** "No. & Date of Board Resolution" from the membership: "1234 / 25-01-2025". */
export function boardResolutionText(m: Pick<P1Member, "boardResolutionNo" | "boardResolutionDate"> | undefined): string {
  const no = String(m?.boardResolutionNo ?? "").trim()
  const date = dmy(m?.boardResolutionDate ?? null)
  return [no, date].filter(Boolean).join(" / ")
}

/**
 * Builds the ledger. `txns` are the COMPLETED share transactions of the branch dated up to the
 * To date, in posting order (date, then entry time); `members` gives names and resolutions.
 */
export function buildProforma1(
  members: P1Member[],
  txns: P1Txn[],
  from: string,
  to: string,
  faceValue: number | null,
): P1Report {
  const facePaise = faceValue && faceValue > 0 ? toPaise(faceValue) : 0
  const qty = (paise: number): P1Qty => ({
    count: facePaise ? Math.round((paise / facePaise) * 100) / 100 : null,
    value: paise / 100,
  })
  const byNo = new Map(members.map((m) => [m.membershipNo, m]))

  // Group by member, keeping each member's posting order
  const perMember = new Map<string, P1Txn[]>()
  for (const t of txns) {
    if (t.date > to) continue
    const list = perMember.get(t.membershipNo) ?? perMember.set(t.membershipNo, []).get(t.membershipNo)!
    list.push(t)
  }

  const ledgers: P1Ledger[] = []
  const toDay = dayNo(to)
  for (const [membershipNo, list] of perMember) {
    // Had shares during the period: a transaction in it, or a balance brought into it
    const broughtForward = list.filter((t) => t.date < from).reduce((s, t) => s + toPaise(t.credit) - toPaise(t.debit), 0)
    if (broughtForward === 0 && !list.some((t) => t.date >= from)) continue

    const member = byNo.get(membershipNo)
    let balance = 0
    let allotted = 0
    let redeemed = 0
    let productPaise = 0
    const rows: P1Row[] = list.map((t, i) => {
      const credit = toPaise(t.credit)
      const debit = toPaise(t.debit)
      allotted += credit
      redeemed += debit
      balance += credit - debit
      const next = list[i + 1]
      const days = next ? dayNo(next.date) - dayNo(t.date) : toDay - dayNo(t.date) + 1
      productPaise += balance * days
      return {
        id: t.id,
        date: t.date,
        particulars: credit > 0 ? "Allotment" : "Redemption",
        // The resolution that admitted the member goes with the member's first allotment
        boardResolution: i === 0 && credit > 0 ? boardResolutionText(member) : "",
        dayBookFolio: t.voucherNo ?? "",
        allotted: credit > 0 ? qty(credit) : null,
        redeemed: debit > 0 ? qty(debit) : null,
        balance: qty(balance),
        days,
        products: (balance * days) / 100,
        initials: t.initials,
      }
    })
    ledgers.push({
      membershipNo,
      name: member?.name ?? "",
      rows,
      allotted: qty(allotted),
      redeemed: qty(redeemed),
      balance: qty(allotted - redeemed),
      products: productPaise / 100,
    })
  }
  ledgers.sort((a, b) => compareMembershipNo(a.membershipNo, b.membershipNo))

  // Grand totals: the sum of the members' totals
  const sumOf = (pick: (l: P1Ledger) => number) => ledgers.reduce((s, l) => s + Math.round(pick(l) * 100), 0)
  const allotted = sumOf((l) => l.allotted.value)
  const redeemed = sumOf((l) => l.redeemed.value)
  return {
    faceValue: facePaise ? facePaise / 100 : null,
    members: ledgers,
    total: {
      members: ledgers.length,
      allotted: qty(allotted),
      redeemed: qty(redeemed),
      balance: qty(sumOf((l) => l.balance.value)),
      products: sumOf((l) => l.products) / 100,
    },
  }
}
