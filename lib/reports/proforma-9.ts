/**
 * Medium Term / Long Term Disbursement cum Loan Ledger (Proforma 9): the ledger of one MT / LT
 * loan for a period, kept free of the database so it can be tested on its own.
 *
 * Which loans: loans whose scheme is classified Medium Term or Long Term in the loan scheme
 * configuration (loan_schemes.loan_type) — the same rule as MIS Annexure V; no tenure threshold.
 *
 * Transactions (loan_transaction_details, the loan ledger)
 *   DISBURSEMENT  Debit = debit_amount (Loan Disbursement: DR loan GL)
 *   REPAYMENT     Credit = credit_principal_amount (CR loan GL); Interest Recd =
 *                 credit_interest_amount (CR interest income GL); penal interest
 *                 (credit_penal_interest_amount, CR penal interest GL) is not loan interest and
 *                 is named in the particulars and totalled separately.
 *   Only transactions whose voucher has been passed count: both workflows open a GL voucher
 *   (gl_batches, same branch, business date and voucher number) and Verify Vouchers approves
 *   (COMPLETED) or rejects (REJECTED) it. A rejected voucher does not undo the ledger row, so
 *   pending, rejected and voucher-less rows are left out here and reported — and the balance is
 *   worked out again from the passed transactions, never taken from balance_after_transaction or
 *   the loan's current outstanding.
 *
 * Opening balance: passed debits − passed principal credits before the From Date.
 * Each row's balance follows from it; No. of days is the days the balance stood (to the next
 * row's date; the last row to the end of the To Date), and Products = Balance × No. of days.
 *
 * Interest Due: the interest of each instalment whose due date falls in the period, from the
 * existing loan interest calculation (lib/loan-collection-dues, as used by Loan Collection and
 * the Demand Notice): the interest charged on it as on the To Date; for an instalment already
 * settled, the interest charged when it was collected (its scheduled interest when the schedule
 * does not record that). It is shown on the collection of that date, or on a row of its own.
 *
 * Amounts are worked in paise and returned in rupees.
 */
import type { InstallmentDues } from "@/lib/loan-collection-dues"

export type P9Term = "MT" | "LT"
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/[\s_-]+/g, " ")
export function termOfLoanType(loanType: string | null | undefined): P9Term | null {
  const t = norm(loanType)
  return t === "medium term" ? "MT" : t === "long term" ? "LT" : null
}

export type P9Txn = {
  id: string
  date: string
  /** creation time, orders rows of the same date */
  seq: string
  type: string
  debit: number
  principal: number
  interest: number
  penal: number
  voucherNo: string | null
  /** gl_batches status of the voucher; null when no voucher was found */
  voucherStatus: string | null
  initials: string
}

export type P9InterestDue = { installmentNo: number; dueDate: string; amount: number }

export type P9Particulars = {
  loanNo: string
  membershipNo: string
  borrowerName: string
  address: string
  village: string
  maxBorrowingPower: number | null
  sanctionedAmount: number | null
  purpose: string
  costOfInvestment: number | null
  /** Passed disbursements up to the To Date */
  loanAmount: number | null
  benefitingArea: string
  disbursementVoucherNo: string
  resolution: string
  dccbLoanNo: string
  landVillage: string
  totalHolding: string
  wet: string
  dry: string
  propertyValue: number | null
  assignee: string
  mortgageDeed: string
  extentMortgaged: string
  remarks: string
}

export type P9LoanInput = {
  loanNo: string
  schemeName: string
  term: P9Term
  particulars: P9Particulars
  txns: P9Txn[]
  /** null when the interest due could not be worked out (see interestNote) */
  interestDues: P9InterestDue[] | null
  interestNote?: string
  /** Passed GL postings of the period, for the reconciliation (null to skip) */
  gl?: { debit: number; credit: number; interest: number } | null
}

export type P9RowKind = "OPENING" | "DISBURSEMENT" | "REPAYMENT" | "INTEREST_DUE"
export type P9Row = {
  kind: P9RowKind
  date: string
  particulars: string
  debit: number | null
  credit: number | null
  balance: number
  days: number | null
  products: number | null
  initials: string
  interestDue: number | null
  interestRecd: number | null
  interestInitials: string
}

export type P9Totals = { debit: number; credit: number; products: number; interestDue: number; interestRecd: number; penal: number }

export type P9Excluded = { date: string; type: string; voucherNo: string | null; reason: "PENDING" | "REJECTED" | "NO_VOUCHER"; amount: number }

export type P9Ledger = {
  loanNo: string
  schemeName: string
  term: P9Term
  particulars: P9Particulars
  rows: P9Row[]
  opening: number
  closing: number
  totals: P9Totals
  excluded: P9Excluded[]
  reconciled: boolean
  notes: string[]
}

