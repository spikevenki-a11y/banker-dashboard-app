/**
 * Gold Stock Register (Proforma 24): the gold bags lodged in and withdrawn from the safe in a
 * period, kept free of the database so it can be tested on its own.
 *
 * Where the movements come from. The application keeps no separate safe-custody movement
 * record: a gold security is recorded with the loan application (loan_securities, security type
 * GOLD, with its packet in security_gold_details and its ornaments in security_gold_items), and
 * neither its security_status nor any other field is changed when the gold is taken into or
 * returned from the safe. The movements are therefore taken from the posted loan events:
 *
 *   Lodged     the loan's disbursement (loan_transaction_details DISBURSEMENT) once its voucher
 *              has been passed in Verify Vouchers (gl_batches COMPLETED) — the gold is held
 *              against the loan from the day it is lent.
 *   Withdrawn  the loan's closure: Loan Collection closes a loan (status CLOSED) in the same
 *              database transaction as the collection that settles its last instalment, so the
 *              closing collection (its latest REPAYMENT) is the day the gold is returned —
 *              counted once that voucher has been passed. The application has no partial
 *              release of gold, so a loan's bags are always withdrawn together.
 *
 * Bags: each gold security recorded for the loan is one packet (bag) with its own packet number;
 * a loan's bags are the number of its gold security records (never assumed to be one).
 * Pending or rejected vouchers move nothing and are reported; a disbursed gold-scheme loan with
 * no gold security record cannot be counted and is reported.
 *
 * Opening bags = bags lodged − bags withdrawn before the From Date; each row carries the bags in
 * the safe after it; Closing = Opening + Lodged − Withdrawn.
 */

export type P24Event = {
  date: string
  /** entry time, orders events of the same date */
  seq: string
  voucherNo: string | null
  /** gl_batches status of the voucher; null when no voucher was found */
  voucherStatus: string | null
}

export type P24Loan = {
  loanNo: string
  schemeName: string
  /** gold security (packet) records of the loan */
  bags: number
  packets: string[]
  items: number | null
  netWeight: number | null
  disbursements: P24Event[]
  /** application_status */
  status: string
  /** the latest collection (REPAYMENT) of the loan, if any */
  lastRepayment: P24Event | null
}

export type P24Row = {
  kind: "LODGED" | "WITHDRAWN"
  sno: number
  date: string
  loanNo: string
  bags: number
  inSafe: number
  packets: string[]
  voucherNo: string | null
}

export type P24Excluded = {
  loanNo: string
  date: string
  event: "LODGEMENT" | "WITHDRAWAL"
  reason: "PENDING" | "REJECTED" | "NO_VOUCHER"
  bags: number
}

export type P24Register = {
  from: string
  to: string
  opening: number
  rows: P24Row[]
  lodged: number
  withdrawn: number
  closing: number
  /** movements left out because their voucher has not been passed */
  excluded: P24Excluded[]
  /** loans disbursed by the To Date (any voucher status) with no gold security record: their bags are not known */
  noPacket: { loanNo: string; date: string; schemeName: string }[]
  /** gold securities of loans in the safe on the To Date (independent count from the records) */
  custody: { loans: number; bags: number } | null
  reconciled: boolean
  notes: string[]
}

const passed = (e: P24Event) => String(e.voucherStatus ?? "").toUpperCase() === "COMPLETED"
const reasonOf = (e: P24Event): P24Excluded["reason"] =>
  !e.voucherStatus ? "NO_VOUCHER" : String(e.voucherStatus).toUpperCase() === "REJECTED" ? "REJECTED" : "PENDING"
const byTime = (a: P24Event, b: P24Event) => (a.date === b.date ? (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0) : a.date < b.date ? -1 : 1)
const nf = (n: number) => n.toLocaleString("en-IN")

/** When the loan's gold went into the safe: its first passed disbursement. */
export function lodgementOf(l: P24Loan): P24Event | null {
  return [...l.disbursements].filter(passed).sort(byTime)[0] ?? null
}

/** When the loan's gold came out of the safe: the passed collection that closed it. */
export function withdrawalOf(l: P24Loan): P24Event | null {
  const lodged = lodgementOf(l)
  if (!lodged || String(l.status).toUpperCase() !== "CLOSED" || !l.lastRepayment || !passed(l.lastRepayment)) return null
  return byTime(l.lastRepayment, lodged) >= 0 ? l.lastRepayment : null
}

