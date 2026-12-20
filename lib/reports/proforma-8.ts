/**
 * Short Term Loan Ledger (Proforma 8): the ledger of one short term loan for a period, with the
 * particulars and securities the CAS format asks for. Kept free of the database so it can be
 * tested on its own; app/api/reports/loans/proforma-8 supplies the records.
 *
 * Which loans: loans whose scheme's loan type is Short Term or Gold Loan (jewel loans are short
 * term loans; the reference sheet's scheme is "FD Loan / Jewel Loan"), classified as the Register
 * for Acknowledgement of Debt does (lib/reports/proforma-26 loanTypeOf).
 *
 * Ledger (columns 1 … 10): the MT/LT ledger's rules, reused as they are (lib/reports/proforma-9
 * buildLedger): only transactions whose GL voucher has been passed in Verify Vouchers; pending,
 * rejected and voucher-less rows are left out and reported; the opening balance is worked out
 * from the passed transactions before the From Date (never from the current outstanding);
 * Products = Balance × No. of days; Interest Due from the existing loan interest calculation
 * (lib/loan-collection-dues), Interest Recd from the collections. Only the particulars text
 * follows this sheet: "<Scheme> Disbursed", "Part Repayment" / "Final Repayment".
 *
 * Gold (For Gold Loans): the Gold Stock Register's rules (lib/reports/proforma-24): each gold
 * security record of the loan is one bag (never assumed to be one per loan), marked by the CAS
 * convention "<loan no.> k/N"; the gold went into the safe with the loan's first passed
 * disbursement and came out with the passed collection that closed it. The application has no
 * partial release of gold, so a loan's bags are always released together. Items, weights and
 * value are those recorded with the security (security_gold_details for each bag,
 * security_gold_items for its ornaments); weights are added in milligrams.
 *
 * Not recorded anywhere in the application, so printed empty as on the reference (to be filled
 * in by hand): produce pledged / released / on hand, crop and its disbursement split (cash,
 * seed, fertiliser, micro nutrients, insurance, other), DPN number / date / amount, and the
 * joint custodians (Secretary, President). Their totals print as zero, which is what the
 * records hold; nothing is inferred from other figures.
 */
import { buildLedger as buildP9Ledger, summarise, type P9InterestDue, type P9Ledger, type P9Particulars, type P9Txn } from "./proforma-9"
import { bagMarks, lodgementOf, withdrawalOf, type P24Event } from "./proforma-24"
import { loanTypeOf } from "./proforma-26"

// ── Scope ────────────────────────────────────────────────────────────────────

export type P8Scope = "ST" | "GOLD"

/** "ST" (Short Term) or "GOLD" (Gold / Jewel Loan) for a scheme's loan type, else null. */
export function scopeOfLoanType(loanType: string | null | undefined): P8Scope | null {
  const k = loanTypeOf(loanType).key
  return k === "ST" || k === "GOLD" ? k : null
}

/** Scheme filter: ALL, ST, GOLD or a scheme id. */
export function parseSchemeParam(v: string | null | undefined): { kind: "ALL" } | { kind: "SCOPE"; scope: P8Scope } | { kind: "SCHEME"; schemeId: number } | null {
  const s = String(v ?? "").trim().toUpperCase()
  if (!s || s === "ALL") return { kind: "ALL" }
  if (s === "ST" || s === "GOLD") return { kind: "SCOPE", scope: s }
  if (/^\d{1,9}$/.test(s)) return { kind: "SCHEME", schemeId: Number(s) }
  return null
}

// ── Inputs ───────────────────────────────────────────────────────────────────

