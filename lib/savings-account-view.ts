// Savings → View / Modify Account (KAN-257): display and validation rules.
// Pure functions (no DB, no Next APIs), shared by app/savings/view_account/page.tsx,
// components/savings-transactions-table.tsx and PUT /api/savings/account-details.

import { toPaise } from "@/lib/money"

type Amount = string | number | null | undefined

export type SavingsBalances = {
  available_balance?: Amount
  clear_balance?: Amount
  unclear_balance?: Amount
}

/** savings_accounts.account_status is mixed case in the data (CLOSED / Closed). */
export function isClosedSavingsStatus(status: unknown): boolean {
  return String(status ?? "").trim().toUpperCase() === "CLOSED"
}

/** True when any of the account's balances is not exactly zero (an overdrawn one counts too). */
export function hasSavingsBalance(b: SavingsBalances): boolean {
  return [b.available_balance, b.clear_balance, b.unclear_balance].some((v) => toPaise(v) !== 0)
}

export const CLOSE_WITH_BALANCE_MESSAGE =
  "This account still has a balance, so it cannot be set to Closed. Use Savings → Close Account to pay out the balance and close it."

/**
 * Error when a status change would close an account that still has a balance, else null.
 * An account that is already closed can still have its other details saved.
 */
export function savingsCloseError(
  currentStatus: unknown,
  newStatus: unknown,
  balances: SavingsBalances
): string | null {
  if (!isClosedSavingsStatus(newStatus) || isClosedSavingsStatus(currentStatus)) return null
  return hasSavingsBalance(balances) ? CLOSE_WITH_BALANCE_MESSAGE : null
}

/** "DAILY_BALANCE" → "Daily Balance"; blank → "". */
export function codeLabel(code: unknown): string {
  return String(code ?? "")
    .trim()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ")
}

/** Description of a transaction: its narration, else its type ("TRANSFER_IN" → "Transfer In"). */
export function savingsTxnDescription(t: { narration?: string | null; transaction_type?: string | null }): string {
  return String(t.narration ?? "").trim() || codeLabel(t.transaction_type)
}
