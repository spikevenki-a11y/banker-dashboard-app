/**
 * Maturity Register for Term, Recurring and Reinvestment Deposits (Proforma 25).
 *
 * Everything here comes from the existing deposit records and workflows; nothing is recalculated:
 *
 *  Deposit type — the scheme's category (deposit_schemes.category_id → deposit_scheme_categories,
 *    Settings › Scheme Maintenance), never the scheme name:
 *      Term Deposit          ← TD_NON_CUMULATIVE, and LOCKER (locker deposits are opened as term deposits)
 *      Recurring Deposit     ← RECURRING
 *      Reinvestment Deposit  ← TD_CUMULATIVE (interest compounded and paid with the principal at maturity)
 *
 *  Maturing in the period — the contractual maturity date stored when the deposit was opened
 *    (term_deposit_details / recurring_deposit_details.maturitydate), not the account status.
 *    Deposits never opened (status Pending / Rejected) are left out.
 *
 *  Amount payable on maturity — the maturity amount stored by the existing maturity calculation
 *    at opening (computeTermMaturity / the scheme formula; term_deposit_details.maturityamount),
 *    less interest already paid out to the depositor on or before the maturity date through the
 *    Interest Payment screen (passed INTEREST_PAYOUT) — that part of the maturity value is no
 *    longer payable at maturity. When no maturity amount is stored (the system stores none for
 *    recurring deposits), the amount the Deposit Closure workflow pays is used instead: what a
 *    passed closure paid, or for an unpaid deposit its balance plus interest due.
 *
 *  Amount paid — maturity settlement only: the passed (COMPLETED) CLOSURE voucher of the deposit,
 *    i.e. its GL payout (deposit GL debit + interest-due debit − penalty credit). Pending vouchers
 *    are not paid yet; a rejected voucher is the system's reversal; neither is counted. Interest
 *    payments, deposits and Day End accrual are never counted as paid.
 *
 *  Premature closures — a passed closure dated before the maturity date (the Deposit Closure
 *    rule: premature when the maturity date is after the closing date); for older deposits with
 *    no closure transaction, the account's status Premature Closure or a close date before the
 *    maturity date. Such a deposit did not mature, so it is listed separately and kept out of
 *    the register and its totals.
 *
 *  Balance = Amount payable − Amount paid. Amounts are worked in paise.
 */

export const P25_TYPES = [
  { key: "TERM", label: "Term Deposits", single: "Term Deposit" },
  { key: "RECURRING", label: "Recurring Deposits", single: "Recurring Deposit" },
  { key: "REINVESTMENT", label: "Reinvestment Deposits", single: "Reinvestment Deposit" },
] as const
export type P25TypeKey = (typeof P25_TYPES)[number]["key"]

/** Deposit type of a scheme category code, or null when the category does not belong in this register. */
export function depositTypeOfCategory(code: unknown): P25TypeKey | null {
  switch (String(code ?? "").trim().toUpperCase()) {
    case "TD_NON_CUMULATIVE":
    case "LOCKER":
      return "TERM"
    case "RECURRING":
      return "RECURRING"
    case "TD_CUMULATIVE":
      return "REINVESTMENT"
    default:
      return null
  }
}

export const isP25Type = (v: unknown): v is P25TypeKey => P25_TYPES.some((t) => t.key === v)

/** A CLOSURE transaction of a deposit (any status). */
export type P25Closure = {
  id: string
  status: string // COMPLETED / PENDING / REJECTED
  date: string // YYYY-MM-DD
  batchId: string
  voucherNo: string
  /** Net payout of the voucher for this deposit from its GL lines; null when the lines are missing */
  glPaid: number | null
  /** The deposit balance the closure debited (deposit_transactions.debit_amount) */
  debitAmount: number
}

export type P25AccountRow = {
  accountNo: string
  membershipNo: string
  depositorName: string
  schemeName: string
  categoryCode: string | null
  accountStatus: number
  openDate: string | null
  maturityDate: string
  /** Stored maturity amount (null when none is recorded) */
  maturityAmount: number | null
  clearBalance: number
  interestDue: number
  /** Passed interest payouts dated on or before the maturity date */
  interestPaidBeforeMaturity: number
  closeDate: string | null
  closures: P25Closure[]
}