const P = (n: number) => Math.round((Number(n) || 0) * 100)
const R = (p: number) => p / 100
const rs = (p: number) => R(p).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const utc = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number)
  return Date.UTC(y, m - 1, d)
}
export const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 86_400_000)

const dmy = (iso: string) => {
  const [y, m, d] = iso.split("-")
  return `${d}-${m}-${y}`
}

/**
 * Interest due in the period from the existing dues calculation (as on the To Date):
 * instalments whose due date falls in [from, to].
 */
export function interestDuesInPeriod(installments: InstallmentDues[], from: string, to: string): P9InterestDue[] {
  return installments
    // fallen due (or settled) as on the calculation date — never interest still accruing
    .filter((x) => x.due_date >= from && x.due_date <= to && (x.stage === "DUE" || x.stage === "PAID"))
    .map((x) => {
      const charged =
        x.stage === "PAID" ? (x.stored_interest_charged > 0 ? x.stored_interest_charged : x.interest_scheduled) : x.interest_charged
      return { installmentNo: x.installment_no, dueDate: x.due_date, amount: charged }
    })
    .filter((d) => d.amount > 0)
}

const passed = (t: P9Txn) => String(t.voucherStatus ?? "").trim().toUpperCase() === "COMPLETED"

export function buildLedger(input: P9LoanInput, from: string, to: string): P9Ledger {
  // Each transaction once
  const seen = new Set<string>()
  const txns = input.txns.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
  const known = txns.filter((t) => t.type === "DISBURSEMENT" || t.type === "REPAYMENT")
  const ok = known.filter(passed)
  const order = (a: P9Txn, b: P9Txn) => a.date.localeCompare(b.date) || a.seq.localeCompare(b.seq) || a.id.localeCompare(b.id)

  const excluded: P9Excluded[] = known
    .filter((t) => !passed(t) && t.date <= to)
    .sort(order)
    .map((t) => {
      const st = String(t.voucherStatus ?? "").trim().toUpperCase()
      return {
        date: t.date,
        type: t.type,
        voucherNo: t.voucherNo,
        reason: !st ? "NO_VOUCHER" : st === "REJECTED" ? "REJECTED" : "PENDING",
        amount: t.type === "DISBURSEMENT" ? t.debit : R(P(t.principal) + P(t.interest) + P(t.penal)),
      }
    })

  const effect = (t: P9Txn) => (t.type === "DISBURSEMENT" ? P(t.debit) : -P(t.principal))
  const before = ok.filter((t) => t.date < from)
  const opening = before.reduce((s, t) => s + effect(t), 0)
  const inPeriod = ok.filter((t) => t.date >= from && t.date <= to).sort(order)

  type Draft = Omit<P9Row, "balance" | "days" | "products"> & { delta: number }
  const drafts: Draft[] = []
  if (before.length || opening !== 0) {
    drafts.push({ kind: "OPENING", date: from, particulars: "Opening Balance", debit: null, credit: null, initials: "", interestDue: null, interestRecd: null, interestInitials: "", delta: 0 })
  }
  for (const t of inPeriod) {
    if (t.type === "DISBURSEMENT") {
      drafts.push({ kind: "DISBURSEMENT", date: t.date, particulars: "Loan Disbursed", debit: t.debit, credit: null, initials: t.initials, interestDue: null, interestRecd: null, interestInitials: t.initials, delta: P(t.debit) })
    } else {
      const penal = P(t.penal)
      drafts.push({
        kind: "REPAYMENT",
        date: t.date,
        particulars: `Instalment Recovered${penal > 0 ? ` (Penal Interest ${rs(penal)})` : ""}`,
        debit: null,
        credit: P(t.principal) ? t.principal : null,
        initials: t.initials,
        interestDue: null,
        interestRecd: P(t.interest) ? t.interest : null,
        interestInitials: t.initials,
        delta: -P(t.principal),
      })
    }
  }

  // Interest due: on the collection of the same date, otherwise a row of its own
  const dues = (input.interestDues ?? []).filter((d) => d.dueDate >= from && d.dueDate <= to)
  for (const d of [...dues].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.installmentNo - b.installmentNo)) {
    const host = drafts.find((r) => r.kind === "REPAYMENT" && r.date === d.dueDate)
    if (host) {
      host.interestDue = R(P(host.interestDue ?? 0) + P(d.amount))
      continue
    }
    const row: Draft = {
      kind: "INTEREST_DUE",
      date: d.dueDate,
      particulars: `Interest Due – Instalment ${d.installmentNo}`,
      debit: null,
      credit: null,
      initials: "",
      interestDue: d.amount,
      interestRecd: null,
      interestInitials: "",
      delta: 0,
    }
    // after the rows of earlier dates and the same date (interest falls due at the day's end)
    const at = drafts.findIndex((r) => r.kind !== "OPENING" && r.date > d.dueDate)
    if (at < 0) drafts.push(row)
    else drafts.splice(at, 0, row)
  }

  // Balances, days and products
  const end = to
  let bal = opening
  const rows: P9Row[] = drafts.map((r, i) => {
    bal += r.delta
    const next = drafts[i + 1]?.date
    const days = next ? daysBetween(r.date, next) : daysBetween(r.date, end) + 1
    const { delta: _d, ...rest } = r
    return { ...rest, balance: R(bal), days: days > 0 ? days : null, products: days > 0 ? R(bal * days) : null }
  })

  const sumP = (f: (r: P9Row) => number | null) => rows.reduce((s, r) => s + P(f(r) ?? 0), 0)
  const totalsP = {
    debit: sumP((r) => r.debit),
    credit: sumP((r) => r.credit),
    // products in rupee-days: exact sum of the row products
    products: rows.reduce((s, r) => s + (r.products === null ? 0 : P(r.products)), 0),
    interestDue: sumP((r) => r.interestDue),
    interestRecd: sumP((r) => r.interestRecd),
    penal: inPeriod.filter((t) => t.type === "REPAYMENT").reduce((s, t) => s + P(t.penal), 0),
  }
  const closing = opening + totalsP.debit - totalsP.credit

  // Reconciliation: closing balance from the rows, and the passed GL postings of the period
  const notes: string[] = []
  let reconciled = closing === bal
  if (input.gl) {
    const g = { debit: P(input.gl.debit), credit: P(input.gl.credit), interest: P(input.gl.interest) }
    if (g.debit !== totalsP.debit || g.credit !== totalsP.credit || g.interest !== totalsP.interestRecd) {
      reconciled = false
      notes.push(
        `The loan GL postings of the period (debit ${rs(g.debit)}, credit ${rs(g.credit)}, interest ${rs(g.interest)}) do not agree with the ledger (debit ${rs(totalsP.debit)}, credit ${rs(totalsP.credit)}, interest ${rs(totalsP.interestRecd)}).`
      )
    }
  }
  if (closing !== bal) notes.push("The closing balance does not agree with the ledger rows. Please report this.")

  const ex = (reason: P9Excluded["reason"], what: string) => {
    const l = excluded.filter((e) => e.reason === reason)
    if (l.length) notes.push(`${l.length} transaction(s) of ${rs(l.reduce((s, e) => s + P(e.amount), 0))} ${what}, and are not in the ledger or its balances.`)
  }
  ex("PENDING", "are awaiting voucher verification")
  ex("REJECTED", "were rejected in Verify Vouchers")
  ex("NO_VOUCHER", "have no voucher in the books (e.g. migrated history) to confirm they were posted")
  if (input.interestDues === null) notes.push(input.interestNote || "Interest due could not be worked out for this loan.")
  if (totalsP.penal > 0) notes.push(`Penal interest received in the period: ${rs(totalsP.penal)} (not included in Interest Recd).`)
  if (!rows.length) notes.push(`No transaction and no balance in the period ${dmy(from)} to ${dmy(to)}.`)

  return {
    loanNo: input.loanNo,
    schemeName: input.schemeName,
    term: input.term,
    particulars: input.particulars,
    rows,
    opening: R(opening),
    closing: R(closing),
    totals: { debit: R(totalsP.debit), credit: R(totalsP.credit), products: R(totalsP.products), interestDue: R(totalsP.interestDue), interestRecd: R(totalsP.interestRecd), penal: R(totalsP.penal) },
    excluded,
    reconciled,
    notes,
  }
}