export function buildRegister(input: P24Loan[], from: string, to: string, opts: { custodyCheck?: boolean } = {}): P24Register {
  // Each loan once
  const seen = new Set<string>()
  const loans = input.filter((l) => (seen.has(l.loanNo) ? false : (seen.add(l.loanNo), true)))

  type Move = { kind: P24Row["kind"]; e: P24Event; loan: P24Loan }
  const moves: Move[] = []
  const excluded: P24Excluded[] = []
  const noPacket: P24Register["noPacket"] = []

  for (const l of loans) {
    const lodge = lodgementOf(l)
    if (!l.bags) {
      const first = lodge ?? [...l.disbursements].sort(byTime)[0]
      if (first && first.date <= to) noPacket.push({ loanNo: l.loanNo, date: first.date, schemeName: l.schemeName })
      continue
    }
    if (lodge) {
      if (lodge.date <= to) moves.push({ kind: "LODGED", e: lodge, loan: l })
    } else {
      const first = [...l.disbursements].sort(byTime)[0]
      if (first && first.date <= to) excluded.push({ loanNo: l.loanNo, date: first.date, event: "LODGEMENT", reason: reasonOf(first), bags: l.bags })
    }
    const out = withdrawalOf(l)
    if (out) {
      if (out.date <= to) moves.push({ kind: "WITHDRAWN", e: out, loan: l })
    } else if (lodge && String(l.status).toUpperCase() === "CLOSED" && l.lastRepayment && !passed(l.lastRepayment) && l.lastRepayment.date <= to) {
      excluded.push({ loanNo: l.loanNo, date: l.lastRepayment.date, event: "WITHDRAWAL", reason: reasonOf(l.lastRepayment), bags: l.bags })
    }
  }

  moves.sort((a, b) => byTime(a.e, b.e) || (a.kind === b.kind ? (a.loan.loanNo < b.loan.loanNo ? -1 : 1) : a.kind === "LODGED" ? -1 : 1))
  let opening = 0
  for (const m of moves) if (m.e.date < from) opening += m.kind === "LODGED" ? m.loan.bags : -m.loan.bags

  let inSafe = opening
  let lodged = 0
  let withdrawn = 0
  const rows: P24Row[] = []
  for (const m of moves) {
    if (m.e.date < from) continue
    const b = m.loan.bags
    if (m.kind === "LODGED") (lodged += b), (inSafe += b)
    else (withdrawn += b), (inSafe -= b)
    rows.push({ kind: m.kind, sno: rows.length + 1, date: m.e.date, loanNo: m.loan.loanNo, bags: b, inSafe, packets: m.loan.packets, voucherNo: m.e.voucherNo })
  }
  const closing = opening + lodged - withdrawn

  // Independent count from the loan records: gold packets of loans lent (passed) by the To Date
  // and not closed — valid when the register runs to the current date
  let custody: P24Register["custody"] = null
  if (opts.custodyCheck) {
    const held = loans.filter((l) => l.bags > 0 && (() => { const lg = lodgementOf(l); return !!lg && lg.date <= to })() && String(l.status).toUpperCase() !== "CLOSED")
    custody = { loans: held.length, bags: held.reduce((s, l) => s + l.bags, 0) }
  }
  const reconciled = closing === opening + lodged - withdrawn && (!custody || custody.bags === closing)

  const notes: string[] = []
  const ex = (event: P24Excluded["event"], reason: P24Excluded["reason"]) => excluded.filter((e) => e.event === event && e.reason === reason)
  const say = (list: P24Excluded[], what: string) => {
    if (list.length) notes.push(`${list.length} ${what} (${nf(list.reduce((s, e) => s + e.bags, 0))} bag(s)): ${list.map((e) => e.loanNo).join(", ")}.`)
  }
  say(ex("LODGEMENT", "PENDING"), "loan(s) whose disbursement voucher is awaiting verification are not yet counted as lodged")
  say(ex("LODGEMENT", "REJECTED"), "loan(s) whose disbursement voucher was rejected are not counted as lodged")
  say(ex("LODGEMENT", "NO_VOUCHER"), "loan(s) disbursed without a GL voucher are not counted as lodged")
  say(ex("WITHDRAWAL", "PENDING"), "closed loan(s) whose closing collection voucher is awaiting verification still count as in the safe")
  say(ex("WITHDRAWAL", "REJECTED"), "closed loan(s) whose closing collection voucher was rejected still count as in the safe")
  say(ex("WITHDRAWAL", "NO_VOUCHER"), "closed loan(s) whose closing collection has no GL voucher still count as in the safe")
  if (noPacket.length)
    notes.push(
      `${nf(noPacket.length)} disbursed gold loan(s) have no gold security (packet) record, so their bags are not known and are not in the register${noPacket.length <= 20 ? `: ${noPacket.map((p) => p.loanNo).join(", ")}` : ""}.`
    )
  if (custody && custody.bags !== closing)
    notes.push(`Bags in safe per the register (${nf(closing)}) differ from the gold packets of open loans (${nf(custody.bags)} in ${nf(custody.loans)} loan(s)): see the closed loans above whose closing collection is not yet passed.`)

  return { from, to, opening, rows, lodged, withdrawn, closing, excluded, noPacket, custody, reconciled, notes }
}

/**
 * The marks of a loan's gold bags, by the CAS convention printed under the register: the loan
 * number followed by the bag's serial out of the loan's bags ("023574 1/3", "023574 2/3", …).
 * `bags` is the loan's gold security (packet) records, as counted by the register.
 */
export function bagMarks(loanNo: string, bags: number): string[] {
  return Array.from({ length: Math.max(0, Math.floor(bags)) }, (_, i) => `${loanNo} ${i + 1}/${bags}`)
}

export const isGoldLoanType = (t: unknown) => String(t ?? "").trim().toUpperCase().replace(/[\s_-]+/g, " ") === "GOLD LOAN"
