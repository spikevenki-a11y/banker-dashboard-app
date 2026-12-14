/**
 * Savings Account Ledger (Proforma 3): the ledger of one savings account for a period.
 *
 * Pure calculation (no database); app/api/reports/savings/proforma-3 supplies the records.
 *
 * Which transactions: only savings_transactions with status COMPLETED, i.e. vouchers passed in
 * FAS › Verify Vouchers. PENDING (awaiting verification) and REJECTED rows never count; the
 * application writes no other status, and a rejected entry leaves no contra row, so nothing
 * is counted twice.
 *
 * Balances: the existing accounting rule of the savings interest engine (lib/savings-interest,
 * lib/savings-interest-run): the account's balance is savings_accounts.available_balance with
 * every COMPLETED transaction applied, so the balance at the end of any earlier day is that
 * balance less the COMPLETED movements dated after it. An opening balance brought in without a
 * transaction row (ported accounts) is therefore still carried forward. Within the period
 * each line's balance is the previous balance plus its credit less its debit, so
 *   Closing = Opening + Deposited + Interest − Withdrawn
 * holds exactly (worked in paise).
 *
 * Columns: credits go to Amount Deposited (4), except interest credited (transaction type
 * INTEREST), which goes to Interest (8) only, so it is counted once; debits go to Amount
 * withdrawn (3).
 *
 * Monthly minimum balance (7): the scheme engine's minimum-balance rule (MINIMUM_BALANCE in
 * lib/savings-interest): the lowest end-of-day balance from the 10th to the end of the month;
 * a part month without the 10th uses its own lowest. Only days on which the account was open
 * within the period count. It is shown on the month's last line, remark "Minimum balance for
 * Mon-YYYY"; a month without a line gets a balance line on its last day in the period.
 *
 * Data checks (notes, shown on screen): a stored balance lower than the passed transactions add
 * up to (balances then come out lower, even negative), a balance brought in without any
 * transaction (ported), stored running balances that differ from the history, and transactions
 * dated before the recorded opening date. The ledger never alters stored data to hide them.
 */

export type P3Txn = {
  id: string
  date: string // YYYY-MM-DD (transaction_date)
  type: string // transaction_type: DEPOSIT, WITHDRAWAL, INTEREST, CLOSURE …
  voucherType: string // CASH / TRANSFER
  credit: number
  debit: number
  instrumentType?: string | null
  instrumentNo?: string | null
  /** Initials of the officer who passed the voucher */
  initials: string
  /** savings_transactions.running_balance as stored (only compared, never used for the balance) */
  storedBalance?: number | null
}

export type P3LineKind = "opening" | "txn" | "month"

export type P3Line = {
  kind: P3LineKind
  date: string
  particulars: string
  withdrawn: number | null
  deposited: number | null
  balance: number
  initials: string
  monthlyMin: number | null
  interest: number | null
  remarks: string
}

export type P3Month = { month: string; label: string; minimum: number }

export type P3Ledger = {
  lines: P3Line[]
  opening: number
  totalWithdrawn: number
  totalDeposited: number
  totalInterest: number
  closing: number
  months: P3Month[]
  /** Closing = Opening + Deposited + Interest − Withdrawn, to the paisa */
  reconciled: boolean
  /** Completed transactions in the period */
  txnCount: number
  /** Where the stored records do not agree with each other (shown on screen, not printed) */
  notes: string[]
}

