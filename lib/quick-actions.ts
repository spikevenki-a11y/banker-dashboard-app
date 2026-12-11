// Dashboard → Quick Actions: the actions a user can pin, and the default set.
// Shared by the dashboard card, the configuration page (/dashboard/quick-actions)
// and the API (/api/dashboard/quick-actions), so all three agree on what is valid.
//
// Routes are the existing module pages (the same links the module home pages and the
// sidebar use). Access follows the sidebar: `requiresAdmin` actions are for the admin
// role only; every other module is open to all signed-in staff.

import { canAccessPage } from "@/lib/auth/role-access"

export type QuickAction = {
  /** Stable key saved in the database — never change an existing id */
  id: string
  label: string
  /** Icon in /public/assets/dashboard */
  icon: string
  href: string
  module: string
  requiresAdmin?: boolean
}

export const QUICK_ACTION_MODULES = [
  "Members",
  "Savings",
  "Term Deposits",
  "Lockers",
  "Loans",
  "Investment",
  "Fixed Assets",
  "Bank Level",
  "FAS",
  "Reports",
  "Settings",
  "Admin",
] as const

export const QUICK_ACTIONS: readonly QuickAction[] = [
  // Members
  { id: "customers", label: "Customers", icon: "members", href: "/customers", module: "Members" },
  { id: "member-enroll", label: "New member", icon: "new-member", href: "/members/enroll", module: "Members" },
  { id: "member-view", label: "View member", icon: "members", href: "/members/view", module: "Members" },
  { id: "share-deposit", label: "Share deposit", icon: "cash", href: "/members/share-deposit", module: "Members" },
  { id: "share-withdrawal", label: "Share withdrawal", icon: "cash", href: "/members/share-withdrawal", module: "Members" },
  { id: "member-closure", label: "Member closure", icon: "members", href: "/members/closure", module: "Members" },

  // Savings
  { id: "sb-open", label: "Open SB account", icon: "bank", href: "/savings/open_account", module: "Savings" },
  { id: "sb-view", label: "View SB account", icon: "bank", href: "/savings/view_account", module: "Savings" },
  { id: "sb-deposit", label: "SB deposit", icon: "deposits", href: "/savings/deposit", module: "Savings" },
  { id: "sb-withdraw", label: "SB withdrawal", icon: "cash", href: "/savings/withdraw", module: "Savings" },

  // Term Deposits
  { id: "td-open", label: "Open term deposit", icon: "deposits", href: "/fixed-deposits/create-deposit", module: "Term Deposits" },
  { id: "td-transactions", label: "Deposit transactions", icon: "transactions", href: "/fixed-deposits/transactions", module: "Term Deposits" },
  { id: "td-interest-payment", label: "Interest payment", icon: "interest", href: "/fixed-deposits/interest-payment", module: "Term Deposits" },
  { id: "td-application-status", label: "Deposit application status", icon: "tasks", href: "/fixed-deposits/application-status", module: "Term Deposits" },
  { id: "td-closure", label: "Deposit closure", icon: "deposits", href: "/fixed-deposits/closure", module: "Term Deposits" },
  { id: "td-renewal", label: "Deposit renewal", icon: "deposits", href: "/fixed-deposits/accounts?action=renew", module: "Term Deposits" },

  // Lockers
  { id: "locker-allocation", label: "Locker allocation", icon: "bank", href: "/lockers/allocation", module: "Lockers" },
  { id: "locker-deposit", label: "Locker deposit", icon: "deposits", href: "/lockers/create-deposit", module: "Lockers" },

  // Loans
  { id: "loan-apply", label: "Loan application", icon: "loan-application", href: "/loans/apply", module: "Loans" },
  { id: "loan-sanction", label: "Loan sanction", icon: "loans", href: "/loans/sanction", module: "Loans" },
  { id: "loan-disbursement", label: "Loan disbursement", icon: "loans", href: "/loans/disbursement", module: "Loans" },
  { id: "loan-collection", label: "Loan collection", icon: "cash", href: "/loans/collection", module: "Loans" },
  { id: "loan-applications", label: "View / reject application", icon: "loan-application", href: "/loans/applications", module: "Loans" },

  // Bank Level
  { id: "bl-other-bank-accounts", label: "Other bank accounts", icon: "bank", href: "/bank-level/other-bank-accounts", module: "Bank Level" },
  { id: "bl-borrowings", label: "Borrowings", icon: "loans", href: "/bank-level/borrowings", module: "Bank Level" },
  { id: "bl-investments", label: "Investments", icon: "deposits", href: "/bank-level/investments", module: "Investment" },
  { id: "bl-sundry-debtors", label: "Sundry debtors", icon: "transactions", href: "/bank-level/sundry-debtors", module: "Bank Level" },
  { id: "bl-sundry-creditors", label: "Sundry creditors", icon: "transactions", href: "/bank-level/sundry-creditors", module: "Bank Level" },
  { id: "bl-fixed-assets", label: "Fixed assets", icon: "bank", href: "/bank-level/fixed-assets", module: "Fixed Assets" },
  { id: "bl-other-liabilities", label: "Other liabilities", icon: "transactions", href: "/bank-level/other-liabilities", module: "Bank Level" },
  { id: "bl-other-assets", label: "Other assets", icon: "transactions", href: "/bank-level/other-assets", module: "Bank Level" },
  { id: "bl-reserve-and-fund", label: "Reserve & funds", icon: "deposits", href: "/bank-level/reserve-and-fund", module: "Bank Level" },
  { id: "bl-grants-and-subsidies", label: "Grants & subsidies", icon: "deposits", href: "/bank-level/grants-and-subsidies", module: "Bank Level" },
  { id: "bl-provisions", label: "Provisions", icon: "transactions", href: "/bank-level/provisions", module: "Bank Level" },
  { id: "bl-income", label: "Income", icon: "cash", href: "/bank-level/income", module: "Bank Level" },
  { id: "bl-expenses", label: "Expenses", icon: "cash", href: "/bank-level/expenses", module: "Bank Level" },

  // FAS
  { id: "fas-verify-vouchers", label: "Voucher pass", icon: "voucher", href: "/fas/verify-vouchers", module: "FAS" },
  { id: "fas-day-end", label: "Day end", icon: "tasks", href: "/fas/day-end", module: "FAS" },

  // Reports
  { id: "reports", label: "Generate report", icon: "report", href: "/reports", module: "Reports" },
  { id: "report-loan-application", label: "Loan application form", icon: "report", href: "/reports/loans/application", module: "Reports" },
  { id: "report-day-book", label: "Day book", icon: "report", href: "/reports/accounting?type=day-book", module: "Reports" },
  { id: "report-cash-book", label: "Cash book", icon: "report", href: "/reports/accounting?type=cash-book", module: "Reports" },
  { id: "report-trial-balance", label: "Trial balance", icon: "report", href: "/reports/accounting?type=trial-balance", module: "Reports" },
  { id: "report-bot", label: "Report bot", icon: "report", href: "/report-bot", module: "Reports" },

  // Settings
  { id: "settings", label: "Settings", icon: "settings", href: "/settings", module: "Settings" },
  { id: "settings-management", label: "Management", icon: "settings", href: "/settings/management", module: "Settings" },
  { id: "settings-scheme-maintenance", label: "Scheme maintenance", icon: "settings", href: "/settings/scheme-maintenance", module: "Settings" },
  { id: "settings-interest-maintenance", label: "Interest maintenance", icon: "interest", href: "/settings/interest-maintenance", module: "Settings" },
  { id: "settings-chart-of-accounts", label: "Chart of accounts", icon: "settings", href: "/settings/chart-of-accounts", module: "Settings" },

  // Admin (admin role only, as in the sidebar)
  { id: "admin", label: "Admin", icon: "settings", href: "/admin", module: "Admin", requiresAdmin: true },
]

