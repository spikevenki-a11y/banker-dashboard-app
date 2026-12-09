// Report Bot → report screens.
// Every report screen in the app (the same list as the Reports page, /reports, and the module
// Reports pages), so the bot can open any of them by name — "day book", "balance sheet",
// "loan demand notice" — and list them all when asked ("all reports", "what reports").
//
// Links carry from=bot so the report screen's Back button returns to the Report Bot
// (see app/reports/_components/report-origin.ts). Keep this list in step with app/reports/page.tsx.

export type ReportScreen = {
  name: string
  description: string
  group: string
  /** Path + query of the report screen, without `from` */
  path: string
  /** Lower-case phrases that name this screen. The longest phrase found in a question wins. */
  keys: string[]
}

export type ReportLink = { name: string; description: string; group: string; href: string }

export const REPORT_SCREENS: readonly ReportScreen[] = [
  // Members
  { group: "Member Reports", name: "Member List Report", description: "All members with details", path: "/reports/members?type=all", keys: ["member list", "members list", "list of members", "member register"] },
  { group: "Member Reports", name: "Inactive Members Report", description: "Dormant and inactive members", path: "/reports/members?type=inactive", keys: ["inactive member", "inactive members", "dormant member", "dormant members"] },
  { group: "Member Reports", name: "Member KYC Status", description: "KYC verification status of all members", path: "/reports/members?type=kyc", keys: ["kyc", "kyc status", "member kyc"] },

  // Savings
  { group: "Savings Reports", name: "Savings Account Statement", description: "Account statement with transactions", path: "/reports/savings?type=statement", keys: ["savings statement", "savings account statement", "sb statement", "account statement", "passbook", "pass book"] },
  { group: "Savings Reports", name: "Savings Outstanding Report", description: "Outstanding balance of all savings accounts", path: "/reports/savings?type=outstanding", keys: ["savings outstanding", "savings balance", "sb balance", "sb outstanding"] },
  { group: "Savings Reports", name: "Savings Deposit Summary", description: "Total savings deposits by period", path: "/reports/savings?type=deposits", keys: ["savings deposit summary", "savings deposit report", "sb deposit report", "deposit summary"] },
  { group: "Savings Reports", name: "Savings Withdrawal Summary", description: "Total savings withdrawals by period", path: "/reports/savings?type=withdrawals", keys: ["withdrawal summary", "withdrawal report", "savings withdrawal", "sb withdrawal"] },
  { group: "Savings Reports", name: "Dormant Accounts", description: "Savings accounts with no activity in 180+ days", path: "/reports/savings?type=dormant", keys: ["dormant account", "dormant accounts", "dormant savings", "inactive accounts", "inactive savings"] },
  { group: "Savings Reports", name: "Savings Interest Calculation", description: "Savings interest calculations", path: "/savings/interest_calculation", keys: ["savings interest calculation", "interest calculation", "sb interest", "savings interest"] },

  // Fixed deposits
  { group: "Fixed Deposit Reports", name: "FD Maturity Report", description: "Upcoming and matured fixed deposits", path: "/reports/deposits?type=maturity", keys: ["fd maturity", "maturity report", "deposit maturity", "fixed deposit maturity"] },
  { group: "Fixed Deposit Reports", name: "Outstanding FD Report", description: "All currently active fixed deposits", path: "/reports/deposits?type=outstanding", keys: ["outstanding fd", "fd outstanding", "deposit outstanding", "fixed deposit outstanding", "active fd", "active deposits"] },
  { group: "Fixed Deposit Reports", name: "FD Closure Report", description: "Closed and premature closure details", path: "/reports/deposits?type=closure", keys: ["fd closure", "deposit closure", "premature closure", "closed fd", "closed deposits"] },

  // Loans
  { group: "Loan Reports", name: "Loan Disbursement Report", description: "All disbursed loans by period", path: "/reports/loans?type=disbursement", keys: ["loan disbursement", "disbursement report", "disbursed loans"] },
  { group: "Loan Reports", name: "Loan Outstanding Report", description: "Current outstanding loan balances", path: "/reports/loans?type=outstanding", keys: ["loan outstanding", "outstanding loans", "loan balance"] },
  { group: "Loan Reports", name: "Overdue Loans Report", description: "Loans with overdue payments", path: "/reports/loans?type=overdue", keys: ["overdue loan", "overdue loans", "overdue report", "loan overdue", "overdue"] },
  { group: "Loan Reports", name: "Loan Closure Report", description: "Fully repaid and closed loans", path: "/reports/loans?type=closure", keys: ["loan closure", "closed loans", "loan closed"] },
  { group: "Loan Reports", name: "Loan Application", description: "Print or download a member's loan application form", path: "/reports/loans/application", keys: ["loan application", "application form", "loan application form"] },
  { group: "Loan Reports", name: "Loan Demand Notice", description: "First, second or auction notice for a member's loans", path: "/reports/loans/demand-notice", keys: ["demand notice", "loan notice", "auction notice", "first notice", "second notice", "loan notice", "notice to member"] },

  // Accounting
  { group: "Finance & Accounting Reports", name: "General Ledger Report", description: "All GL entries grouped by account code", path: "/reports/accounting?type=general-ledger", keys: ["general ledger report", "gl report", "ledger report"] },
  { group: "Finance & Accounting Reports", name: "Trial Balance", description: "Net debit / credit balance per account", path: "/reports/accounting?type=trial-balance", keys: ["trial balance", "tb report"] },
  { group: "Finance & Accounting Reports", name: "Profit & Loss Statement", description: "Income and expense accounts for the period", path: "/reports/accounting?type=profit-loss", keys: ["profit and loss", "profit loss", "p and l", "pnl", "p l statement", "income and expenditure", "income expenditure"] },
  { group: "Finance & Accounting Reports", name: "Balance Sheet", description: "Assets and liabilities as of a date", path: "/reports/accounting?type=balance-sheet", keys: ["balance sheet", "bs report", "assets and liabilities"] },
  { group: "Finance & Accounting Reports", name: "Cash Book", description: "Cash account transactions with running balance", path: "/reports/accounting?type=cash-book", keys: ["cash book", "cashbook"] },
  { group: "Finance & Accounting Reports", name: "Bank Book", description: "Bank account transactions for the period", path: "/reports/accounting?type=bank-book", keys: ["bank book", "bankbook"] },
  { group: "Finance & Accounting Reports", name: "Day Book", description: "All GL transactions for the selected date", path: "/reports/accounting?type=day-book", keys: ["day book", "daybook"] },
  { group: "Finance & Accounting Reports", name: "Journal Register", description: "Voucher-level summary of all GL batches", path: "/reports/accounting?type=journal", keys: ["journal register", "journal report", "journal book"] },
  { group: "Finance & Accounting Reports", name: "Expense Report", description: "Transactions posted to expense accounts", path: "/reports/accounting?type=expense", keys: ["expense report", "expenses report", "expenditure report"] },
  { group: "Finance & Accounting Reports", name: "Income Report", description: "Transactions posted to income accounts", path: "/reports/accounting?type=income", keys: ["income report"] },

  // Financial
  { group: "Financial Reports", name: "Trial Balance (approved batches)", description: "Debit and credit balance verification", path: "/reports/financial?type=trial-balance", keys: ["approved trial balance", "trial balance approved"] },
  { group: "Financial Reports", name: "Daily Cash Report", description: "Cash account transactions by date range", path: "/reports/financial?type=cash", keys: ["daily cash", "cash report", "daily cash report"] },
  { group: "Financial Reports", name: "Transaction Summary", description: "GL batches grouped by voucher type", path: "/reports/financial?type=summary", keys: ["transaction summary", "voucher type summary"] },

  // Transactions
  { group: "Transaction Reports", name: "Daily Transaction Report", description: "All transactions for the day", path: "/reports/daily-transactions", keys: ["daily transaction", "daily transactions", "day transactions", "today transactions", "todays transactions"] },
  { group: "Transaction Reports", name: "Print Voucher", description: "Print voucher by date and voucher number", path: "/reports/print-voucher", keys: ["print voucher", "voucher print", "voucher printing"] },

  // Shares
  { group: "Share & Dividend Reports", name: "Share Register", description: "Member shareholding details", path: "/reports/shares?type=register", keys: ["share register", "shareholding", "share holding", "share capital register"] },
  { group: "Share & Dividend Reports", name: "Share Transaction Report", description: "Share deposits and withdrawals by period", path: "/reports/shares?type=transactions", keys: ["share transaction report", "share transactions report", "share deposit report", "share withdrawal report"] },
]