export type P3LedgerInput = {
  /** savings_accounts.available_balance (all COMPLETED transactions applied) */
  currentBalance: number
  /** COMPLETED transactions dated on or after `from` (later ones too), in posting order */
  txns: P3Txn[]
  from: string
  to: string
  openingDate: string | null
  closedDate: string | null
  /** Net (credit − debit) of the COMPLETED transactions dated before `from`; enables the data checks */
  netBeforeFrom?: number
  /** Date of the account's first COMPLETED transaction (any date) */
  firstTxnDate?: string | null
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const DAY_MS = 86_400_000

export const toPaise = (n: unknown) => Math.round((Number(n) || 0) * 100)
const rupees = (p: number) => p / 100
const toTime = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
const toYmd = (t: number) => new Date(t).toISOString().slice(0, 10)
export const addDays = (ymd: string, n: number) => toYmd(toTime(ymd) + n * DAY_MS)
const inr = (p: number) =>
  `₹${(Math.abs(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const ddmmyyyy = (ymd: string) => ymd.split("-").reverse().join("-")

/** "Nov-2026" */
export const monthLabel = (ymd: string) => `${MONTHS[+ymd.slice(5, 7) - 1]}-${ymd.slice(0, 4)}`

export const isInterest = (t: Pick<P3Txn, "type">) => String(t.type || "").toUpperCase() === "INTEREST"

/**
 * Column 2 as kept in a ledger: "By …" for a credit, "To …" for a debit; Cash or Transfer
 * from the voucher type, the instrument when one is recorded, "By Interest" for interest.
 */
export function particularsOf(t: P3Txn): string {
  const credit = toPaise(t.credit) > 0
  const dir = credit ? "By" : "To"
  if (isInterest(t) && credit) return "By Interest"
  const inst = String(t.instrumentType ?? "").trim()
  const instNo = String(t.instrumentNo ?? "").trim()
  if (inst && instNo) {
    const name = inst.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
    return `${dir} ${name} No. ${instNo}`
  }
  const v = String(t.voucherType || "").trim().toUpperCase()
  const mode = v === "CASH" ? "Cash" : v === "TRANSFER" || !v ? "Transfer" : v[0] + v.slice(1).toLowerCase()
  return `${dir} ${mode}`
}

/** Column 9 for a transaction (the account's closure is noted). */
export function remarkOf(t: P3Txn): string {
  return String(t.type || "").toUpperCase() === "CLOSURE" ? "Account Closed" : ""
}

/** The ledger for the period. */
export function buildLedger(input: P3LedgerInput): P3Ledger {
  const { from, to } = input
  // Opening balance = current balance less every COMPLETED movement dated on/after From
  let movedSinceFrom = 0
  for (const t of input.txns) if (t.date >= from) movedSinceFrom += toPaise(t.credit) - toPaise(t.debit)
  const openingP = toPaise(input.currentBalance) - movedSinceFrom

  const inPeriod = input.txns.filter((t) => t.date >= from && t.date <= to)
  const lines: P3Line[] = [
    {
      kind: "opening",
      date: from,
      particulars: "Opening Balance",
      withdrawn: null,
      deposited: null,
      balance: rupees(openingP),
      initials: "",
      monthlyMin: null,
      interest: null,
      remarks: "",
    },
  ]

  // Net movement per day, for the end-of-day balances behind column 7
  const netByDay = new Map<string, number>()
  let balP = openingP
  let wP = 0
  let dP = 0
  let iP = 0
  let storedMismatch = 0
  for (const t of inPeriod) {
    const c = toPaise(t.credit)
    const db = toPaise(t.debit)
    balP += c - db
    if (t.storedBalance != null && toPaise(t.storedBalance) !== balP) storedMismatch++
    netByDay.set(t.date, (netByDay.get(t.date) ?? 0) + c - db)
    const interest = isInterest(t) && c > 0
    if (interest) iP += c
    else dP += c
    wP += db
    lines.push({
      kind: "txn",
      date: t.date,
      particulars: particularsOf(t),
      withdrawn: db > 0 ? rupees(db) : null,
      deposited: c > 0 && !interest ? rupees(c) : null,
      balance: rupees(balP),
      initials: t.initials || "",
      monthlyMin: null,
      interest: interest ? rupees(c) : null,
      remarks: remarkOf(t),
    })
  }
  const closingP = balP

  // Monthly minimum balance over the days the account was open in the period
  // The account operated from its recorded opening date, or its first passed transaction if earlier
  const opened = [input.openingDate, input.firstTxnDate, inPeriod[0]?.date].filter((x): x is string => !!x).sort()[0] ?? null
  const start = opened && opened > from ? opened : from
  const end = input.closedDate && input.closedDate < to ? input.closedDate : to
  const months: Array<P3Month & { last: string; lastBalance: number }> = []
  if (start <= end) {
    let b = openingP
    for (const [d, net] of netByDay) if (d < start) b += net
    type M = { month: string; from10: number | null; all: number; last: string; lastBalance: number }
    let cur: M | null = null
    const acc: M[] = []
    for (let d = start; d <= end; d = addDays(d, 1)) {
      b += netByDay.get(d) ?? 0
      if (!cur || cur.month !== d.slice(0, 7)) {
        cur = { month: d.slice(0, 7), from10: null, all: Infinity, last: d, lastBalance: b }
        acc.push(cur)
      }
      cur.all = Math.min(cur.all, b)
      if (+d.slice(8, 10) >= 10) cur.from10 = cur.from10 === null ? b : Math.min(cur.from10, b)
      cur.last = d
      cur.lastBalance = b
    }
    for (const m of acc) {
      months.push({
        month: m.month,
        label: monthLabel(`${m.month}-01`),
        minimum: rupees(m.from10 ?? m.all),
        last: m.last,
        lastBalance: rupees(m.lastBalance),
      })
    }
  }

  // Shown on the month's last line; a month without a line gets a balance line
  for (const m of months) {
    let idx = -1
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].date.slice(0, 7) === m.month) {
        idx = i
        break
      }
    }
    const remark = `Minimum balance for ${m.label}`
    if (idx >= 0) {
      const l = lines[idx]
      l.monthlyMin = m.minimum
      l.remarks = l.remarks ? `${l.remarks}; ${remark}` : remark
    } else {
      const line: P3Line = {
        kind: "month",
        date: m.last,
        particulars: "Balance",
        withdrawn: null,
        deposited: null,
        balance: m.lastBalance,
        initials: "",
        monthlyMin: m.minimum,
        interest: null,
        remarks: remark,
      }
      let at = lines.length
      while (at > 0 && lines[at - 1].date > m.last) at--
      lines.splice(at, 0, line)
    }
  }

  // Data checks: the account's stored balance against its own transaction history
  const notes: string[] = []
  if (input.netBeforeFrom !== undefined) {
    // Balance not explained by any passed transaction (an opening / ported balance when positive)
    const broughtInP = openingP - toPaise(input.netBeforeFrom)
    if (broughtInP < 0) {
      notes.push(
        `The account's stored balance is ${inr(broughtInP)} less than its passed transactions add up to, so the balances in this ` +
          `ledger are ${inr(broughtInP)} lower than the transactions alone would give${openingP < 0 ? " (the opening balance is negative)" : ""}. ` +
          `Please have the account's balance reconciled.`
      )
    } else if (broughtInP > 0 && (input.firstTxnDate || inPeriod.length)) {
      notes.push(`${inr(broughtInP)} of the balance was brought in without a transaction (an opening or ported balance); it is included in the balances.`)
    } else if (broughtInP > 0) {
      notes.push(`The account has no passed transactions; its balance of ${inr(broughtInP)} was brought in without a transaction (an opening or ported balance).`)
    }
  }
  if (storedMismatch) {
    notes.push(
      `${storedMismatch} passed transaction${storedMismatch === 1 ? " carries a stored running balance" : "s carry stored running balances"} ` +
        `different from the balance worked out from the history; this ledger shows the balance worked out from the history.`
    )
  }
  if (input.openingDate && input.firstTxnDate && input.firstTxnDate < input.openingDate) {
    notes.push(`Passed transactions are dated from ${ddmmyyyy(input.firstTxnDate)}, before the account's recorded opening date ${ddmmyyyy(input.openingDate)}.`)
  }

  return {
    lines,
    opening: rupees(openingP),
    totalWithdrawn: rupees(wP),
    totalDeposited: rupees(dP),
    totalInterest: rupees(iP),
    closing: rupees(closingP),
    months: months.map(({ month, label, minimum }) => ({ month, label, minimum })),
    reconciled: openingP + dP + iP - wP === closingP,
    txnCount: inPeriod.length,
    notes,
  }
}

