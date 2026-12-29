import { sum, toPaise, type Paise } from "@/lib/money"

// pg returns BIGINT and NUMERIC as strings, so codes and balances may be either type.
export interface IncomeLedger {
  accountcode: string | number
  accountname: string
  /** Name of the head this ledger sits under in the Chart of Accounts */
  groupname?: string | null
  /** True when the ledger has sub-ledgers; accounts are opened under those instead */
  is_heading?: boolean
}

export interface IncomeAccountRow {
  account_number: string
  account_name: string
  gl_account_code: string | number
  current_balance: string | number | null
  account_status: string
}

export interface IncomeLedgerGroup<A extends IncomeAccountRow = IncomeAccountRow> {
  code: string
  name: string
  /** False when accounts exist under a code that is not one of the selectable income ledgers. */
  selectable: boolean
  accounts: A[]
  total: Paise
}

/** One group per ledger (including those without accounts, except headings), in ledger code order. No account is ever dropped. */
export function groupIncomeAccounts<A extends IncomeAccountRow>(
  ledgers: IncomeLedger[],
  accounts: A[]
): IncomeLedgerGroup<A>[] {
  const groups = new Map<string, Omit<IncomeLedgerGroup<A>, "total">>()
  for (const ledger of ledgers) {
    const code = String(ledger.accountcode)
    groups.set(code, { code, name: ledger.accountname, selectable: !ledger.is_heading, accounts: [] })
  }
  for (const account of accounts) {
    const code = String(account.gl_account_code)
    let group = groups.get(code)
    if (!group) {
      group = { code, name: "Other Ledger", selectable: false, accounts: [] }
      groups.set(code, group)
    }
    group.accounts.push(account)
  }
  return [...groups.values()]
    .filter((group) => group.selectable || group.accounts.length > 0)
    .map((group) => ({
      ...group,
      accounts: [...group.accounts].sort((a, b) => a.account_number.localeCompare(b.account_number)),
      total: sum(group.accounts.map((a) => toPaise(a.current_balance))),
    }))
    .sort((a, b) => Number(a.code) - Number(b.code))
}

const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase()

/** An existing account with the same name, ignoring case and extra spaces. */
export function findAccountByName<A extends Pick<IncomeAccountRow, "account_name">>(accounts: A[], name: string): A | undefined {
  const wanted = normalizeName(name)
  return wanted ? accounts.find((a) => normalizeName(a.account_name) === wanted) : undefined
}

/**
 * Ledgers matching the search by code, name, or one of their accounts. A matching ledger keeps
 * all its accounts so that they still add up to the total shown; `accountMatch` tells the
 * screen to open it.
 */
export function searchIncomeLedgers<A extends IncomeAccountRow>(
  groups: IncomeLedgerGroup<A>[],
  term: string
): { group: IncomeLedgerGroup<A>; accountMatch: boolean }[] {
  const q = term.trim().toLowerCase()
  if (!q) return groups.map((group) => ({ group, accountMatch: false }))
  return groups.flatMap((group) => {
    const accountMatch = group.accounts.some(
      (a) => a.account_name.toLowerCase().includes(q) || a.account_number.toLowerCase().includes(q)
    )
    const ledgerMatch = group.code.includes(q) || group.name.toLowerCase().includes(q)
    return accountMatch || ledgerMatch ? [{ group, accountMatch }] : []
  })
}