export type P8Particulars = {
  loanNo: string
  membershipNo: string
  name: string
  sanctionedAmount: number | null
  /** Share capital held on the To Date (approved share transactions up to it) */
  shareCapital: number | null
  /** The member's recorded caste category (SC, ST, BC, MBC, OC …) */
  borrowerCategory: string
  /** Maximum Sanction Amount recorded with the loan's gold / property securities */
  maxBorrowingPower: number | null
  sanctionDate: string | null
  interestRate: number | null
  /** Not recorded by the application ("-") */
  crop: string
  /** Last instalment's due date in the repayment schedule */
  dueDate: string | null
  photoId: string | null
  photoDataUrl?: string
}

export type P8Deposit = {
  /** FD, RD, NSC, KVP … as recorded */
  type: string
  accountNo: string
  amount: number | null
  maturityDate: string | null
  interestRate: number | null
  lienAmount: number | null
}

export type P8GoldItemInput = { name: string; karat: number | null; pieces: number; gross: number | null; net: number | null }

/** One gold security record of the loan: one bag (packet). */
export type P8GoldBagInput = {
  packetNo: string
  form: string
  karat: number | null
  numberOfItems: number | null
  gross: number | null
  net: number | null
  value: number | null
  appraiser: string
  appraisalDate: string | null
  items: P8GoldItemInput[]
}

export type P8LoanInput = {
  loanNo: string
  schemeName: string
  scope: P8Scope
  particulars: P8Particulars
  deposits: P8Deposit[]
  bags: P8GoldBagInput[]
  /** application_status, and the loan's latest collection (any date) — for the gold's release */
  status: string
  lastRepayment: P24Event | null
  txns: P9Txn[]
  interestDues: P9InterestDue[] | null
  interestNote?: string
  gl?: { debit: number; credit: number; interest: number } | null
}

// ── Output ───────────────────────────────────────────────────────────────────

export type P8GoldLine = { sno: number; particulars: string; nos: number }

export type P8Gold = {
  bags: number
  /** CAS bag marks: "<loan no.> 1/N" … */
  marks: string[]
  /** Packet numbers as recorded (may be blank) */
  packets: string[]
  /** Into the safe: first passed disbursement (when on or before the To Date) */
  lodged: string | null
  /** Out of the safe: the passed collection that closed the loan (when on or before the To Date) */
  released: string | null
  lines: P8GoldLine[]
  totalItems: number
  /** grams */
  gross: number
  net: number | null
  value: number | null
  loanAmount: number | null
  rate: number | null
  /** Appraisers who verified the jewels, with the date of appraisal */
  verifiedBy: { date: string | null; name: string }[]
}

export type P8LedgerCore = Omit<P9Ledger, "term" | "particulars">

export type P8Loan = {
  loanNo: string
  schemeName: string
  scope: P8Scope
  particulars: P8Particulars
  deposits: P8Deposit[]
  gold: P8Gold | null
  ledger: P8LedgerCore
  notes: string[]
}

