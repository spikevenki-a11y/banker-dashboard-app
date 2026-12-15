/**
 * Borrowings Ledger (Proforma 5): the ledger of the society's borrowings from one lender for a
 * period, kept free of the database so it can be tested on its own.
 *
 * Borrowing type: the borrowing head of the account (borrowing_master.borrowing_head, the
 * Borrowings ledger account under 13000000 in the chart of accounts — "Borrowings From State
 * Co-Op Bank" …). Each head is one ledger — the reference keeps all the loans from one lender
 * in one running balance, with the loans listed in the PURPOSE table — and ends in its Total,
 * which is that borrowing type's subtotal. With more than one head the report ends in a Grand
 * Total.
 *
 * Transactions (borrowing_transactions, as Borrowing Accounts → Drawal / Repayment record them)
 *   drawal     Credit = drawal_amount (the liability grows: Drawal posts CR the borrowing GL)
 *   repayment  Debit = principal repaid = repayment_amount − interest − charges − IOD − penal
 *              (as Record Repayment computes it and posts DR the borrowing GL); Interest Paid =
 *              interest_amount (DR Interest Paid GL). Charges, IOD and penal interest are not
 *              principal or interest: they are named in the particulars and totalled apart.
 *   Only passed transactions count: the borrowing row still COMPLETED (Verify Vouchers marks it
 *   REJECTED when the voucher is rejected) and its GL voucher approved (gl_batches COMPLETED).
 *   Pending, rejected and voucher-less transactions, and transactions of accounts that are not
 *   in the borrowing master, are left out and reported. Balances are worked out again from the
 *   passed transactions — never from ledger_balance_amount or the account's current balance.
 *
 * Opening balance: passed drawals − passed principal repaid before the From Date. Each row's
 * balance follows; No. of days is the days the balance stood (to the next row's date, the last
 * row to the end of the To Date) and Products = Balance × No. of days.
 *
 * Interest Due: the interest of each instalment of the account's repayment schedule whose due
 * date falls in the period, from the existing borrowing schedule (lib/borrowing-repayment-chart →
 * buildBorrowingSchedule, as Borrowing Accounts → Repayment Chart shows it). It is shown on the
 * account's repayment of that date, or on a row of its own.
 *
 * Amounts are worked in paise and returned in rupees.
 */
import { buildBorrowingSchedule, type BorrowingScheduleInput } from "@/lib/borrowing-repayment-chart"

export type P5Account = BorrowingScheduleInput & {
  accountNumber: string
  head: string
  typeOfBorrowing: string
  purpose: string
  referenceNumber: string
  description: string
}

export type P5Txn = {
  id: string
  accountNumber: string
  date: string
  /** creation time, orders rows of the same date */
  seq: string
  type: string
  drawal: number
  repayment: number
  interest: number
  charge: number
  iod: number
  penal: number
  voucherNo: string | null
  voucherType: string | null
  /** borrowing_transactions.status */
  status: string | null
  /** gl_batches status of its voucher; null when no voucher was found */
  voucherStatus: string | null
  initials: string
}

export type P5RowKind = "OPENING" | "DRAWAL" | "REPAYMENT" | "INTEREST_DUE"
export type P5Row = {
  kind: P5RowKind
  date: string
  accountNumber: string
  particulars: string
  debit: number | null
  credit: number | null
  balance: number
  initials: string
  days: number | null
  products: number | null
  interestDue: number | null
  interestPaid: number | null
  remarks: string
}

export type P5Totals = { debit: number; credit: number; products: number; interestDue: number; interestPaid: number; otherCharges: number }

export type P5Excluded = {
  accountNumber: string
  date: string
  type: string
  voucherNo: string | null
  reason: "PENDING" | "REJECTED" | "NO_VOUCHER" | "NO_ACCOUNT"
  amount: number
}

export type P5LoanColumn = {
  loanNo: string
  date: string | null
  amount: number
  dueDates: string
  rate: string
  crop: string
}

