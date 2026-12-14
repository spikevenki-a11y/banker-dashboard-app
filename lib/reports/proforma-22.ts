/**
 * Monthly Interest Payment Register – Fixed Deposits (Proforma 22).
 *
 * What counts as a monthly FD interest payment (from the existing workflows, nothing new):
 *  - a deposit_transactions row of type INTEREST_PAYOUT — written only by the Interest Payment
 *    screen (/api/deposits/interest-payment). Maturity and premature-closure interest are paid
 *    inside the CLOSURE transaction, and Day End accrual is not a payment, so neither is here;
 *  - passed in Verify Vouchers (status COMPLETED). Pending vouchers are not posted, and a
 *    rejected voucher is the system's reversal (it restores the interest due), so both are out;
 *  - on a deposit whose scheme pays interest monthly (deposit_schemes.interest_frequency
 *    MONTHLY, or ON_MONTHLY as older schemes store it). Payouts on quarterly / yearly schemes
 *    are interest payments too, but not monthly ones, so they are left out and counted.
 *
 * One block per deposit (name, credit to, savings account, F.D. No., date of transfer,
 * maturity date) with its payments in the period, as on the reference; the register ends
 * with the Total Interest Paid. Amounts are worked in paise.
 */

export const MONTHLY_FREQUENCIES = ["MONTHLY", "ON_MONTHLY"] as const
export const isMonthlyFrequency = (f: unknown) => (MONTHLY_FREQUENCIES as readonly string[]).includes(String(f ?? "").trim().toUpperCase())

export type P22PaymentRow = {
  id: string
  accountNo: string
  date: string // YYYY-MM-DD
  amount: number
  voucherType: string // CASH / TRANSFER
  voucherNo: string
  initials: string
  /** Savings accounts the same voucher credited ("Interest Payment credit from Deposit A/c …") */
  savingsAccounts: string[]
  /** Interest-payable GL debit for this deposit in the same voucher (reconciliation) */
  glAmount: number | null
  /** Posting order within a date */
  seq: number
}

export type P22AccountInfo = {
  accountNo: string
  depositorName: string
  membershipNo: string
  schemeId: string
  schemeName: string
  maturityDate: string | null
  /** First passed interest payment of this deposit credited to a savings account, up to the To date */
  firstTransferDate: string | null
}

export type P22Payment = { id: string; date: string; amount: number; initials: string; voucherNo: string }

export type P22Account = P22AccountInfo & {
  creditTo: string
  savingsAccountNo: string
  payments: P22Payment[]
  total: number
}

export type P22Register = {
  accounts: P22Account[]
  totalInterestPaid: number
  paymentCount: number
  /** Total of the matching interest-payable GL debits (equal to the total when reconciled) */
  glTotal: number
  reconciled: boolean
  notes: string[]
}

export type P22Excluded = { pending: number; rejected: number; otherFrequency: number; otherFrequencyAmount: number }

const toPaise = (n: unknown) => Math.round((Number(n) || 0) * 100)
const rupees = (p: number) => p / 100
const inr = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** "Savings Account", "Cash", or both, from how the payments were made. */
export function creditToText(rows: Pick<P22PaymentRow, "voucherType" | "savingsAccounts">[]): string {
  const sb = rows.some((r) => r.savingsAccounts.length > 0)
  const other = rows.some((r) => r.savingsAccounts.length === 0)
  if (sb && !other) return "Savings Account"
  const cash = rows.filter((r) => r.savingsAccounts.length === 0).every((r) => String(r.voucherType).toUpperCase() === "CASH")
  const rest = cash ? "Cash" : "Transfer"
  return sb ? `Savings Account / ${rest}` : rest
}

