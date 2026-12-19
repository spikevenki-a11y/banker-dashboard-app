import type { PoolClient } from "pg"

/**
 * Savings interest for a period, from the account's end-of-day balances.
 * Used at account closure (Savings › Close Account) for interest up to the day
 * before the closure date.
 *
 * End-of-day balances are rebuilt backwards from the current balance using the
 * account's COMPLETED transactions, so an opening balance written without a
 * transaction row is still counted.
 *
 * Scheme settings honoured:
 *  - interest_calculation_method
 *      DAILY_BALANCE    Σ (each day's closing balance) × rate / 365 / 100
 *      MINIMUM_BALANCE  per month: lowest closing balance from the 10th to month end
 *                       × rate / 12 / 100 (part months pro-rated by days)
 *      MONTHLY_BALANCE  per month: average closing balance × rate / 12 / 100
 *                       (part months pro-rated by days)
 *  - minimum_balance_for_interest  a day (or month) below this earns nothing
 *  - interest_rounding             ROUND / NEAREST (nearest rupee), FLOOR, CEIL
 *  - minimum_interest_payable      a total below this is not paid
 */

export type SavingsInterestMethod = "DAILY_BALANCE" | "MINIMUM_BALANCE" | "MONTHLY_BALANCE"

export type SavingsInterestPeriod = {
  label: string // e.g. "Apr 2026"
  from: string
  to: string
  days: number
  /** Balance the month's interest was worked on (DAILY_BALANCE: the month's product) */
  basis: number
  interest: number // unrounded, 2 dp
}

export type SavingsInterestResult = {
  method: SavingsInterestMethod
  rate: number
  fromDate: string | null
  toDate: string | null
  days: number
  rawInterest: number // before rounding, 2 dp
  interest: number // payable amount
  rounding: string
  minBalanceForInterest: number
  minInterestPayable: number
  /** Set when the calculated amount was not paid (e.g. below the minimum payable) */
  note: string | null
  periods: SavingsInterestPeriod[]
}

const DAY_MS = 86_400_000
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

const toTime = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
const toYmd = (t: number) => new Date(t).toISOString().slice(0, 10)
const addDays = (ymd: string, n: number) => toYmd(toTime(ymd) + n * DAY_MS)
const daysInMonth = (ymd: string) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)).getUTCDate()

function applyRounding(amount: number, rounding: string): number {
  switch (String(rounding || "").toUpperCase()) {
    case "FLOOR":
      return Math.floor(amount + 1e-9)
    case "CEIL":
      return Math.ceil(amount - 1e-9)
    default: // ROUND, NEAREST, anything unset
      return Math.round(amount)
  }
}

export type SavingsInterestInput = {
  method: string | null
  rate: number
  rounding: string | null
  minBalanceForInterest: number
  minInterestPayable: number
  /** First day that earns interest (YYYY-MM-DD) */
  fromDate: string
  /** Last day that earns interest (YYYY-MM-DD), inclusive */
  toDate: string
  /** Balance now (all COMPLETED transactions applied) */
  currentBalance: number
  /** Net (credit − debit) of COMPLETED transactions per date, for dates ≥ fromDate */
  netByDate: Map<string, number>
}

