/**
 * Deposit Ledger (Proforma 4): the ledger of one term / recurring deposit account for a period.
 *
 * Pure calculation (no database); app/api/reports/deposits/proforma-4 supplies the records.
 *
 * Which transactions: only deposit_transactions with status COMPLETED (vouchers passed in
 * FAS › Verify Vouchers). PENDING and REJECTED rows never count; the application writes no
 * other status, and a rejected voucher leaves no contra row, so nothing is counted twice.
 *
 * Balance (the deposit's principal, deposit_account.clearbalance): the posting rules of the
 * deposit module — a DEPOSIT credits it, a CLOSURE debits the whole balance, and an
 * INTEREST_PAYOUT pays interest due without touching it (its running balance is the
 * unchanged principal). Verification sets clearbalance from those running balances, so the
 * balance at the end of a day is clearbalance less the principal movements dated after it.
 * An opening balance brought in without a transaction row (ported deposits) is therefore
 * carried forward too. In the period each line's balance is the previous balance plus its
 * credit less its debit, so Closing = Opening + Deposited − Withdrawn exactly (paise).
 *
 * Interest (the "INTEREST PAYMENT / ACCRUAL" section): the interest the Day End step
 * TD_ACCRUAL has recorded in deposit_interest_accrual — each day the principal × rate / 365
 * (lib: app/api/fas/dayend/run-step). Shown month by month: the days recorded (From / To),
 * Product = the sum of those days' principal, Interest = the sum of the accrued interest,
 * Progressive total = interest accrued on the account from the start up to that row. Only
 * recorded accrual is shown — no interest is worked out here for days the Day End did not
 * accrue. Interest paid out (INTEREST_PAYOUT) is listed separately: it reduces the interest
 * due, not the deposit, so it is neither a withdrawal nor counted again as interest.
 */

export type P4Txn = {
  id: string
  date: string // YYYY-MM-DD
  type: string // DEPOSIT, CLOSURE, INTEREST_PAYOUT …
  voucherType: string // CASH / TRANSFER
  credit: number
  debit: number
  /** Officer who passed the voucher */
  initials: string
  /** running_balance as stored (only compared, never used for the balance) */
  storedBalance?: number | null
  /** The same voucher moved the money from / to the member's savings account */
  savingsLeg?: boolean
  /** RD instalment numbers this voucher paid */
  instalments?: number[]
}

export type P4Line = {
  kind: "opening" | "txn"
  date: string
  particulars: string
  deposited: number | null
  withdrawn: number | null
  balance: number
  initials: string
}

export type P4Accrual = {
  date: string
  /** Principal the day's interest was worked on */
  principal: number
  /** Interest accrued for the day (4 decimals, as stored) */
  interest: number
  initials: string
}

export type P4InterestRow = {
  paymentDate: string
  from: string
  to: string
  days: number
  product: number
  interest: number
  progressive: number
  initials: string
}

export type P4Payout = { date: string; amount: number; voucherType: string; initials: string }

export type P4Interest = {
  rows: P4InterestRow[]
  totalProduct: number
  totalInterest: number
  /** Interest accrued before the From date */
  progressiveBefore: number
  /** Interest accrued up to the To date */
  progressiveTotal: number
  /** Days with recorded accrual in the period */
  accrualDays: number
}

export type P4Ledger = {
  lines: P4Line[]
  opening: number
  totalDeposited: number
  totalWithdrawn: number
  closing: number
  /** Closing = Opening + Deposited − Withdrawn, to the paisa */
  reconciled: boolean
  txnCount: number
  interest: P4Interest
  payouts: P4Payout[]
  totalInterestPaid: number
  /** Where the records are incomplete or disagree (shown on screen, not printed) */
  notes: string[]
}

export type P4LedgerInput = {
  /** deposit_account.clearbalance */
  currentBalance: number
  /** COMPLETED transactions dated on or after `from` (later ones too), in posting order */
  txns: P4Txn[]
  from: string
  to: string
  openingDate: string | null
  closedDate: string | null
  /** Principal movement of the COMPLETED transactions dated before `from` (enables the data checks) */
  netBeforeFrom?: number
  /** Date of the account's first COMPLETED transaction */
  firstTxnDate?: string | null
  /** Recorded accrual dated in the period, in date order */
  accruals: P4Accrual[]
  /** Interest accrued before `from` (sum of the stored daily accruals) */
  accruedBefore: number
  /** Last date the Day End accrued interest on this account (any date) */
  lastAccrualDate?: string | null
}

