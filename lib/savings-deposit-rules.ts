// Savings → Deposit (KAN-260): the checks a deposit must pass before it is saved.
// Pure functions (no DB, no Next APIs), shared by app/savings/deposit/page.tsx and
// POST /api/savings/transactions so the screen and the server apply the same rules.
// All amounts are integer paise (lib/money.ts).

import { formatMoney, parseAmountInput, toPaise, toRupees, ZERO_PAISE, type Paise } from "@/lib/money"
import { validatePan } from "@/lib/member-profile-validation"
import { rupeesInWords } from "@/lib/print/day-book"

/**
 * PAN is needed when the member's CASH deposits on one business date — savings and
 * FD/RD accounts in the branch, this deposit included — come to MORE than ₹10,00,000.
 */
export const PAN_DAILY_CASH_THRESHOLD = 100_000_000 as Paise // ₹10,00,000.00

/** The same deposit (account, amount, maker, business date) again within this many seconds is refused. */
export const DUPLICATE_DEPOSIT_WINDOW_SECONDS = 60

export type DepositVoucherType = "CASH" | "TRANSFER"

/** A scheme's deposit limits in paise; 0 = no limit. */
export type DepositLimits = {
  minimum: Paise
  maximum: Paise
  /** Largest single CASH deposit (savings_schemes.max_cash_deposit_per_txn) */
  maxCashPerTxn: Paise
}

/** Scheme row (pg NUMERIC strings, numbers or null) → limits. A missing or negative value means no limit. */
export function depositLimitsOf(row: {
  minimum_deposit?: string | number | null
  maximum_deposit?: string | number | null
  max_cash_deposit_per_txn?: string | number | null
}): DepositLimits {
  const p = (v: string | number | null | undefined): Paise => {
    try {
      const x = toPaise(v)
      return x > 0 ? x : ZERO_PAISE
    } catch {
      return ZERO_PAISE
    }
  }
  return {
    minimum: p(row.minimum_deposit),
    maximum: p(row.maximum_deposit),
    maxCashPerTxn: p(row.max_cash_deposit_per_txn),
  }
}

export type AmountCheck = { ok: true; amount: Paise } | { ok: false; error: string }

/**
 * Checks the amount typed for a deposit: not blank, a number with at most 2 decimals,
 * more than zero, within the scheme's minimum / maximum, and — for cash — within the
 * scheme's cash limit per transaction. The limit itself is allowed (≤, not <).
 * `voucherType` may be empty while the user has not picked one; the cash limit is then
 * not applied yet (the server always has the type).
 */
export function checkDepositAmount(
  raw: unknown,
  voucherType: DepositVoucherType | "" | null | undefined,
  limits: DepositLimits
): AmountCheck {
  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    return { ok: false, error: "Enter the deposit amount." }
  }
  const amount = parseAmountInput(typeof raw === "string" ? raw.trim() : raw)
  if (amount === null) return { ok: false, error: "Enter a valid amount, with up to 2 decimal places." }
  if (amount < 0) return { ok: false, error: "Deposit amount cannot be negative." }
  if (amount === 0) return { ok: false, error: "Deposit amount must be more than ₹0.00." }
  if (limits.minimum > 0 && amount < limits.minimum) {
    return { ok: false, error: `Minimum deposit for this scheme is ${formatMoney(limits.minimum)}.` }
  }
  if (limits.maximum > 0 && amount > limits.maximum) {
    return { ok: false, error: `Maximum deposit for this scheme is ${formatMoney(limits.maximum)}.` }
  }
  if (voucherType === "CASH" && limits.maxCashPerTxn > 0 && amount > limits.maxCashPerTxn) {
    return {
      ok: false,
      error: `Cash deposit limit for this scheme is ${formatMoney(limits.maxCashPerTxn)} per transaction.`,
    }
  }
  return { ok: true, amount }
}

/**
 * Whether this deposit needs the member's PAN: cash only, when the member's cash
 * deposits already made on the business date plus this one are more than ₹10,00,000.
 */
export function isPanRequiredForDeposit(
  voucherType: DepositVoucherType | "" | null | undefined,
  cashDepositedToday: Paise,
  amount: Paise
): boolean {
  if (voucherType !== "CASH") return false
  return cashDepositedToday + amount > PAN_DAILY_CASH_THRESHOLD
}

/** PAN as stored: no spaces, upper case. */
export function normalizePan(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, "").toUpperCase()
}

/**
 * Error for a PAN typed on the deposit screen, or null when valid. Required here
 * (the deposit is blocked without it); the format rules are the member form's
 * (validatePan), including the 5th character against the holder's name.
 */
export function depositPanError(value: unknown, holderName?: string | null): string | null {
  const pan = normalizePan(value)
  if (!pan) return "PAN is required: the member's cash deposits today will be more than ₹10,00,000.00."
  return validatePan(pan, holderName)
}

/** "XXXXXX234F" — the app's PAN mask (same as the Report Bot). */
export function maskPanNo(value: unknown): string {
  const pan = normalizePan(value)
  return pan ? `XXXXXX${pan.slice(-4)}` : ""
}

/** Amount in words, Indian system, with paise: 105680.50 → "Rupees One lakh, five thousand, six hundred and eighty and fifty paise Only". */
export function depositAmountInWords(amount: Paise): string {
  return rupeesInWords(toRupees(amount))
}