/** The dashboard's original six quick actions, used until a user saves their own. */
export const DEFAULT_QUICK_ACTION_IDS: readonly string[] = [
  "member-enroll",
  "sb-open",
  "loan-apply",
  "td-interest-payment",
  "fas-verify-vouchers",
  "reports",
]

/** The most actions a user can pin (keeps the dashboard card a sensible size). */
export const MAX_QUICK_ACTIONS = 12

const BY_ID = new Map(QUICK_ACTIONS.map((a) => [a.id, a]))

export function canUseQuickAction(action: QuickAction, role: string | null | undefined): boolean {
  if (action.requiresAdmin && role !== "admin") return false
  // Same page rules as the sidebar and the proxy (e.g. the Audit module, Auditor limits)
  return canAccessPage(role, action.href)
}

/** Every action the role may use, in catalog order. */
export function availableQuickActions(role: string | null | undefined): QuickAction[] {
  return QUICK_ACTIONS.filter((a) => canUseQuickAction(a, role))
}

/**
 * Cleans a list of action ids for a role: keeps the given order, drops unknown ids,
 * ids the role may not use and duplicates, and caps the list at MAX_QUICK_ACTIONS.
 */
export function sanitizeQuickActionIds(ids: unknown, role: string | null | undefined): string[] {
  if (!Array.isArray(ids)) return []
  const out: string[] = []
  for (const raw of ids) {
    const id = typeof raw === "string" ? raw.trim() : ""
    const action = BY_ID.get(id)
    if (!action || !canUseQuickAction(action, role) || out.includes(id)) continue
    out.push(id)
    if (out.length >= MAX_QUICK_ACTIONS) break
  }
  return out
}

/** The default actions the role may use. */
export function defaultQuickActionIds(role: string | null | undefined): string[] {
  return sanitizeQuickActionIds(DEFAULT_QUICK_ACTION_IDS, role)
}

/** Ids → actions (unknown ids skipped). */
export function quickActionsByIds(ids: readonly string[]): QuickAction[] {
  return ids.map((id) => BY_ID.get(id)).filter((a): a is QuickAction => !!a)
}

export function sameQuickActionIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}