const DAY_MS = 86_400_000
export const toPaise = (n: unknown) => Math.round((Number(n) || 0) * 100)
/** Interest is stored to 4 decimals: work in ten-thousandths of a rupee */
const to4 = (n: unknown) => Math.round((Number(n) || 0) * 10000)
const rupees = (p: number) => p / 100
const toTime = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
const daysBetween = (a: string, b: string) => Math.round((toTime(b) - toTime(a)) / DAY_MS) + 1
const inr = (p: number) =>
  `₹${(Math.abs(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const ddmmyyyy = (ymd: string) => ymd.split("-").reverse().join("-")

const upper = (v: unknown) => String(v ?? "").trim().toUpperCase()
export const isInterestPayout = (t: Pick<P4Txn, "type">) => upper(t.type) === "INTEREST_PAYOUT"

/** Principal movement of a transaction (credit − debit; interest payouts move none). */
export const principalMovement = (t: Pick<P4Txn, "type" | "credit" | "debit">) =>
  isInterestPayout(t) ? 0 : toPaise(t.credit) - toPaise(t.debit)

/** "3", "3–5", "1, 4–6" */
export function instalmentText(nums: number[]): string {
  const s = [...new Set(nums.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < s.length; ) {
    let j = i
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++
    parts.push(j > i ? `${s[i]}–${s[j]}` : String(s[i]))
    i = j + 1
  }
  return parts.join(", ")
}

/** Column 2: "By …" for a credit, "To …" for a debit, as kept in a deposit ledger. */
export function particularsOf(t: P4Txn): string {
  const credit = toPaise(t.credit) > 0
  const v = upper(t.voucherType)
  const mode = t.savingsLeg
    ? credit ? "Transfer from SB A/c" : "Transfer to SB A/c"
    : v === "CASH" ? "Cash" : "Transfer"
  if (credit && upper(t.type) === "INTEREST") return "By Interest"
  let text = `${credit ? "By" : "To"} ${mode}`
  if (upper(t.type) === "CLOSURE") text += " (Closure)"
  const inst = t.instalments?.length ? instalmentText(t.instalments) : ""
  if (inst) text += ` – Inst. ${inst}`
  return text
}

/** Interest section: the recorded accrual month by month. */
export function interestRows(accruals: P4Accrual[], accruedBefore: number): P4Interest {
  type G = { from: string; to: string; days: number; productP: number; interest4: number; initials: string }
  const groups: G[] = []
  for (const a of [...accruals].sort((x, y) => x.date.localeCompare(y.date))) {
    const last = groups[groups.length - 1]
    if (!last || last.from.slice(0, 7) !== a.date.slice(0, 7)) {
      groups.push({ from: a.date, to: a.date, days: 1, productP: toPaise(a.principal), interest4: to4(a.interest), initials: a.initials })
    } else {
      last.to = a.date
      last.days++
      last.productP += toPaise(a.principal)
      last.interest4 += to4(a.interest)
      if (a.initials) last.initials = a.initials
    }
  }
  // Each row's interest to the paisa; the progressive total adds the rows, so it always agrees
  const beforeP = Math.round(to4(accruedBefore) / 100)
  let progressiveP = beforeP
  let productP = 0
  let interestP = 0
  const rows = groups.map((g) => {
    const iP = Math.round(g.interest4 / 100)
    progressiveP += iP
    productP += g.productP
    interestP += iP
    return {
      paymentDate: g.to,
      from: g.from,
      to: g.to,
      days: g.days,
      product: rupees(g.productP),
      interest: rupees(iP),
      progressive: rupees(progressiveP),
      initials: g.initials,
    }
  })
  return {
    rows,
    totalProduct: rupees(productP),
    totalInterest: rupees(interestP),
    progressiveBefore: rupees(beforeP),
    progressiveTotal: rupees(progressiveP),
    accrualDays: groups.reduce((s, g) => s + g.days, 0),
  }
}

/** The ledger for the period. */
export function buildDepositLedger(input: P4LedgerInput): P4Ledger {
  const { from, to } = input
  let movedSinceFrom = 0
  for (const t of input.txns) if (t.date >= from) movedSinceFrom += principalMovement(t)
  const openingP = toPaise(input.currentBalance) - movedSinceFrom

  const inPeriod = input.txns.filter((t) => t.date >= from && t.date <= to)
  const principalTxns = inPeriod.filter((t) => !isInterestPayout(t))
  const payouts: P4Payout[] = inPeriod
    .filter(isInterestPayout)
    .map((t) => ({ date: t.date, amount: rupees(toPaise(t.debit) - toPaise(t.credit)), voucherType: upper(t.voucherType), initials: t.initials }))

  const lines: P4Line[] = []
  // The reference has no opening line for a deposit opened in the period; one is shown when
  // there is a balance to bring forward (or nothing else to show)
  if (openingP !== 0 || principalTxns.length === 0) {
    const d = input.openingDate && input.openingDate > from && input.openingDate <= to ? input.openingDate : from
    lines.push({ kind: "opening", date: d, particulars: "Opening Balance", deposited: null, withdrawn: null, balance: rupees(openingP), initials: "" })
  }

  let balP = openingP
  let dP = 0
  let wP = 0
  let storedMismatch = 0
  for (const t of inPeriod) {
    if (isInterestPayout(t)) {
      if (t.storedBalance != null && toPaise(t.storedBalance) !== balP) storedMismatch++
      continue
    }
    const c = toPaise(t.credit)
    const db = toPaise(t.debit)
    balP += c - db
    dP += c
    wP += db
    if (t.storedBalance != null && toPaise(t.storedBalance) !== balP) storedMismatch++
    lines.push({
      kind: "txn",
      date: t.date,
      particulars: particularsOf(t),
      deposited: c > 0 ? rupees(c) : null,
      withdrawn: db > 0 ? rupees(db) : null,
      balance: rupees(balP),
      initials: t.initials || "",
    })
  }

  const interest = interestRows(input.accruals.filter((a) => a.date >= from && a.date <= to), input.accruedBefore)
  const totalInterestPaidP = payouts.reduce((s, p) => s + toPaise(p.amount), 0)

  // ── Data checks ──
  const notes: string[] = []
  if (input.netBeforeFrom !== undefined) {
    const broughtInP = openingP - toPaise(input.netBeforeFrom)
    if (broughtInP < 0) {
      notes.push(
        `The deposit's stored balance is ${inr(broughtInP)} less than its passed transactions add up to, so the balances in this ` +
          `ledger are ${inr(broughtInP)} lower than the transactions alone would give${openingP < 0 ? " (the opening balance is negative)" : ""}. ` +
          `Please have the account's balance reconciled.`
      )
    } else if (broughtInP > 0) {
      notes.push(
        input.firstTxnDate || inPeriod.length
          ? `${inr(broughtInP)} of the deposit was brought in without a transaction (an opening or ported balance); it is included in the balances.`
          : `The deposit has no passed transactions; its balance of ${inr(broughtInP)} was brought in without a transaction (an opening or ported balance).`
      )
    }
  }
  if (storedMismatch) {
    notes.push(
      `${storedMismatch} passed transaction${storedMismatch === 1 ? " carries a stored running balance" : "s carry stored running balances"} ` +
        `different from the balance worked out from the history; this ledger shows the balance worked out from the history.`
    )
  }
  if (input.openingDate && input.firstTxnDate && input.firstTxnDate < input.openingDate) {
    notes.push(`Passed transactions are dated from ${ddmmyyyy(input.firstTxnDate)}, before the deposit's recorded opening date ${ddmmyyyy(input.openingDate)}.`)
  }
  // Days the deposit was open in the period, against the days the Day End accrued interest
  const start = [input.openingDate, input.firstTxnDate].filter((x): x is string => !!x).sort()[0]
  const s = start && start > from ? start : from
  // The Day End accrues active deposits only, so the closure day itself is not an accrual day
  const lastOpen = input.closedDate ? new Date(toTime(input.closedDate) - DAY_MS).toISOString().slice(0, 10) : null
  const e = lastOpen && lastOpen < to ? lastOpen : to
  const openDays = s <= e ? daysBetween(s, e) : 0
  if (openDays > 0 && interest.accrualDays < openDays) {
    notes.push(
      `Day End interest accrual is recorded for ${interest.accrualDays} of the ${openDays} day${openDays === 1 ? "" : "s"} the deposit was open in this period` +
        `${input.lastAccrualDate ? ` (last recorded on ${ddmmyyyy(input.lastAccrualDate)})` : " (none recorded)"}; ` +
        `the interest section shows only the recorded accrual.`
    )
  }
  if (payouts.length) {
    notes.push(
      `Interest of ${inr(totalInterestPaidP)} was paid out in the period (${payouts.map((p) => ddmmyyyy(p.date)).join(", ")}). ` +
        `Interest payments reduce the interest due, not the deposit, so they are not shown as withdrawals.`
    )
  }

  return {
    lines,
    opening: rupees(openingP),
    totalDeposited: rupees(dP),
    totalWithdrawn: rupees(wP),
    closing: rupees(balP),
    reconciled: openingP + dP - wP === balP,
    txnCount: principalTxns.length,
    interest,
    payouts,
    totalInterestPaid: rupees(totalInterestPaidP),
    notes,
  }
}

