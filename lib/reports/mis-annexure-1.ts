/**
 * MIS Annexure I – Coverage of Membership: the calculation, kept free of the database so it can be
 * tested on its own.
 *
 * Members (memberships of the branch)
 *   Row 2  at the beginning of the year: joined before the From Date and not ceased before it
 *   Row 3  admitted: joined on or between the From and To dates
 *   Row 4  ceased: membership closed (close date) on or between the From and To dates
 *   Row 5  at the end: joined on or before the To Date and not ceased by it (= 2 + 3 − 4)
 *   A membership marked CLOSED without a close date cannot be placed in time: it is left out of
 *   rows 2 – 5 and reported in the notes.
 *
 * Borrowers (loans of the branch, by the member on the loan application)
 *   A loan's principal balance on a date is worked out from its loan ledger
 *   (loan_transaction_details): passed disbursements (debit) − passed principal repayments
 *   (credit_principal_amount) up to that date — the same rule as the loan ledger (Proforma 9).
 *   Only rows whose voucher has been verified count; pending, rejected and voucher-less rows
 *   are left out.
 *   Row 7  borrowing members at the beginning of the year: a loan with a balance at the start of
 *          the From Date (transactions before it)
 *   Row 8  borrowing members at the end: a loan with a balance at the end of the To Date
 *   Row 6  indebted members: the same as row 8 (a loan outstanding at the end of the To Date)
 *   Row 9  defaulters: members of row 8 with at least one loan that has an instalment (principal
 *          or interest) unpaid past its due date on the To Date, by the Loan Collection dues
 *          calculation (lib/loan-dues-context). Worked out by the caller and passed in.
 *   A member with several loans is counted once per row.
 *
 * Columns, from the member's own record (customers, through the membership), as MIS Annexure V:
 *   SC/ST caste category SC or ST · Minorities religion a notified minority · Women gender female.
 *   Not recorded anywhere in the application, so shown as 0 (as in the MIS format) and explained in
 *   a note under the table: SF/MF, Share croppers / Oral lessees / Tenant farmers, SHGs, and the
 *   whole of row 1 (No. of agricultural families). As no member is recorded as SF/MF, every member
 *   is counted under Others, so Total (Col. 5) = SF/MF (Col. 3) + Others (Col. 4) still holds.
 */
import { isMinority, isScSt, isWoman } from "./mis-annexure-5"
import { VERIFIED_VOUCHER_STATUSES } from "@/lib/voucher-verification"

export type A1CellKey = "sfmf" | "others" | "total" | "scst" | "minorities" | "women" | "sharecroppers" | "shg"

/** The eight figure columns (3 … 10), in order. */
export const A1_CELLS: { key: A1CellKey; label: string }[] = [
  { key: "sfmf", label: "SF / MF" },
  { key: "others", label: "Others" },
  { key: "total", label: "Total (Col.3 + Col.4)" },
  { key: "scst", label: "SC / ST" },
  { key: "minorities", label: "Minorities" },
  { key: "women", label: "Women" },
  { key: "sharecroppers", label: "Share croppers / Oral Lessees / Tenant Farmers" },
  { key: "shg", label: "SHGs" },
]

export type A1RowKey = "families" | "start" | "admitted" | "ceased" | "end" | "indebted" | "borrowStart" | "borrowEnd" | "defaulters"

export const A1_ROWS: { key: A1RowKey; no: number; label: string; bold?: boolean }[] = [
  { key: "families", no: 1, label: "No. of agricultural families" },
  { key: "start", no: 2, label: "No. of members at the beginning of the year" },
  { key: "admitted", no: 3, label: "No. of members admitted during the year upto the end of the month under report" },
  { key: "ceased", no: 4, label: "No. of members ceased during the year upto the end of the month under report" },
  { key: "end", no: 5, label: "Total No. of members at the end of the month under report", bold: true },
  { key: "indebted", no: 6, label: "Total No. of indebted members" },
  { key: "borrowStart", no: 7, label: "Total No. of borrowing members at the beginning of the year" },
  { key: "borrowEnd", no: 8, label: "Total number of borrowing members at the end of month under report" },
  { key: "defaulters", no: 9, label: "Total No. of defaulters" },
]

// ── Input ────────────────────────────────────────────────────────────────────

export type A1Member = {
  membershipNo: string
  joinDate: string | null
  closeDate: string | null
  status: string | null
  gender: string | null
  casteCategory: string | null
  religion: string | null
}