export type P5Ledger = {
  head: string
  headName: string
  /** the borrowing types of its accounts: "Cash Credit, Loan" */
  types: string
  loans: P5LoanColumn[]
  rows: P5Row[]
  opening: number
  closing: number
  totals: P5Totals
  notes: string[]
}

export type P5GlCheck = { head: string; debit: number; credit: number; interest: number; other: number }

export type P5Report = {
  ledgers: P5Ledger[]
  grand: P5Totals & { opening: number; closing: number }
  excluded: P5Excluded[]
  reconciled: boolean
  notes: string[]
}

const P = (n: number | null | undefined) => Math.round((Number(n) || 0) * 100)
const R = (p: number) => p / 100
const rs = (p: number) => R(p).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const up = (s: unknown) => String(s ?? "").trim().toUpperCase()
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

const utc = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number)
  return Date.UTC(y, m - 1, d)
}
export const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 86_400_000)
const dmy = (iso: string) => {
  const [y, m, d] = iso.split("-")
  return `${d}-${m}-${y}`
}

export const typeOfBorrowingLabel = (t: string) => {
  const s = String(t ?? "").trim().toLowerCase()
  return s === "cash_credit" ? "Cash Credit" : s === "loan" ? "Loan" : s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Not set"
}

/** Principal of a repayment, as Record Repayment computes it. */
export const principalOf = (t: Pick<P5Txn, "repayment" | "interest" | "charge" | "iod" | "penal">) =>
  R(P(t.repayment) - P(t.interest) - P(t.charge) - P(t.iod) - P(t.penal))
const otherOf = (t: P5Txn) => P(t.charge) + P(t.iod) + P(t.penal)

export function txnState(t: P5Txn): "PASSED" | "PENDING" | "REJECTED" | "NO_VOUCHER" {
  if (up(t.status) === "REJECTED") return "REJECTED"
  const v = up(t.voucherStatus)
  if (!v) return "NO_VOUCHER"
  if (v === "COMPLETED") return up(t.status) === "COMPLETED" ? "PASSED" : "PENDING"
  return v === "REJECTED" ? "REJECTED" : "PENDING"
}

/** The schedule's due dates as the reference writes them: "22 Feb / 22 Aug". */
export function dueDatesText(acc: BorrowingScheduleInput): string {
  const built = buildBorrowingSchedule(acc)
  if ("error" in built) return "-"
  const rows = built.rows.filter((r) => r.installment_type !== "MORATORIUM_INTEREST")
  if (!rows.length) return "-"
  if (rows.length === 1) return dmy(rows[0].due_date)
  const type = up(acc.repayment_type)
  if (type === "MONTHLY") return `${rows[0].due_date.slice(8, 10)} of every month`
  const seen: string[] = []
  for (const r of rows) {
    const t = `${r.due_date.slice(8, 10)} ${MON[Number(r.due_date.slice(5, 7)) - 1]}`
    if (!seen.includes(t)) seen.push(t)
    if (seen.length >= 4) break
  }
  return seen.join(" / ")
}

/** Interest of the account's instalments falling due in [from, to], from the existing schedule. */
export function interestDuesInPeriod(acc: BorrowingScheduleInput, from: string, to: string): { dues: { no: number; dueDate: string; amount: number }[]; error: string | null } {
  const built = buildBorrowingSchedule(acc)
  if ("error" in built) return { dues: [], error: built.error as string }
  return {
    dues: built.rows
      .filter((r) => r.due_date >= from && r.due_date <= to && P(r.interest) > 0)
      .map((r) => ({ no: r.installment_no, dueDate: r.due_date, amount: R(P(r.interest)) })),
    error: null,
  }
}

const order = (a: P5Txn, b: P5Txn) => a.date.localeCompare(b.date) || a.seq.localeCompare(b.seq) || a.id.localeCompare(b.id)

