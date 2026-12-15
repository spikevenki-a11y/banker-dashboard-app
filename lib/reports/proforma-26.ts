/**
 * Register for Acknowledgement of Debt (Proforma 26).
 *
 * What the register is: the list a member signs at the end of each financial year to acknowledge
 * the dues against their name ("Acknowledgement must be obtained from all the members for all loans
 * outstanding at the end of each financial year"). It lists every loan with a balance outstanding
 * on the As on date, with blank columns for the signatures of the borrower and the surety.
 *
 * Acknowledgement records: the system keeps none. There is no table, field or document type for an
 * acknowledgement of debt (loan documents are gold photos / weight certificates, customer documents
 * are signature / photo), so the register cannot say whether, when or by whom an acknowledgement
 * was signed. The printed register is where the signatures are collected; nothing here invents an
 * acknowledgement date, document number or confirmation.
 *
 * As on date: the end of the financial year (31 March) on or before the To Date — the reference
 * prints 31-03-2026 for 01-11-2026 … 30-11-2026.
 *
 * Outstanding (column 6): the principal balance of the loan on the As on date, worked out again from
 * the loan ledger (loan_transaction_details): disbursements (debit_amount) less the principal of the
 * collections (credit_principal_amount) dated on or before that date. This is the existing
 * accounting treatment — the loan balance (balance_after_transaction, loan_applications.
 * loan_outstanding) tracks principal only; interest and penal interest are income when collected and
 * are not carried as a balance anywhere — and it matches the reference (Tractor loan 7,28,570.00).
 *   Counted: transactions whose GL voucher has been passed (gl_batches COMPLETED), and transactions
 *   that have no GL voucher at all — only migrated history (the disbursement and collection
 *   workflows always open a voucher in the same database transaction), taken as the balance brought
 *   in, and reported in the notes.
 *   Not counted: transactions whose voucher is awaiting verification or was rejected.
 * Loans with nothing outstanding (repaid or not yet disbursed by the As on date) are left out; a
 * ledger that runs into credit is reported, not printed.
 *
 * Type of Loan: from the scheme configuration (loan_schemes.loan_type) — LT / MT / ST for Long /
 * Medium / Short Term, otherwise the loan type as configured — followed by the scheme name, as in
 * "LT - Tractor". The rows are grouped by loan type (LT, MT, ST, then the others), each group with
 * its subtotal when there is more than one, and end in the grand Total.
 */

export type P26Txn = {
  type: "DISBURSEMENT" | "REPAYMENT"
  date: string
  /** creation time, to keep same-day transactions in order */
  seq: string
  voucherNo: string | null
  voucherStatus: string | null
  /** disbursed amount */
  debit: number
  /** principal collected */
  principal: number
}

export type P26Loan = {
  loanNo: string
  membershipNo: string
  borrower: string
  schemeId: number
  schemeName: string
  loanType: string
  /** ledger transactions dated on or before the As on date */
  txns: P26Txn[]
  /** loan_applications.loan_outstanding — the current balance of the loan master */
  currentOutstanding: number | null
  /** the loan has a transaction (of any status) after the As on date */
  laterActivity: boolean
}

export type P26Row = {
  sno: number
  membershipNo: string
  borrower: string
  loanNo: string
  /** "LT - Tractor Loan" */
  typeOfLoan: string
  groupKey: string
  outstanding: number
  /** the balance includes migrated transactions that have no GL voucher */
  migrated: boolean
}

export type P26Group = { key: string; label: string; rows: P26Row[]; total: number }

export type P26Excluded = { loanNo: string; date: string; type: P26Txn["type"]; voucherNo: string | null; reason: "PENDING" | "REJECTED"; amount: number }

export type P26Register = {
  asOn: string
  groups: P26Group[]
  total: number
  count: number
  /** subtotals add up to the grand total */
  reconciled: boolean
  excluded: P26Excluded[]
  /** loans whose ledger balance on the As on date is a credit */
  credit: { loanNo: string; balance: number }[]
  /** loans with no transaction after the As on date whose ledger balance differs from the loan master */
  mismatch: { loanNo: string; ledger: number; master: number }[]
  /** loans whose balance rests on migrated transactions without a GL voucher */
  migratedLoans: number
  notes: string[]
}

// ── Loan types ───────────────────────────────────────────────────────────────