/** One loan ledger row (amounts in paise). */
export type A1LedgerRow = {
  loanNo: string
  membershipNo: string | null
  date: string
  /** Disbursement (debit_amount) */
  debit: number
  /** Principal repaid (credit_principal_amount) */
  principal: number
  /** gl_batches status of its voucher; null when no voucher was found */
  voucherStatus: string | null
}

// ── Output ───────────────────────────────────────────────────────────────────

/** null = no figure (kept for display; the builder now fills every cell) */
export type A1Cells = Record<A1CellKey, number | null>
export type A1Line = { key: A1RowKey; no: number; label: string; bold: boolean; cells: A1Cells }

export type A1Report = {
  lines: A1Line[]
  /** Row 5 = row 2 + row 3 − row 4 */
  reconciled: boolean
  /** Category data missing among the members at the end (row 5) */
  gaps: { caste: number; gender: number; religion: number }
  /** Memberships marked CLOSED with no close date */
  closedWithoutDate: number
  /** Memberships with no join date (left out of the member rows) */
  noJoinDate: number
  /** Borrowing members (row 8) whose membership is not on record in the branch */
  borrowersNotMembers: number
  /** Ledger rows left out: voucher pending, rejected or not found */
  ledgerExcluded: number
  /** … of which no GL voucher was found (e.g. migrated history) */
  ledgerNoVoucher: number
  notes: string[]
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const VERIFIED = new Set<string>(VERIFIED_VOUCHER_STATUSES)
const isClosed = (status: string | null) => String(status ?? "").trim().toUpperCase() === "CLOSED"

/** Principal balance (paise) of every loan, from its passed ledger rows dated on or before `upTo` (or before `before`). */
export function loanBalances(rows: A1LedgerRow[], cut: { upTo: string } | { before: string }): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows) {
    if (!r.voucherStatus || !VERIFIED.has(String(r.voucherStatus).toUpperCase())) continue
    if ("upTo" in cut ? r.date > cut.upTo : r.date >= cut.before) continue
    out.set(r.loanNo, (out.get(r.loanNo) ?? 0) + r.debit - r.principal)
  }
  return out
}

/** Members (membership nos) with at least one loan whose balance is above zero. */
export function borrowersOf(balances: Map<string, number>, memberOfLoan: Map<string, string>): Set<string> {
  const out = new Set<string>()
  for (const [loanNo, bal] of balances) {
    const m = memberOfLoan.get(loanNo)
    if (bal > 0 && m) out.add(m)
  }
  return out
}

const normNo = (v: unknown) => String(v ?? "").trim()

// ── Build ────────────────────────────────────────────────────────────────────

/**
 * @param defaulterLoans loans found overdue on the To Date by the Loan Collection dues calculation
 */