export function buildReport(
  accountsIn: P5Account[],
  txnsIn: P5Txn[],
  heads: { code: string; name: string }[],
  from: string,
  to: string,
  opts: { gl?: P5GlCheck[] } = {}
): P5Report {
  const notes: string[] = []
  // Account numbers are unique in practice; a repeated one cannot tell its transactions apart
  const accounts = new Map<string, P5Account>()
  const dupes = new Set<string>()
  for (const a of accountsIn) {
    if (accounts.has(a.accountNumber)) dupes.add(a.accountNumber)
    else accounts.set(a.accountNumber, a)
  }
  if (dupes.size) notes.push(`Account number(s) ${[...dupes].join(", ")} appear more than once in the borrowing master; their transactions are shown under the first account opened.`)

  const seen = new Set<string>()
  const txns = txnsIn.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true))).filter((t) => t.date <= to)
  const known = txns.filter((t) => t.type === "drawal" || t.type === "repayment")
  const amountOf = (t: P5Txn) => (t.type === "drawal" ? t.drawal : t.repayment)
  const headName = new Map(heads.map((h) => [h.code, h.name]))

  const excluded: P5Excluded[] = []
  const passedByHead = new Map<string, P5Txn[]>()
  for (const t of [...known].sort(order)) {
    const acc = accounts.get(t.accountNumber)
    const st = txnState(t)
    const ex = (reason: P5Excluded["reason"]) =>
      excluded.push({ accountNumber: t.accountNumber, date: t.date, type: t.type, voucherNo: t.voucherNo, reason, amount: amountOf(t) })
    if (!acc) { ex("NO_ACCOUNT"); continue }
    if (!headName.has(acc.head)) continue // another borrowing type: outside this report
    if (st !== "PASSED") { ex(st); continue }
    const l = passedByHead.get(acc.head) ?? []
    l.push(t)
    passedByHead.set(acc.head, l)
  }

  const ledgers: P5Ledger[] = []
  for (const h of heads) {
    const passed = passedByHead.get(h.code) ?? []
    const headAccounts = [...accounts.values()].filter((a) => a.head === h.code)
    const effect = (t: P5Txn) => (t.type === "drawal" ? P(t.drawal) : -P(principalOf(t)))
    const before = passed.filter((t) => t.date < from)
    const opening = before.reduce((s, t) => s + effect(t), 0)
    const inPeriod = passed.filter((t) => t.date >= from)
    const lnotes: string[] = []

    type Draft = Omit<P5Row, "balance" | "days" | "products"> & { delta: number }
    const drafts: Draft[] = []
    if (before.length || opening !== 0) {
      drafts.push({ kind: "OPENING", date: from, accountNumber: "", particulars: "Opening Balance", debit: null, credit: null, initials: "", interestDue: null, interestPaid: null, remarks: "", delta: 0 })
    }
    for (const t of inPeriod) {
      const acc = accounts.get(t.accountNumber)!
      const vr = t.voucherNo ? `${up(t.voucherType) === "TRANSFER" ? "Transfer" : "Cash"} Vr. No. ${t.voucherNo}` : ""
      if (t.type === "drawal") {
        drafts.push({ kind: "DRAWAL", date: t.date, accountNumber: t.accountNumber, particulars: `Drawn - ${t.accountNumber}`, debit: null, credit: t.drawal, initials: t.initials, interestDue: null, interestPaid: null, remarks: acc.purpose || vr, delta: P(t.drawal) })
      } else {
        const principal = principalOf(t)
        const parts = [
          P(t.charge) ? `Charges ${rs(P(t.charge))}` : "",
          P(t.iod) ? `IOD ${rs(P(t.iod))}` : "",
          P(t.penal) ? `Penal Interest ${rs(P(t.penal))}` : "",
        ].filter(Boolean)
        drafts.push({
          kind: "REPAYMENT",
          date: t.date,
          accountNumber: t.accountNumber,
          particulars: `Instalment Repaid - ${t.accountNumber}${parts.length ? ` (${parts.join(", ")})` : ""}`,
          debit: P(principal) ? principal : null,
          credit: null,
          initials: t.initials,
          interestDue: null,
          interestPaid: P(t.interest) ? t.interest : null,
          remarks: vr,
          delta: -P(principal),
        })
        if (P(principal) < 0) lnotes.push(`The repayment of ${t.accountNumber} on ${dmy(t.date)} is less than its interest and charges: principal ${rs(P(principal))}.`)
      }
    }

    // Interest due from the schedule: on the account's repayment of that date, else a row of its own
    for (const a of headAccounts) {
      const { dues, error } = interestDuesInPeriod(a, from, to)
      const active = passed.some((t) => t.accountNumber === a.accountNumber && t.type === "drawal" && t.date <= to)
      if (!active) continue // nothing drawn: nothing borrowed yet, no interest to pay
      if (error) { lnotes.push(`Interest due of ${a.accountNumber} could not be worked out: ${error}`); continue }
      const drawn = passed.filter((t) => t.accountNumber === a.accountNumber && t.type === "drawal" && t.date <= to).reduce((s, t) => s + P(t.drawal), 0)
      const sanctioned = P(a.amount_sanctioned as number)
      if (dues.length && drawn < sanctioned)
        lnotes.push(`Interest due of ${a.accountNumber} is taken from its repayment schedule, which works on the sanctioned amount (${rs(sanctioned)}); ${rs(drawn)} has been drawn.`)
      for (const d of dues) {
        const host = drafts.find((r) => r.kind === "REPAYMENT" && r.date === d.dueDate && r.accountNumber === a.accountNumber)
        if (host) { host.interestDue = R(P(host.interestDue ?? 0) + P(d.amount)); continue }
        const row: Draft = { kind: "INTEREST_DUE", date: d.dueDate, accountNumber: a.accountNumber, particulars: `Interest Due - ${a.accountNumber} Instalment ${d.no}`, debit: null, credit: null, initials: "", interestDue: d.amount, interestPaid: null, remarks: "", delta: 0 }
        const at = drafts.findIndex((r) => r.kind !== "OPENING" && r.date > d.dueDate)
        if (at < 0) drafts.push(row)
        else drafts.splice(at, 0, row)
      }
    }

    let bal = opening
    const rows: P5Row[] = drafts.map((r, i) => {
      bal += r.delta
      const next = drafts[i + 1]?.date
      const days = next ? daysBetween(r.date, next) : daysBetween(r.date, to) + 1
      const { delta: _d, ...rest } = r
      return { ...rest, balance: R(bal), days: days > 0 ? days : null, products: days > 0 ? R(bal * days) : null }
    })
    if (!rows.length) continue // no balance, no transaction, no interest due: not shown

    const sumP = (f: (r: P5Row) => number | null) => rows.reduce((s, r) => s + P(f(r) ?? 0), 0)
    const totals = {
      debit: sumP((r) => r.debit),
      credit: sumP((r) => r.credit),
      products: sumP((r) => r.products),
      interestDue: sumP((r) => r.interestDue),
      interestPaid: sumP((r) => r.interestPaid),
      otherCharges: inPeriod.filter((t) => t.type === "repayment").reduce((s, t) => s + otherOf(t), 0),
    }
    const closing = opening - totals.debit + totals.credit
    if (closing !== bal) lnotes.push("The closing balance does not agree with the ledger rows. Please report this.")
    if (totals.otherCharges) lnotes.push(`Charges, IOD and penal interest paid in the period: ${rs(totals.otherCharges)} (not included in Interest Paid).`)

    const g = opts.gl?.find((x) => x.head === h.code)
    if (opts.gl) {
      const gd = P(g?.debit), gc = P(g?.credit), gi = P(g?.interest), go = P(g?.other)
      if (gd !== totals.debit || gc !== totals.credit || gi !== totals.interestPaid || go !== totals.otherCharges) {
        lnotes.push(
          `The passed GL postings of the period (borrowing GL debit ${rs(gd)}, credit ${rs(gc)}; interest paid ${rs(gi)}; charges ${rs(go)}) do not agree with the ledger (debit ${rs(totals.debit)}, credit ${rs(totals.credit)}, interest paid ${rs(totals.interestPaid)}, charges ${rs(totals.otherCharges)}).`
        )
      }
    }

    // PURPOSE table: the head's loans that appear in this ledger (or carry its balance)
    const inLedger = new Set(passed.filter((t) => t.date <= to).map((t) => t.accountNumber))
    const loans: P5LoanColumn[] = headAccounts
      .filter((a) => inLedger.has(a.accountNumber))
      .sort((a, b) => String(a.date_of_sanction ?? "").localeCompare(String(b.date_of_sanction ?? "")) || a.accountNumber.localeCompare(b.accountNumber, "en", { numeric: true }))
      .map((a) => ({
        loanNo: a.accountNumber,
        date: a.date_of_sanction ? String(a.date_of_sanction).slice(0, 10) : null,
        amount: R(P(a.amount_sanctioned as number)),
        dueDates: dueDatesText(a),
        rate: `${Number(a.rate_of_interest) || 0}%`,
        crop: "-",
      }))

    ledgers.push({
      head: h.code,
      headName: h.name,
      types: [...new Set(headAccounts.filter((a) => inLedger.has(a.accountNumber)).map((a) => typeOfBorrowingLabel(a.typeOfBorrowing)))].join(", "),
      loans,
      rows,
      opening: R(opening),
      closing: R(closing),
      totals: { debit: R(totals.debit), credit: R(totals.credit), products: R(totals.products), interestDue: R(totals.interestDue), interestPaid: R(totals.interestPaid), otherCharges: R(totals.otherCharges) },
      notes: lnotes,
    })
  }

  const s = (f: (l: P5Ledger) => number) => R(ledgers.reduce((a, l) => a + P(f(l)), 0))
  const grand = {
    debit: s((l) => l.totals.debit),
    credit: s((l) => l.totals.credit),
    products: s((l) => l.totals.products),
    interestDue: s((l) => l.totals.interestDue),
    interestPaid: s((l) => l.totals.interestPaid),
    otherCharges: s((l) => l.totals.otherCharges),
    opening: s((l) => l.opening),
    closing: s((l) => l.closing),
  }
  const reconciled =
    P(grand.closing) === P(grand.opening) - P(grand.debit) + P(grand.credit) && ledgers.every((l) => !l.notes.some((n) => /do not agree|does not agree/.test(n)))

  const ex = (reason: P5Excluded["reason"], what: string) => {
    const l = excluded.filter((e) => e.reason === reason)
    if (l.length) notes.push(`${l.length} transaction(s) of ${rs(l.reduce((a, e) => a + P(e.amount), 0))} ${what}, and are not in the ledger or its balances.`)
  }
  ex("PENDING", "are awaiting voucher verification")
  ex("REJECTED", "were rejected in Verify Vouchers")
  ex("NO_VOUCHER", "have no GL voucher in the books to confirm they were posted")
  ex("NO_ACCOUNT", "belong to account numbers that are not in the borrowing master")
  const conflict = known.filter((t) => up(t.status) === "REJECTED" && up(t.voucherStatus) === "COMPLETED" && accounts.has(t.accountNumber) && headName.has(accounts.get(t.accountNumber)!.head))
  if (conflict.length)
    notes.push(
      `${conflict.length} transaction(s) are marked rejected in the borrowing records although their GL voucher is passed (${conflict.map((t) => `${t.accountNumber} on ${dmy(t.date)}`).join(", ")}): they are left out of the ledger but are in the GL. Verify Vouchers rejects borrowing transactions by voucher number without the date.`
    )
  if (!ledgers.length) notes.push(`No borrowing has a balance, a transaction or interest due in the period ${dmy(from)} to ${dmy(to)}.`)

  return { ledgers, grand, excluded, reconciled, notes }
}