// ── Particulars of the account ───────────────────────────────────────────────

export type P3Particulars = {
  accountNo: string
  membershipNo: string
  schemeName: string
  name: string
  occupation: string
  address: string
  telephone: string
  pan: string
  nomineeName: string
  nomineeRelation: string
  /** The account holder's date of birth when a minor on the To date */
  dobIfMinor: string | null
  guardian: string
  operationalInstructions: string
  standingInstructions: string
  authorisedInitials: string
  registerSerialNo: string
  lastOperation: string | null
  openingDate: string | null
  closedDate: string | null
  status: string
  photoId: string | null
  photoDataUrl?: string
}

/** Operation type as the savings screens label it. */
export const OPERATION_LABELS: Record<string, string> = {
  SINGLE: "Single",
  EITHER_SURVIVOR: "Either or Survivor",
  JOINT_HOLDER: "Joint holder",
  JOINT_MINOR: "Joint (Minor)",
  FORMER_SURVIVOR: "Former or Survivor",
  LATTER_SURVIVOR: "Latter or Survivor",
}
export const operationLabel = (v: unknown) => {
  const k = String(v ?? "").trim().toUpperCase()
  return OPERATION_LABELS[k] ?? (k ? k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, " ") : "")
}

/** The particulars box, row by row as on the reference: [label, value, label, value]. */
export function particularsRows(p: P3Particulars): Array<[string, string, string, string]> {
  const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "")
  return [
    ["Account No.:", p.accountNo, "Photo", ""],
    ["Membership No.:", p.membershipNo, "", ""],
    ["Name:", p.name, "", ""],
    ["Occupation", p.occupation, "Name of the Nominee", p.nomineeName],
    ["Address:", p.address, "Relationship with the depositor", p.nomineeRelation],
    ["Telephone No.", p.telephone, "Date of Birth, if minor", dmy(p.dobIfMinor)],
    ["", "", "Name and address of guardian, in case of minor", p.guardian],
    ["Income Tax Permanent Account No. (PAN)", p.pan, "Operational Instructions:", p.operationalInstructions],
    ["Standing Instructions:", p.standingInstructions, "Initials of authorised person/s:", p.authorisedInitials],
    ["Register Serial No.:", p.registerSerialNo, "Last day of Operation:", dmy(p.lastOperation)],
  ]
}
