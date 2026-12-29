import { add, sub, type Paise } from "@/lib/money"

// Rules for Settings → Porting Utilities → Update Running Balance. Pure (no database),
// so the page can use the module list and the tests can check the calculation.
//
//   • Counted:  verified vouchers only. Pending and rejected rows are never changed:
//               verifying a savings / deposit voucher copies its running_balance into the
//               account balance, so a pending row's value must stay as it was posted.
//   • Opening:  the running balance of the account's last counted row before From Date.
//               With none, the first counted row's stored balance less its own movement,
//               which keeps an opening balance that was ported without a transaction.
//   • Each row: previous balance + its movement, in transaction order.

export type RunningBalanceModule = {
  id: string
  label: string
  /** Tables and account column are fixed here, never taken from the request */
  table: string
  /** The module's accounts (same account column); only their transactions are recalculated */
  accountsTable: string
  accountColumn: "account_number" | "accountnumber"
  /** Side that increases the balance, as the module's posting route applies it */
  increasesOn: "CREDIT" | "DEBIT"
  /** Transaction types that do not move the balance (interest paid out of a deposit) */
  neutralTypes?: readonly string[]
  /** How a row is known to be verified: its own status, or its voucher's status found by … */
  verifiedBy: "ROW_STATUS" | "GL_BATCH_ID" | "REFERENCE_NO" | "VOUCHER_NO"
}

export const RUNNING_BALANCE_MODULES: readonly RunningBalanceModule[] = [
  { id: "savings", label: "Savings", table: "savings_transactions", accountsTable: "savings_accounts", accountColumn: "account_number", increasesOn: "CREDIT", verifiedBy: "ROW_STATUS" },
  { id: "deposits", label: "Deposits", table: "deposit_transactions", accountsTable: "deposit_account", accountColumn: "accountnumber", increasesOn: "CREDIT", neutralTypes: ["INTEREST_PAYOUT"], verifiedBy: "ROW_STATUS" },
  { id: "income", label: "Income", table: "income_transactions", accountsTable: "income_accounts", accountColumn: "account_number", increasesOn: "CREDIT", verifiedBy: "VOUCHER_NO" },
  { id: "expenses", label: "Expenses", table: "expense_transactions", accountsTable: "expense_accounts", accountColumn: "account_number", increasesOn: "DEBIT", verifiedBy: "GL_BATCH_ID" },
  { id: "other-assets", label: "Other Assets", table: "other_assets_transactions", accountsTable: "other_assets_master", accountColumn: "account_number", increasesOn: "DEBIT", verifiedBy: "REFERENCE_NO" },
  { id: "other-liabilities", label: "Other Liabilities", table: "other_liabilities_transactions", accountsTable: "other_liabilities_master", accountColumn: "account_number", increasesOn: "CREDIT", verifiedBy: "REFERENCE_NO" },
  { id: "grants-and-subsidies", label: "Grants & Subsidies", table: "grands_and_subsidies_transactions", accountsTable: "grands_and_subsidies_master", accountColumn: "account_number", increasesOn: "CREDIT", verifiedBy: "REFERENCE_NO" },
  { id: "reserve-and-fund", label: "Reserve & Fund", table: "reserve_and_fund_transactions", accountsTable: "reserve_and_fund_master", accountColumn: "account_number", increasesOn: "CREDIT", verifiedBy: "REFERENCE_NO" },
  { id: "provisions", label: "Provisions", table: "provisions_transactions", accountsTable: "provisions_master", accountColumn: "account_number", increasesOn: "CREDIT", verifiedBy: "REFERENCE_NO" },
  { id: "sundry-creditors", label: "Sundry Creditors", table: "sundry_creditor_transactions", accountsTable: "sundry_creditors", accountColumn: "account_number", increasesOn: "CREDIT", verifiedBy: "GL_BATCH_ID" },
  { id: "sundry-debtors", label: "Sundry Debtors", table: "sundry_debitors_transactions", accountsTable: "sundry_debitors", accountColumn: "account_number", increasesOn: "DEBIT", verifiedBy: "GL_BATCH_ID" },
]

export const findRunningBalanceModule = (id: unknown) => RUNNING_BALANCE_MODULES.find((m) => m.id === id)

/** A verified transaction in the date range */
export type RunningBalanceTxn = {
  id: string
  branchId: string
  accountNumber: string
  date: string // YYYY-MM-DD
  type: string | null
  debit: Paise
  credit: Paise
  stored: Paise | null
}

export type RunningBalanceRow = RunningBalanceTxn & {
  opening: Paise // the account's balance carried into the range
  calculated: Paise
  changed: boolean
}

export const accountKey = (branchId: string, accountNumber: string) => `${branchId}:${accountNumber}`

/** How much a transaction moves its account's balance */
export function movementOf(module: RunningBalanceModule, t: Pick<RunningBalanceTxn, "type" | "debit" | "credit">): Paise {
  if (module.neutralTypes?.includes(String(t.type ?? "").trim().toUpperCase())) return sub(t.debit, t.debit)
  return module.increasesOn === "CREDIT" ? sub(t.credit, t.debit) : sub(t.debit, t.credit)
}

/**
 * Recalculates every row. `txns` must be in transaction order within each account;
 * `openings` holds the balance before From Date by accountKey, where one exists.
 */
export function calculateRunningBalances(
  module: RunningBalanceModule,
  txns: RunningBalanceTxn[],
  openings: ReadonlyMap<string, Paise>
): RunningBalanceRow[] {
  const state = new Map<string, { opening: Paise; balance: Paise }>()
  return txns.map((t) => {
    const key = accountKey(t.branchId, t.accountNumber)
    const movement = movementOf(module, t)
    let s = state.get(key)
    if (!s) {
      const opening = openings.get(key) ?? (t.stored === null ? sub(movement, movement) : sub(t.stored, movement))
      s = { opening, balance: opening }
      state.set(key, s)
    }
    s.balance = add(s.balance, movement)
    return { ...t, opening: s.opening, calculated: s.balance, changed: t.stored !== s.balance }
  })
}