/** A loan is shown in an all-loans run when it has a balance, a transaction or interest due in the period. */
export const hasActivity = (l: P9Ledger) => l.rows.length > 0

export type P9Summary = { loans: number; debit: number; credit: number; products: number; interestDue: number; interestRecd: number; penal: number }
export function summarise(ledgers: P9Ledger[]): P9Summary {
  const s = (f: (t: P9Totals) => number) => R(ledgers.reduce((a, l) => a + P(f(l.totals)), 0))
  return {
    loans: ledgers.length,
    debit: s((t) => t.debit),
    credit: s((t) => t.credit),
    products: s((t) => t.products),
    interestDue: s((t) => t.interestDue),
    interestRecd: s((t) => t.interestRecd),
    penal: s((t) => t.penal),
  }
}

/** Scheme filter shared with the API. */
export function parseSchemeParam(v: string | null | undefined): { kind: "ALL" } | { kind: "TERM"; term: P9Term } | { kind: "SCHEME"; schemeId: number } | null {
  const s = String(v ?? "").trim().toUpperCase()
  if (!s || s === "ALL") return { kind: "ALL" }
  if (s === "MT" || s === "LT") return { kind: "TERM", term: s }
  if (/^\d{1,9}$/.test(s)) return { kind: "SCHEME", schemeId: Number(s) }
  return null
}