export type P25Status = "PAID" | "PARTLY_PAID" | "UNPAID" | "EXCESS"
export type P25PayableSource = "MATURITY_AMOUNT" | "CLOSURE_PAYOUT" | "BALANCE"

export type P25Row = {
  accountNo: string
  depositorName: string
  schemeName: string
  depositDate: string | null
  maturityDate: string
  payable: number
  /** null when nothing has been paid (printed blank, as on the reference) */
  paid: number | null
  balance: number
  paidDate: string | null
  status: P25Status
  payableSource: P25PayableSource
  interestPaidBeforeMaturity: number
}

export type P25Totals = { payable: number; paid: number; balance: number; count: number }
export type P25Group = { key: P25TypeKey; label: string; single: string; rows: P25Row[]; subtotal: P25Totals }
export type P25Premature = { accountNo: string; type: P25TypeKey; maturityDate: string; closeDate: string | null; paid: number | null }

export type P25Register = {
  groups: P25Group[]
  total: P25Totals
  premature: P25Premature[]
  counts: { paid: number; partlyPaid: number; unpaid: number; excess: number }
  /** Subtotals add up to the grand total and Balance = Payable − Paid on every row and total */
  reconciled: boolean
  notes: string[]
}

const toPaise = (n: unknown) => Math.round((Number(n) || 0) * 100)
const rupees = (p: number) => p / 100
const inr = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "")
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const list = (xs: string[], max = 12) => (xs.length > max ? `${xs.slice(0, max).join(", ")} and ${xs.length - max} more` : xs.join(", "))

/** Net payout of the passed closures (one per voucher), in paise; null when none. */
function passedPayout(closures: P25Closure[]): { paise: number; date: string } | null {
  const seen = new Set<string>()
  let paise = 0
  let date = ""
  for (const c of closures) {
    if (String(c.status).toUpperCase() !== "COMPLETED") continue
    const key = c.batchId || c.id
    if (seen.has(key)) continue
    seen.add(key)
    paise += toPaise(c.glPaid ?? c.debitAmount)
    if (c.date > date) date = c.date
  }
  return seen.size ? { paise, date } : null
}

/**
 * The register for the deposits maturing in the period (rows already limited to the branch and
 * the period by the query). `types` limits it to some deposit types (all three by default).
 */