export function buildAnnexure1(input: {
  from: string
  to: string
  members: A1Member[]
  ledger: A1LedgerRow[]
  defaulterLoans: Set<string>
}): A1Report {
  const { from, to } = input
  const byNo = new Map<string, A1Member>()
  for (const m of input.members) byNo.set(normNo(m.membershipNo), m)

  // CLOSED without a close date cannot be placed in time: left out of the member rows
  let closedWithoutDate = 0
  let noJoinDate = 0
  const start: A1Member[] = []
  const admitted: A1Member[] = []
  const ceased: A1Member[] = []
  const end: A1Member[] = []
  for (const m of input.members) {
    if (!m.closeDate && isClosed(m.status)) { closedWithoutDate++; continue }
    if (!m.joinDate) { noJoinDate++; continue }
    const j = m.joinDate
    const c = m.closeDate
    if (j < from && (c === null || c >= from)) start.push(m)
    if (j >= from && j <= to) admitted.push(m)
    if (c !== null && c >= from && c <= to) ceased.push(m)
    if (j <= to && (c === null || c > to)) end.push(m)
  }

  // Borrowers
  const memberOfLoan = new Map<string, string>()
  let ledgerExcluded = 0
  let ledgerNoVoucher = 0
  for (const r of input.ledger) {
    if (r.membershipNo) memberOfLoan.set(r.loanNo, normNo(r.membershipNo))
    if (!r.voucherStatus) ledgerNoVoucher++
    if (!r.voucherStatus || !VERIFIED.has(String(r.voucherStatus).toUpperCase())) ledgerExcluded++
  }
  const endBalances = loanBalances(input.ledger, { upTo: to })
  const borrowStart = borrowersOf(loanBalances(input.ledger, { before: from }), memberOfLoan)
  const borrowEnd = borrowersOf(endBalances, memberOfLoan)
  const defaulters = new Set<string>()
  for (const loanNo of input.defaulterLoans) {
    const m = memberOfLoan.get(loanNo)
    if (m && (endBalances.get(loanNo) ?? 0) > 0) defaulters.add(m)
  }

  // A borrower is described by their membership record; one not on record counts in Total only
  const asMembers = (nos: Set<string>): (A1Member | null)[] => [...nos].map((n) => byNo.get(n) ?? null)
  const borrowersNotMembers = [...borrowEnd].filter((n) => !byNo.has(n)).length

  const cells = (list: (A1Member | null)[]): A1Cells => ({
    sfmf: 0,
    others: list.length,
    total: list.length,
    scst: list.filter((m) => m && isScSt(m.casteCategory) === true).length,
    minorities: list.filter((m) => m && isMinority(m.religion) === true).length,
    women: list.filter((m) => m && isWoman(m.gender) === true).length,
    sharecroppers: 0,
    shg: 0,
  })
  // Row 1: agricultural families are not recorded
  const NOT_RECORDED: A1Cells = { sfmf: 0, others: 0, total: 0, scst: 0, minorities: 0, women: 0, sharecroppers: 0, shg: 0 }

  const byKey: Record<A1RowKey, A1Cells> = {
    families: NOT_RECORDED,
    start: cells(start),
    admitted: cells(admitted),
    ceased: cells(ceased),
    end: cells(end),
    indebted: cells(asMembers(borrowEnd)),
    borrowStart: cells(asMembers(borrowStart)),
    borrowEnd: cells(asMembers(borrowEnd)),
    defaulters: cells(asMembers(defaulters)),
  }
  const lines: A1Line[] = A1_ROWS.map((r) => ({ key: r.key, no: r.no, label: r.label, bold: !!r.bold, cells: byKey[r.key] }))

  const gaps = {
    caste: end.filter((m) => isScSt(m.casteCategory) === null).length,
    gender: end.filter((m) => isWoman(m.gender) === null).length,
    religion: end.filter((m) => isMinority(m.religion) === null).length,
  }
  const reconciled = start.length + admitted.length - ceased.length === end.length

  const notes: string[] = []
  if (gaps.caste || gaps.gender || gaps.religion) {
    notes.push(
      `Of the ${end.length} members at the end, caste category is not recorded for ${gaps.caste}, gender for ${gaps.gender} and religion for ${gaps.religion}; they are counted in Total only.`
    )
  }
  if (closedWithoutDate) notes.push(`${closedWithoutDate} closed membership(s) have no close date and are left out of rows 2 – 5.`)
  if (noJoinDate) notes.push(`${noJoinDate} membership(s) have no join date and are left out of rows 2 – 5.`)
  if (borrowersNotMembers) notes.push(`${borrowersNotMembers} borrowing member(s) have no membership record in this branch; they are counted in Total only.`)
  if (ledgerNoVoucher) {
    notes.push(`${ledgerNoVoucher} loan ledger row(s) have no GL voucher (e.g. loans brought in from the earlier system) and are left out of the loan balances (rows 6 – 9).`)
  }
  if (ledgerExcluded - ledgerNoVoucher) {
    notes.push(`${ledgerExcluded - ledgerNoVoucher} loan ledger row(s) whose voucher is pending or rejected are left out of the loan balances.`)
  }
  if (!reconciled) notes.push("Members at the end do not equal beginning + admitted − ceased; check join and close dates.")

  return { lines, reconciled, gaps, closedWithoutDate, noJoinDate, borrowersNotMembers, ledgerExcluded, ledgerNoVoucher, notes }
}

// ── Period text ──────────────────────────────────────────────────────────────

const dmy = (iso: string) => {
  const [y, m, d] = iso.split("-")
  return `${d}-${m}-${y}`
}

const isMonthEnd = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate() === d
}

/** "Coverage Of Membership For The Month Ended dd-mm-yyyy (MIS Annexure I)", or for a period. */
export function annexure1Title(from: string, to: string): string {
  return isMonthEnd(to)
    ? `Coverage Of Membership For The Month Ended ${dmy(to)} (MIS Annexure I)`
    : `Coverage Of Membership For The Period ${dmy(from)} to ${dmy(to)} (MIS Annexure I)`
}
