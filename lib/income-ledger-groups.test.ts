import { describe, expect, it } from "vitest"
import { findAccountByName, groupIncomeAccounts, searchIncomeLedgers } from "./income-ledger-groups"

const account = (account_number: string, account_name: string, gl_account_code: string | number, current_balance: string | null) => ({
  account_number, account_name, gl_account_code, current_balance, account_status: "ACTIVE",
})

const ledgers = [
  { accountcode: "32901000", accountname: "Books and Forms" },
  { accountcode: "32103000", accountname: "Loan Notice Charges" },
]
const accounts = [
  account("A2", "Application Form Sales", "32901000", "1340.10"),
  account("A1", "Passbook Sales", 32901000, "2050.20"),
]

describe("groupIncomeAccounts", () => {
  it("orders ledgers by code, keeps empty ones, and totals string balances exactly", () => {
    const groups = groupIncomeAccounts(ledgers, accounts)
    expect(groups.map((g) => [g.code, g.accounts.length, g.total])).toEqual([
      ["32103000", 0, 0],
      ["32901000", 2, 339030],
    ])
    expect(groups[1].accounts.map((a) => a.account_number)).toEqual(["A1", "A2"])
  })

  it("handles null and negative balances", () => {
    const [group] = groupIncomeAccounts([], [account("A1", "X", "1", null), account("A2", "Y", "1", "-10.05")])
    expect(group.total).toBe(-1005)
  })

  it("keeps accounts whose ledger is not in the list", () => {
    const groups = groupIncomeAccounts(ledgers, [account("A9", "Old", "31000000", "5.00")])
    expect(groups[0]).toMatchObject({ code: "31000000", selectable: false, total: 500 })
  })
})

describe("headings", () => {
  const heading = { accountcode: "32100000", accountname: "Loan Fees", is_heading: true }

  it("hides a heading without accounts", () => {
    expect(groupIncomeAccounts([heading], [])).toEqual([])
  })
  it("keeps a heading that already has accounts, but not for new ones", () => {
    const [group] = groupIncomeAccounts([heading], [account("A1", "X", "32100000", "5.00")])
    expect(group).toMatchObject({ name: "Loan Fees", selectable: false, total: 500 })
  })
})

describe("findAccountByName", () => {
  it("ignores case and extra spaces", () => {
    expect(findAccountByName(accounts, "  passbook   SALES ")?.account_number).toBe("A1")
  })
  it("does not match part of a name or a blank name", () => {
    expect(findAccountByName(accounts, "Passbook")).toBeUndefined()
    expect(findAccountByName([account("A1", " ", "1", "0")], "  ")).toBeUndefined()
  })
})

describe("searchIncomeLedgers", () => {
  const groups = groupIncomeAccounts(ledgers, accounts)
  const search = (term: string) => searchIncomeLedgers(groups, term).map((r) => [r.group.code, r.accountMatch])

  it("returns everything for a blank term", () => {
    expect(search("  ")).toEqual([["32103000", false], ["32901000", false]])
  })
  it("matches ledger code and name", () => {
    expect(search("32103")).toEqual([["32103000", false]])
    expect(search("books")).toEqual([["32901000", false]])
  })
  it("matches an account name and keeps all accounts of its ledger", () => {
    expect(search("PASSBOOK")).toEqual([["32901000", true]])
    expect(searchIncomeLedgers(groups, "passbook")[0].group.accounts).toHaveLength(2)
  })
  it("returns nothing when there is no match", () => {
    expect(search("zzz")).toEqual([])
  })
})