export function buildRegister(rows: P22PaymentRow[], info: P22AccountInfo[], excluded?: P22Excluded): P22Register {
  // One entry per transaction, even if a join repeated it
  const seen = new Set<string>()
  const unique = rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
  const byAccount = new Map<string, P22PaymentRow[]>()
  for (const r of unique) byAccount.set(r.accountNo, [...(byAccount.get(r.accountNo) ?? []), r])
  const infoOf = new Map(info.map((i) => [i.accountNo, i]))

  const accounts: P22Account[] = []
  for (const [acct, list] of byAccount) {
    const i = infoOf.get(acct)
    if (!i) continue
    list.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)
    const sbs = [...new Set(list.flatMap((r) => r.savingsAccounts))]
    const totalP = list.reduce((s, r) => s + toPaise(r.amount), 0)
    accounts.push({
      ...i,
      creditTo: creditToText(list),
      savingsAccountNo: sbs.join(", "),
      payments: list.map((r) => ({ id: r.id, date: r.date, amount: rupees(toPaise(r.amount)), initials: r.initials, voucherNo: r.voucherNo })),
      total: rupees(totalP),
    })
  }
  // Scheme, then the order the deposits were first paid, then F.D. No.
  accounts.sort(
    (a, b) =>
      a.schemeName.localeCompare(b.schemeName) ||
      a.payments[0].date.localeCompare(b.payments[0].date) ||
      (a.accountNo.length - b.accountNo.length || a.accountNo.localeCompare(b.accountNo))
  )

  const counted = new Set(accounts.flatMap((a) => a.payments.map((p) => p.id)))
  const countedRows = unique.filter((r) => counted.has(r.id))
  const totalP = countedRows.reduce((s, r) => s + toPaise(r.amount), 0)
  const glP = countedRows.reduce((s, r) => s + toPaise(r.glAmount ?? 0), 0)
  const glMissing = countedRows.filter((r) => r.glAmount == null || toPaise(r.glAmount) !== toPaise(r.amount))

  const notes: string[] = []
  if (glMissing.length) {
    notes.push(
      `${glMissing.length} payment${glMissing.length === 1 ? " does" : "s do"} not match the Interest Payable ledger entry of the same voucher ` +
        `(register ${inr(totalP)}, ledger ${inr(glP)}): ${glMissing.slice(0, 5).map((r) => `A/c ${r.accountNo} on ${r.date.split("-").reverse().join("-")}`).join("; ")}.`
    )
  }
  if (excluded) {
    const left = [
      excluded.pending && `${excluded.pending} pending (not yet verified)`,
      excluded.rejected && `${excluded.rejected} rejected`,
    ].filter(Boolean)
    if (left.length) notes.push(`${left.join(" and ")} monthly interest payment${excluded.pending + excluded.rejected === 1 ? " is" : "s are"} dated in this period and not included.`)
    if (excluded.otherFrequency) {
      notes.push(
        `${excluded.otherFrequency} passed interest payment${excluded.otherFrequency === 1 ? "" : "s"} of ${inr(toPaise(excluded.otherFrequencyAmount))} ` +
          `in this period ${excluded.otherFrequency === 1 ? "was" : "were"} made on deposits whose scheme does not pay interest monthly, so ${excluded.otherFrequency === 1 ? "it is" : "they are"} not in this register.`
      )
    }
  }

  return {
    accounts,
    totalInterestPaid: rupees(totalP),
    paymentCount: countedRows.length,
    glTotal: rupees(glP),
    reconciled: glMissing.length === 0,
    notes,
  }
}

/** The three-row box of one deposit: [label, value, label, value]; value kinds for alignment and Excel. */
export type P22BoxValue = { text: string; kind?: "date" | "number-text" }
export function boxRows(a: P22Account): Array<[string, P22BoxValue, string, P22BoxValue]> {
  const d = (iso: string | null): P22BoxValue => ({ text: iso ? iso.split("-").reverse().join("-") : "", kind: "date" })
  return [
    ["Name of Depositor:", { text: a.depositorName }, "Credit to:", { text: a.creditTo }],
    ["Savings Account No.", { text: a.savingsAccountNo, kind: "number-text" }, "F.D. No.", { text: a.accountNo, kind: "number-text" }],
    ["Date of Transfer:", d(a.firstTransferDate), "Maturity Date:", d(a.maturityDate)],
  ]
}