/** Screen link that returns to the Report Bot on Back. */
export function screenHref(path: string): string {
  return path + (path.includes("?") ? "&" : "?") + "from=bot"
}

const toLink = (s: ReportScreen): ReportLink => ({ name: s.name, description: s.description, group: s.group, href: screenHref(s.path) })

export function allReportLinks(): ReportLink[] {
  return REPORT_SCREENS.map(toLink)
}

function normalize(text: string): string {
  return " " + text.toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\bp\s*\/\s*l\b/g, "p l")
    .replace(/[^a-z0-9஀-௿]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() + " "
}

const hasPhrase = (q: string, phrase: string) => q.includes(" " + phrase + " ")

// words that narrow "all … reports" to one group: "all loan reports", "what accounting reports"
const GROUP_WORDS: [RegExp, string][] = [
  [/^(member|members)$/, "Member Reports"],
  [/^(savings|sb)$/, "Savings Reports"],
  [/^(fd|fds|deposit|deposits)$/, "Fixed Deposit Reports"],
  [/^(loan|loans)$/, "Loan Reports"],
  [/^(accounting|accounts|finance|gl)$/, "Finance & Accounting Reports"],
  [/^(financial)$/, "Financial Reports"],
  [/^(transaction|transactions)$/, "Transaction Reports"],
  [/^(share|shares|dividend)$/, "Share & Dividend Reports"],
]
const GROUP_ALT = "member|members|savings|sb|fd|fds|deposit|deposits|loan|loans|accounting|accounts|finance|gl|financial|transaction|transactions|share|shares|dividend"