export type P8Summary = {
  loans: number
  debit: number
  credit: number
  products: number
  interestDue: number
  interestRecd: number
  penal: number
  opening: number
  closing: number
  goldBags: number
  goldItems: number
  /** grams */
  goldGross: number
  goldNet: number
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const P = (n: unknown) => Math.round((Number(n) || 0) * 100)
const R = (p: number) => p / 100
/** grams ↔ milligrams, so weights add up exactly */
const MG = (g: unknown) => Math.round((Number(g) || 0) * 1000)
const G = (mg: number) => mg / 1000
const titleCase = (s: string) => s.toLowerCase().replace(/[_\s]+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase())

/** Deposit type as printed: "FD" → "Fixed Deposit". */
export function depositTypeLabel(t: string): string {
  const k = String(t ?? "").trim().toUpperCase()
  const known: Record<string, string> = { FD: "Fixed Deposit", RD: "Recurring Deposit", NSC: "NSC", KVP: "KVP", POST_OFFICE_SAVINGS: "Post Office Savings" }
  return known[k] ?? (k ? titleCase(k) : "")
}

/** "Gold Bangles" + 22 → "Gold Bangles 22 Ct" (as on the reference). */
const ornament = (name: string, karat: number | null) => [String(name ?? "").trim(), karat ? `${karat} Ct` : ""].filter(Boolean).join(" ")

// ── Ledger ───────────────────────────────────────────────────────────────────

/** "FD Loan" → "FD Loan Disbursed"; a scheme not named "… Loan" → "Loan Disbursed". */
export function disbursedText(schemeName: string): string {
  const s = String(schemeName ?? "").trim()
  return /\bloan$/i.test(s) ? `${s} Disbursed` : "Loan Disbursed"
}

export function buildLedger(input: P8LoanInput, from: string, to: string): P8LedgerCore {
  // The MT/LT ledger's rules; its loan particulars and term do not apply to this sheet
  const { term: _term, particulars: _p, ...core } = buildP9Ledger(
    {
      loanNo: input.loanNo,
      schemeName: input.schemeName,
      term: "MT",
      particulars: {} as P9Particulars,
      txns: input.txns,
      interestDues: input.interestDues,
      interestNote: input.interestNote,
      gl: input.gl,
    },
    from,
    to,
  )
  const disbursed = disbursedText(input.schemeName)
  core.rows = core.rows.map((r) => {
    if (r.kind === "DISBURSEMENT") return { ...r, particulars: disbursed }
    if (r.kind === "REPAYMENT") {
      // Keep the penal interest note of the MT/LT ledger ("… (Penal Interest 120.00)")
      const penal = r.particulars.replace(/^Instalment Recovered/, "")
      return { ...r, particulars: `${P(r.balance) === 0 ? "Final Repayment" : "Part Repayment"}${penal}` }
    }
    return r
  })
  return core
}

// ── Gold ─────────────────────────────────────────────────────────────────────

export function buildGold(input: P8LoanInput, to: string): { gold: P8Gold | null; notes: string[] } {
  const notes: string[] = []
  const bags = input.bags
  if (!bags.length) return { gold: null, notes }
  const n = bags.length

  const lines: P8GoldLine[] = []
  bags.forEach((b, i) => {
    const suffix = n > 1 ? ` (Bag ${i + 1}/${n})` : ""
    if (b.items.length) {
      for (const it of b.items) lines.push({ sno: lines.length + 1, particulars: ornament(it.name, it.karat ?? b.karat) + suffix, nos: Math.max(0, Math.round(it.pieces || 0)) })
      const pieces = b.items.reduce((s, it) => s + Math.max(0, Math.round(it.pieces || 0)), 0)
      if (b.numberOfItems != null && b.numberOfItems !== pieces) {
        notes.push(`Bag ${i + 1}/${n}${b.packetNo ? ` (packet ${b.packetNo})` : ""}: ${b.numberOfItems} item(s) are recorded for the bag but its ornaments add up to ${pieces}; the ornaments are listed.`)
      }
    } else if (b.numberOfItems != null && b.numberOfItems > 0) {
      // No ornament list: the bag's own record (form, purity, number of items)
      lines.push({ sno: lines.length + 1, particulars: ornament(titleCase(b.form || "Ornaments"), b.karat) + suffix, nos: b.numberOfItems })
    } else {
      notes.push(`Bag ${i + 1}/${n}${b.packetNo ? ` (packet ${b.packetNo})` : ""} has no ornaments or number of items recorded.`)
    }
  })

  const grossMg = bags.reduce((s, b) => s + MG(b.gross), 0)
  const nets = bags.map((b) => b.net)
  const valueP = bags.map((b) => b.value)
  const lodge = lodgementOf({ loanNo: input.loanNo, schemeName: input.schemeName, bags: n, packets: [], items: null, netWeight: null, disbursements: disbursementsOf(input.txns), status: input.status, lastRepayment: input.lastRepayment })
  const release = withdrawalOf({ loanNo: input.loanNo, schemeName: input.schemeName, bags: n, packets: [], items: null, netWeight: null, disbursements: disbursementsOf(input.txns), status: input.status, lastRepayment: input.lastRepayment })

  const seen = new Set<string>()
  const verifiedBy = bags
    .filter((b) => b.appraiser.trim())
    .map((b) => ({ date: b.appraisalDate, name: b.appraiser.trim() }))
    .filter((v) => (seen.has(`${v.date}|${v.name}`) ? false : (seen.add(`${v.date}|${v.name}`), true)))

  if (!lodge) notes.push("The gold is not shown as lodged: the loan's disbursement voucher has not been passed.")

  return {
    gold: {
      bags: n,
      marks: bagMarks(input.loanNo, n),
      packets: bags.map((b) => b.packetNo.trim()),
      lodged: lodge && lodge.date <= to ? lodge.date : null,
      released: release && release.date <= to ? release.date : null,
      lines,
      totalItems: lines.reduce((s, l) => s + l.nos, 0),
      gross: G(grossMg),
      net: nets.every((x) => x === null) ? null : G(nets.reduce<number>((s, x) => s + MG(x), 0)),
      value: valueP.every((x) => x === null) ? null : R(valueP.reduce<number>((s, x) => s + P(x), 0)),
      loanAmount: input.particulars.sanctionedAmount,
      rate: input.particulars.interestRate,
      verifiedBy,
    },
    notes,
  }
}

/** The loan's disbursements as Gold Stock Register events. */
const disbursementsOf = (txns: P9Txn[]): P24Event[] =>
  txns.filter((t) => t.type === "DISBURSEMENT").map((t) => ({ date: t.date, seq: t.seq, voucherNo: t.voucherNo, voucherStatus: t.voucherStatus }))

// ── Loan and run ─────────────────────────────────────────────────────────────

export function buildLoan(input: P8LoanInput, from: string, to: string): P8Loan {
  const ledger = buildLedger(input, from, to)
  const { gold, notes: goldNotes } = buildGold(input, to)
  const notes = [...ledger.notes, ...goldNotes]
  if (input.scope === "GOLD" && !gold) notes.push("No gold security (packet) is recorded for this jewel loan, so its gold details are not known.")
  if (input.deposits.length > 1) notes.push(`${input.deposits.length} deposits are pledged for this loan; all are listed.`)
  return { loanNo: input.loanNo, schemeName: input.schemeName, scope: input.scope, particulars: input.particulars, deposits: input.deposits, gold, ledger, notes }
}

/** A loan is shown in an all-loans run when it has a balance, a transaction or interest due in the period. */
export const hasActivity = (l: P8Loan) => l.ledger.rows.length > 0

export function summariseLoans(loans: P8Loan[]): P8Summary {
  const fin = summarise(loans.map((l) => ({ ...l.ledger, term: "MT", particulars: {} as P9Particulars })))
  const gold = loans.map((l) => l.gold).filter((g): g is P8Gold => g !== null)
  return {
    ...fin,
    opening: R(loans.reduce((s, l) => s + P(l.ledger.opening), 0)),
    closing: R(loans.reduce((s, l) => s + P(l.ledger.closing), 0)),
    goldBags: gold.reduce((s, g) => s + g.bags, 0),
    goldItems: gold.reduce((s, g) => s + g.totalItems, 0),
    goldGross: G(gold.reduce((s, g) => s + MG(g.gross), 0)),
    goldNet: G(gold.reduce((s, g) => s + MG(g.net ?? 0), 0)),
  }
}

/** Items the application does not record; printed empty on the sheet and named on screen. */
export const P8_NOT_RECORDED =
  "Produce pledged / released / on hand, the crop and its disbursement split (cash, seed, fertiliser, micro nutrients, insurance, other), " +
  "the DPN number, date and amount, and the joint custodians (Secretary, President) are not recorded in the application, so they print empty " +
  "(totals 0), ready to be filled in by hand."