export function buildRegister(input: P25AccountRow[], types: readonly P25TypeKey[] = P25_TYPES.map((t) => t.key)): P25Register {
  const notes: string[] = []
  const seen = new Set<string>()
  const byType = new Map<P25TypeKey, P25Row[]>()
  const premature: P25Premature[] = []
  const unclassified: string[] = []
  const pending: string[] = []
  let rejected = 0
  const deducted: P25Row[] = []
  const fallback: P25Row[] = []
  const closedNoRecord: string[] = []

  for (const a of input) {
    if (seen.has(a.accountNo)) continue // one line per deposit
    seen.add(a.accountNo)
    const type = depositTypeOfCategory(a.categoryCode)
    if (!type) {
      unclassified.push(a.accountNo)
      continue
    }
    if (!types.includes(type)) continue

    const passed = passedPayout(a.closures)
    // Without a passed closure, the account's own record: status Premature Closure, or closed
    // (Closed / Inactive, as an approved closure leaves it) on a date before maturity
    const isPrematureClosure = passed
      ? passed.date < a.maturityDate
      : a.accountStatus === 10 || ([3, 9].includes(a.accountStatus) && !!a.closeDate && a.closeDate < a.maturityDate)
    if (isPrematureClosure) {
      premature.push({ accountNo: a.accountNo, type, maturityDate: a.maturityDate, closeDate: passed?.date ?? a.closeDate, paid: passed ? rupees(passed.paise) : null })
      continue
    }
    if (a.closures.some((c) => String(c.status).toUpperCase() === "PENDING")) pending.push(a.accountNo)
    rejected += a.closures.filter((c) => String(c.status).toUpperCase() === "REJECTED").length
    if (!passed && [3, 9].includes(a.accountStatus)) closedNoRecord.push(a.accountNo)

    let payableP: number
    let source: P25PayableSource
    const before = toPaise(a.interestPaidBeforeMaturity)
    if (a.maturityAmount !== null && a.maturityAmount !== undefined && Number.isFinite(Number(a.maturityAmount))) {
      payableP = toPaise(a.maturityAmount) - before
      source = "MATURITY_AMOUNT"
    } else if (passed) {
      payableP = passed.paise
      source = "CLOSURE_PAYOUT"
    } else {
      payableP = toPaise(a.clearBalance) + toPaise(a.interestDue)
      source = "BALANCE"
    }
    const paidP = passed?.paise ?? 0
    const balanceP = payableP - paidP
    const status: P25Status = !passed ? "UNPAID" : balanceP === 0 ? "PAID" : paidP === 0 ? "UNPAID" : balanceP > 0 ? "PARTLY_PAID" : "EXCESS"
    const row: P25Row = {
      accountNo: a.accountNo,
      depositorName: a.depositorName,
      schemeName: a.schemeName,
      depositDate: a.openDate,
      maturityDate: a.maturityDate,
      payable: rupees(payableP),
      paid: passed ? rupees(paidP) : null,
      balance: rupees(balanceP),
      paidDate: passed?.date ?? null,
      status,
      payableSource: source,
      interestPaidBeforeMaturity: rupees(before),
    }
    if (source === "MATURITY_AMOUNT" && before > 0) deducted.push(row)
    if (source !== "MATURITY_AMOUNT") fallback.push(row)
    const rows = byType.get(type) ?? []
    rows.push(row)
    byType.set(type, rows)
  }

  const sumOf = (rows: P25Row[]) => {
    const t = { payable: 0, paid: 0, balance: 0 }
    for (const r of rows) {
      t.payable += toPaise(r.payable)
      t.paid += toPaise(r.paid)
      t.balance += toPaise(r.balance)
    }
    return t
  }

  const groups: P25Group[] = P25_TYPES.filter((t) => types.includes(t.key)).map((t) => {
    const rows = (byType.get(t.key) ?? []).sort(
      (x, y) =>
        x.maturityDate.localeCompare(y.maturityDate) ||
        String(x.depositDate ?? "").localeCompare(String(y.depositDate ?? "")) ||
        x.accountNo.localeCompare(y.accountNo, undefined, { numeric: true })
    )
    const s = sumOf(rows)
    return { key: t.key, label: t.label, single: t.single, rows, subtotal: { payable: rupees(s.payable), paid: rupees(s.paid), balance: rupees(s.balance), count: rows.length } }
  })

  const allRows = groups.flatMap((g) => g.rows)
  const all = sumOf(allRows)
  const total: P25Totals = { payable: rupees(all.payable), paid: rupees(all.paid), balance: rupees(all.balance), count: allRows.length }

  // Reconciliation: every row and total balances, and the subtotals add up to the grand total
  const subP = groups.reduce((t, g) => ({ payable: t.payable + toPaise(g.subtotal.payable), paid: t.paid + toPaise(g.subtotal.paid), balance: t.balance + toPaise(g.subtotal.balance) }), { payable: 0, paid: 0, balance: 0 })
  const reconciled =
    allRows.every((r) => toPaise(r.payable) - toPaise(r.paid) === toPaise(r.balance)) &&
    groups.every((g) => toPaise(g.subtotal.payable) - toPaise(g.subtotal.paid) === toPaise(g.subtotal.balance)) &&
    all.payable - all.paid === all.balance &&
    subP.payable === all.payable && subP.paid === all.paid && subP.balance === all.balance

  const counts = {
    paid: allRows.filter((r) => r.status === "PAID").length,
    partlyPaid: allRows.filter((r) => r.status === "PARTLY_PAID").length,
    unpaid: allRows.filter((r) => r.status === "UNPAID").length,
    excess: allRows.filter((r) => r.status === "EXCESS").length,
  }

  // ── Notes ────────────────────────────────────────────────────────────────
  if (allRows.length) {
    notes.push(
      `${plural(allRows.length, "deposit")} mature${allRows.length === 1 ? "s" : ""} in this period: ${counts.paid} fully paid, ${counts.partlyPaid} partly paid, ${counts.unpaid} unpaid` +
        (counts.excess ? `, ${counts.excess} paid more than the amount payable` : "") +
        "."
    )
  }
  const partly = allRows.filter((r) => r.status === "PARTLY_PAID" || r.status === "EXCESS")
  if (partly.length) {
    notes.push(
      `The maturity payment of ${plural(partly.length, "deposit")} differs from the amount payable (Deposit Closure pays the balance plus the interest due recorded on the account): ` +
        list(partly.map((r) => `${r.accountNo} (payable ${inr(toPaise(r.payable))}, paid ${inr(toPaise(r.paid))})`)) +
        "."
    )
  }
  if (deducted.length) {
    notes.push(
      `Amount payable on maturity excludes interest already paid out before maturity (Interest Payment) on ${plural(deducted.length, "deposit")}: ` +
        list(deducted.map((r) => `${r.accountNo} (${inr(toPaise(r.interestPaidBeforeMaturity))})`)) +
        "."
    )
  }
  if (fallback.length) {
    notes.push(
      `No maturity amount is recorded for ${plural(fallback.length, "deposit")} (the system does not store one for recurring deposits). ` +
        `The amount payable shown is what the passed closure paid or, if unpaid, the current balance plus interest due (what Deposit Closure would pay): ` +
        list(fallback.map((r) => r.accountNo)) +
        "."
    )
  }
  if (pending.length) {
    notes.push(`${plural(pending.length, "maturity payment")} awaiting verification (FAS › Verify Voucher) ${pending.length === 1 ? "is" : "are"} not counted as paid: ${list(pending)}.`)
  }
  if (rejected) notes.push(`${plural(rejected, "rejected closure voucher")} (reversed) ${rejected === 1 ? "is" : "are"} not counted.`)
  if (closedNoRecord.length) {
    notes.push(`${plural(closedNoRecord.length, "deposit")} ${closedNoRecord.length === 1 ? "is" : "are"} marked closed but no passed closure transaction is recorded, so no payment can be shown: ${list(closedNoRecord)}.`)
  }
  if (premature.length) {
    notes.push(
      `${plural(premature.length, "deposit")} due to mature in this period ${premature.length === 1 ? "was" : "were"} closed before maturity (premature closure) and ${premature.length === 1 ? "is" : "are"} listed separately, outside the register totals.`
    )
  }
  if (unclassified.length) {
    notes.push(`${plural(unclassified.length, "deposit")} maturing in this period ${unclassified.length === 1 ? "has" : "have"} a scheme with no deposit category and ${unclassified.length === 1 ? "is" : "are"} not included: ${list(unclassified)}.`)
  }
  if (!reconciled) notes.push("The register totals do not reconcile (Balance = Amount payable − Amount paid).")

  return { groups, total, premature, counts, reconciled, notes }
}

/** "Deposits maturing in" — the financial-year quarter or month the period covers, else the dates. */
export function periodLabel(from: string, to: string): string {
  const [fy, fm, fd] = from.split("-").map(Number)
  const [ty, tm, td] = to.split("-").map(Number)
  const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
  const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  if (fd === 1 && td === lastDay(ty, tm)) {
    if (fy === ty && fm === tm) return `${new Date(Date.UTC(fy, fm - 1, 1)).toLocaleString("en-IN", { month: "long", timeZone: "UTC" })} ${fy}`
    // Financial-year quarters: Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar
    if (fy === ty && tm === fm + 2 && [1, 4, 7, 10].includes(fm)) {
      const q = fm === 1 ? 4 : (fm - 1) / 3
      return `Q${q} (${M[fm - 1]}-${M[tm - 1]}) Quarter (${fy})`
    }
  }
  return `${dmy(from)} to ${dmy(to)}`
}

/** Header "Scheme :" text — all three types, or the chosen one. */
export function schemeText(types: readonly P25TypeKey[]): string {
  if (types.length === 1) return P25_TYPES.find((t) => t.key === types[0])!.single
  return "Term / Recurring / Reinvestment Deposit"
}