// ── Particulars of the deposit ───────────────────────────────────────────────

export type P4Lien = { loanNo: string; sanctionDate: string | null; releaseDate: string | null; initials: string }

export type P4Particulars = {
  accountNo: string
  /** A Reinvestment Deposit (scheme category Term Deposit – Cumulative): printed with the
   *  reference's "Deposit Ledger (Reinvestment Deposit)" title */
  reinvestment?: boolean
  membershipNo: string
  schemeName: string
  typeOfDeposit: string
  depositType: string // TERM / RECURRING / PIGMY
  openingDate: string | null
  /** Interest runs from (value date, else opening date) */
  fromDate: string | null
  maturityDate: string | null
  periodMonths: string
  nameAndAddress: string
  jointlyWith: string
  interestRate: number | null
  amountDeposited: number | null
  totalInterest: number | null
  maturityValue: number | null
  paymentInstructions: string
  eOrS: string
  nomineeName: string
  nomineeRelation: string
  nomineeAddress: string
  nomineeMinor: string
  nomineeDobIfMinor: string | null
  guardian: string
  receiptNo: string
  closedDate: string | null
  status: string
  photoId: string | null
  photoDataUrl?: string
  liens: P4Lien[]
}

const TYPE_LABELS: Record<string, string> = { TERM: "Term Deposit", FD: "Fixed Deposit", RECURRING: "Recurring Deposit", RD: "Recurring Deposit", PIGMY: "Pigmy Deposit" }
export const depositTypeLabel = (t: unknown) => TYPE_LABELS[upper(t)] ?? (String(t ?? "").trim() || "Deposit")