// Words allowed in a "show me the reports" request. If the question has ANY other word
// ("member LIST report", "all deposits report MATURING NEXT MONTH", "all GOLD loan report"),
// it is a request for figures or for one screen, not for the menu.
const LIST_WORDS = new Set((
  "all available which what other every list lists of the a an me show give display tell see open " +
  "please pls kindly can could you i want need do we have there is are any your my our in on for here " +
  "report reports menu help options screens screen types kind kinds name names " + GROUP_ALT.replace(/\|/g, " ")
).split(" "))

/**
 * "all reports", "list of loan reports", "what reports are there", "reports menu", "help".
 * Returns the screens to list (all, or one group), or null when the question asks for something else.
 */
export function listRequest(text: string): ReportLink[] | null {
  const q = normalize(text)
  const words = q.trim().split(" ").filter(Boolean)
  if (!words.length || words.some(w => !LIST_WORDS.has(w))) return null
  if (matchReportScreens(text).length) return null // "member list report" names one screen
  // must actually ask for reports / the menu (not just "loans" or "show deposits")
  if (!words.some(w => /^(reports?|menu|help|screens?|options)$/.test(w)) && !(words.length === 1 && words[0] === "all")) return null
  const word = words.find(w => GROUP_WORDS.some(([re]) => re.test(w)))
  const group = word ? GROUP_WORDS.find(([re]) => re.test(word))![1] : null
  return REPORT_SCREENS.filter(s => !group || s.group === group).map(toLink)
}

/** A form/notice screen, not a data report: the bot should only offer the link, not run a query. */
export function isFormScreen(link: ReportLink): boolean {
  return /\/(application|demand-notice|print-voucher)\b/.test(link.href)
}

/**
 * Report screens named in the question, best first (at most 3).
 * Only the longest naming phrase counts per screen, and a phrase inside a longer matched phrase
 * ("trial balance" inside "approved trial balance") is shadowed.
 */
export function matchReportScreens(text: string): ReportLink[] {
  const q = normalize(text)
  const hits = REPORT_SCREENS
    .map(s => ({ s, key: s.keys.filter(k => hasPhrase(q, k)).sort((a, b) => b.length - a.length)[0] }))
    .filter((x): x is { s: ReportScreen; key: string } => !!x.key)
  const shadowed = (k: string) => hits.some(o => o.key !== k && o.key.length > k.length && o.key.includes(k))
  return hits
    .filter(x => !shadowed(x.key))
    .sort((a, b) => b.key.length - a.key.length)
    .slice(0, 3)
    .map(x => toLink(x.s))
}