const TYPES = [
  { key: "LT", abbr: "LT", label: "Long Term Loan", test: /long/i },
  { key: "MT", abbr: "MT", label: "Medium Term Loan", test: /medium/i },
  { key: "ST", abbr: "ST", label: "Short Term Loan", test: /short/i },
  { key: "GOLD", abbr: "Gold Loan", label: "Gold Loan", test: /gold|jewel/i },
] as const

const titleCase = (s: string) => s.toLowerCase().replace(/[_\s]+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase())

/** The loan type of a scheme as the register shows it: its group key, heading and the prefix of "Type of Loan". */
export function loanTypeOf(loanType: string | null | undefined): { key: string; abbr: string; label: string } {
  const t = String(loanType ?? "").trim()
  const known = TYPES.find((x) => x.test.test(t))
  if (known) return { key: known.key, abbr: known.abbr, label: known.label }
  if (!t) return { key: "OTHER:", abbr: "", label: "Loan type not configured" }
  const label = /loan$/i.test(t.replace(/_/g, " ").trim()) ? titleCase(t) : `${titleCase(t)} Loan`
  return { key: `OTHER:${label.toUpperCase()}`, abbr: label, label }
}

/** Filter keys for a loan type (scheme=T-<key>): LT, MT, ST, GOLD, OTHER (every other type). */
export function typeFilterKey(loanType: string | null | undefined): "LT" | "MT" | "ST" | "GOLD" | "OTHER" {
  const k = loanTypeOf(loanType).key
  return k === "LT" || k === "MT" || k === "ST" || k === "GOLD" ? k : "OTHER"
}
export const TYPE_FILTERS = [
  { key: "LT", label: "Long Term Loan" },
  { key: "MT", label: "Medium Term Loan" },
  { key: "ST", label: "Short Term Loan" },
  { key: "GOLD", label: "Gold Loan" },
  { key: "OTHER", label: "Other Loans" },
] as const

const groupRank = (key: string) => {
  const i = TYPES.findIndex((t) => t.key === key)
  return i >= 0 ? i : TYPES.length + (key === "OTHER:" ? 1 : 0)
}

export const typeOfLoanText = (loanType: string | null | undefined, schemeName: string) => {
  const abbr = loanTypeOf(loanType).abbr
  return [abbr, String(schemeName ?? "").trim()].filter(Boolean).join(" - ")
}

// ── Dates ────────────────────────────────────────────────────────────────────

/** The financial year end (31 March) on or before a date (YYYY-MM-DD). */
export function asOnDateFor(to: string): string {
  const y = Number(to.slice(0, 4))
  const end = `${y}-03-31`
  return to >= end ? end : `${y - 1}-03-31`
}

// ── Register ─────────────────────────────────────────────────────────────────

const paise = (v: number | null | undefined) => Math.round((Number(v) || 0) * 100)
const rupees = (p: number) => p / 100
const status = (t: P26Txn) => String(t.voucherStatus ?? "").trim().toUpperCase()
/** Passed in Verify Vouchers, or migrated history with no voucher in the books. */
export const countsInBalance = (t: P26Txn) => status(t) === "COMPLETED" || status(t) === ""

/** Principal outstanding in paise from the counted transactions dated on or before the As on date. */
export function balanceAsOn(loan: P26Loan, asOn: string): number {
  let p = 0
  for (const t of loan.txns) {
    if (t.date > asOn || !countsInBalance(t)) continue
    if (t.type === "DISBURSEMENT") p += paise(t.debit)
    else p -= paise(t.principal)
  }
  return p
}

const cmpNo = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })

export function buildRegister(input: P26Loan[], asOn: string): P26Register {
  // A loan appears once, whatever the query returned
  const seen = new Set<string>()
  const loans = input.filter((l) => (seen.has(l.loanNo) ? false : (seen.add(l.loanNo), true)))

  const excluded: P26Excluded[] = []
  const credit: P26Register["credit"] = []
  const mismatch: P26Register["mismatch"] = []
  const byGroup = new Map<string, { label: string; rows: Omit<P26Row, "sno">[] }>()
  let migratedLoans = 0

  for (const l of loans) {
    for (const t of l.txns) {
      if (t.date > asOn || countsInBalance(t)) continue
      excluded.push({
        loanNo: l.loanNo,
        date: t.date,
        type: t.type,
        voucherNo: t.voucherNo,
        reason: status(t) === "REJECTED" ? "REJECTED" : "PENDING",
        amount: t.type === "DISBURSEMENT" ? t.debit : t.principal,
      })
    }
    const bal = balanceAsOn(l, asOn)
    if (!l.laterActivity && l.currentOutstanding !== null && paise(l.currentOutstanding) !== bal && l.txns.length) {
      mismatch.push({ loanNo: l.loanNo, ledger: rupees(bal), master: l.currentOutstanding })
    }
    if (bal < 0) credit.push({ loanNo: l.loanNo, balance: rupees(bal) })
    if (bal <= 0) continue
    const migrated = l.txns.some((t) => t.date <= asOn && status(t) === "")
    if (migrated) migratedLoans++
    const type = loanTypeOf(l.loanType)
    const g = byGroup.get(type.key) ?? { label: type.label, rows: [] }
    g.rows.push({
      membershipNo: l.membershipNo,
      borrower: l.borrower,
      loanNo: l.loanNo,
      typeOfLoan: typeOfLoanText(l.loanType, l.schemeName),
      groupKey: type.key,
      outstanding: rupees(bal),
      migrated,
    })
    byGroup.set(type.key, g)
  }

  let sno = 0
  let totalP = 0
  const groups: P26Group[] = [...byGroup.entries()]
    .sort(([a, x], [b, y]) => groupRank(a) - groupRank(b) || x.label.localeCompare(y.label))
    .map(([key, g]) => {
      const rows = g.rows
        .sort((a, b) => cmpNo(a.membershipNo, b.membershipNo) || cmpNo(a.loanNo, b.loanNo))
        .map((r) => ({ ...r, sno: ++sno }))
      const p = rows.reduce((s, r) => s + paise(r.outstanding), 0)
      totalP += p
      return { key, label: g.label, rows, total: rupees(p) }
    })
  const total = rupees(totalP)
  const reconciled = paise(groups.reduce((s, g) => s + g.total, 0)) === totalP && groups.every((g) => g.rows.length > 0)

  excluded.sort((a, b) => a.date.localeCompare(b.date) || cmpNo(a.loanNo, b.loanNo))
  credit.sort((a, b) => cmpNo(a.loanNo, b.loanNo))
  mismatch.sort((a, b) => cmpNo(a.loanNo, b.loanNo))

  const notes: string[] = [
    "The system keeps no acknowledgement-of-debt records (no table, field or document type for them): this register lists the loans outstanding on the As on date so that the acknowledgements can be signed on it. It does not show whether an acknowledgement has already been obtained.",
    "Outstanding is the principal balance on the As on date, from the passed disbursements less the principal of the passed collections; interest and penal interest are not carried as a loan balance in the books.",
  ]
  const nf = (v: number) => v.toLocaleString("en-IN")
  const amt = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const pend = excluded.filter((e) => e.reason === "PENDING")
  const rej = excluded.filter((e) => e.reason === "REJECTED")
  if (pend.length) notes.push(`${nf(pend.length)} transaction(s) up to the As on date are awaiting voucher verification and are not counted.`)
  if (rej.length) notes.push(`${nf(rej.length)} transaction(s) up to the As on date were rejected in voucher verification and are not counted.`)
  if (migratedLoans) notes.push(`${nf(migratedLoans)} loan(s) rest on migrated transactions that have no GL voucher; they are taken as the balance brought in.`)
  if (credit.length) notes.push(`${nf(credit.length)} loan(s) have a credit balance on the As on date and are not listed: ${credit.slice(0, 10).map((c) => `${c.loanNo} (${amt(c.balance)})`).join(", ")}${credit.length > 10 ? ", …" : ""}.`)
  if (mismatch.length) notes.push(`${nf(mismatch.length)} loan(s) with no transaction after the As on date have a ledger balance that differs from the loan master balance (the loan master is updated when a transaction is entered, before its voucher is passed or rejected): ${mismatch.slice(0, 10).map((m) => `${m.loanNo} (ledger ${amt(m.ledger)}, master ${amt(m.master)})`).join(", ")}${mismatch.length > 10 ? ", …" : ""}.`)
  if (!reconciled) notes.push("The loan type subtotals do not add up to the grand total.")

  return { asOn, groups, total, count: sno, reconciled, excluded, credit, mismatch, migratedLoans, notes }
}