/** "24", "24 + 15 days", "15 days" */
export function periodText(months: unknown, days: unknown): string {
  const m = Number(months) || 0
  const d = Number(days) || 0
  if (m && d) return `${m} + ${d} days`
  if (m) return String(m)
  if (d) return `${d} days`
  return ""
}

/** The particulars box, row by row as on the reference: [label, value, label, value]. */
export type P4BoxValue = { text: string; kind?: "date" | "amount" | "rate" | "photo"; value?: number | string | null }
export function particularsRows(p: P4Particulars): Array<[string, P4BoxValue, string, P4BoxValue]> {
  const t = (text: string): P4BoxValue => ({ text })
  const d = (iso: string | null): P4BoxValue => ({ text: iso ? ddmmyyyy(iso) : "", kind: "date", value: iso })
  const amt = (n: number | null): P4BoxValue => ({ text: "", kind: "amount", value: n })
  return [
    ["Type of Deposit", t(p.typeOfDeposit), "DUE ON", d(p.maturityDate)],
    ["Date of Opening:", d(p.openingDate), "PERIOD (MONTHS)", t(p.periodMonths)],
    ["Name and Address:", t(p.nameAndAddress), "FROM", d(p.fromDate)],
    ["Jointly with", t(p.jointlyWith), "To", d(p.maturityDate)],
    ["PHOTO", { text: "(Affix Photo)", kind: "photo" }, "Interest Rate in % p.a.", { text: "", kind: "rate", value: p.interestRate }],
    ["", t(""), "AMOUNT DEPOSITED (Rs. P.)", amt(p.amountDeposited)],
    ["PAYMENT INSTRUCTIONS:", t(p.paymentInstructions), "TOTAL INTEREST", amt(p.totalInterest)],
    ["E OR S/F OR S", t(p.eOrS), "MATURITY VALUE", amt(p.maturityValue)],
    ["", t(""), "Date of maturity", d(p.maturityDate)],
  ]
}

/** The nominee box: [label, value]. */
export function nomineeRows(p: P4Particulars): Array<[string, string]> {
  return [
    ["Name of Nominee", p.nomineeName],
    ["Relationship with Depositor", p.nomineeRelation],
    ["Address of Nominee", p.nomineeAddress],
    ["If Nominee is minor:", p.nomineeMinor],
    ["Date of birth of minor", p.nomineeDobIfMinor ? ddmmyyyy(p.nomineeDobIfMinor) : ""],
    ["Name and Address of Guardian", p.guardian],
  ]
}