/** Pure calculation (no database). */
export function calculateSavingsInterest(input: SavingsInterestInput): SavingsInterestResult {
  const method: SavingsInterestMethod =
    input.method === "MINIMUM_BALANCE" || input.method === "MONTHLY_BALANCE" ? input.method : "DAILY_BALANCE"
  const rounding = String(input.rounding || "ROUND").toUpperCase()
  const base: SavingsInterestResult = {
    method,
    rate: input.rate,
    fromDate: null,
    toDate: null,
    days: 0,
    rawInterest: 0,
    interest: 0,
    rounding,
    minBalanceForInterest: input.minBalanceForInterest,
    minInterestPayable: input.minInterestPayable,
    note: null,
    periods: [],
  }

  if (toTime(input.toDate) < toTime(input.fromDate)) {
    return { ...base, note: "No interest period: the account was opened (or last credited with interest) on or after the previous day." }
  }
  if (!(input.rate > 0)) return { ...base, fromDate: input.fromDate, toDate: input.toDate, note: "Interest rate is 0%." }

  // Closing balance of the day before fromDate = current − everything from fromDate on
  let movementsFromStart = 0
  for (const [d, net] of input.netByDate) if (d >= input.fromDate) movementsFromStart += net
  let balance = input.currentBalance - movementsFromStart

  // Walk the period day by day, grouped into calendar months
  type Month = { from: string; to: string; days: number; product: number; minFrom10: number | null; minAll: number }
  const months: Month[] = []
  let cur: Month | null = null
  let totalDays = 0
  for (let d = input.fromDate; d <= input.toDate; d = addDays(d, 1)) {
    balance = round2(balance + (input.netByDate.get(d) ?? 0))
    const eligible = balance > 0 && balance >= input.minBalanceForInterest ? balance : 0
    if (!cur || d.slice(0, 7) !== cur.from.slice(0, 7)) {
      cur = { from: d, to: d, days: 0, product: 0, minFrom10: null, minAll: Infinity }
      months.push(cur)
    }
    cur.to = d
    cur.days++
    cur.product += eligible
    cur.minAll = Math.min(cur.minAll, balance)
    if (+d.slice(8, 10) >= 10) cur.minFrom10 = cur.minFrom10 === null ? balance : Math.min(cur.minFrom10, balance)
    totalDays++
  }

  const periods: SavingsInterestPeriod[] = months.map((m) => {
    const label = `${MONTHS[+m.from.slice(5, 7) - 1]} ${m.from.slice(0, 4)}`
    const share = m.days / daysInMonth(m.from)
    let basis: number
    let interest: number
    if (method === "DAILY_BALANCE") {
      basis = m.product
      interest = (m.product * input.rate) / 36500
    } else if (method === "MINIMUM_BALANCE") {
      // Lowest balance from the 10th; a part month without the 10th uses its own lowest
      const low = m.minFrom10 ?? m.minAll
      basis = low > 0 && low >= input.minBalanceForInterest ? low : 0
      interest = ((basis * input.rate) / 1200) * share
    } else {
      // MONTHLY_BALANCE: average of the eligible daily balances (days below the minimum count as 0)
      basis = m.product / m.days
      interest = ((basis * input.rate) / 1200) * share
    }
    return { label, from: m.from, to: m.to, days: m.days, basis: round2(basis), interest: round2(interest) }
  })

  const rawInterest = round2(periods.reduce((s, p) => s + p.interest, 0))
  let interest = Math.max(0, applyRounding(rawInterest, rounding))
  let note: string | null = null
  if (interest > 0 && input.minInterestPayable > 0 && interest < input.minInterestPayable) {
    note = `Calculated interest is below the scheme's minimum payable of ₹${input.minInterestPayable.toFixed(2)}, so none is paid.`
    interest = 0
  }

  return { ...base, fromDate: input.fromDate, toDate: input.toDate, days: totalDays, rawInterest, interest, note, periods }
}

/**
 * Interest due on a savings account up to the day before `closureDate`, read from the
 * database. The period starts the day after interest was last credited (the account's
 * last_interest_calculated_date or the value date of its latest COMPLETED INTEREST transaction), or on
 * the opening date.
 */
export async function calculateSavingsClosureInterest(
  client: PoolClient,
  accountNumber: string,
  branchId: string | number,
  closureDate: string
): Promise<SavingsInterestResult> {
  const { rows: [acc] } = await client.query(
    `SELECT to_char(sa.opening_date, 'YYYY-MM-DD') AS opening_date,
            to_char(GREATEST(sa.last_interest_calculated_date,
                             -- value_date = the date interest was credited up to (interest
                             -- posted for a period carries the period end; closure interest
                             -- carries its own date, same as transaction_date)
                             (SELECT MAX(COALESCE(t.value_date, t.transaction_date)) FROM savings_transactions t
                               WHERE t.account_number = sa.account_number AND t.branch_id = sa.branch_id
                                 AND t.transaction_type = 'INTEREST' AND t.status = 'COMPLETED')),
                    'YYYY-MM-DD') AS last_interest_date,
            sa.available_balance,
            COALESCE(NULLIF(sa.interest_rate, 0), ss.interest_rate, 0) AS rate,
            ss.interest_calculation_method, ss.interest_rounding,
            COALESCE(ss.minimum_balance_for_interest, 0) AS min_balance_for_interest,
            COALESCE(ss.minimum_interest_payable, 0) AS min_interest_payable
       FROM savings_accounts sa
       JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id AND ss.branch_id = sa.branch_id
      WHERE sa.account_number = $1 AND sa.branch_id = $2`,
    [accountNumber, branchId]
  )
  if (!acc) throw new Error("Account not found")

  const closure = String(closureDate).slice(0, 10)
  const fromDate = acc.last_interest_date ? addDays(acc.last_interest_date, 1) : acc.opening_date
  const toDate = addDays(closure, -1)

  const { rows } = await client.query(
    `SELECT to_char(transaction_date, 'YYYY-MM-DD') AS d,
            SUM(COALESCE(credit_amount, 0) - COALESCE(debit_amount, 0)) AS net
       FROM savings_transactions
      WHERE account_number = $1 AND branch_id = $2 AND status = 'COMPLETED'
        AND transaction_date >= $3::date
      GROUP BY 1`,
    [accountNumber, branchId, fromDate]
  )

  return calculateSavingsInterest({
    method: acc.interest_calculation_method,
    rate: Number(acc.rate) || 0,
    rounding: acc.interest_rounding,
    minBalanceForInterest: Number(acc.min_balance_for_interest) || 0,
    minInterestPayable: Number(acc.min_interest_payable) || 0,
    fromDate,
    toDate,
    currentBalance: Number(acc.available_balance) || 0,
    netByDate: new Map(rows.map((r) => [r.d, Number(r.net) || 0])),
  })
}
