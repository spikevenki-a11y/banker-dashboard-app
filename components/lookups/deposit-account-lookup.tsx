"use client"

import { Badge } from "@/components/ui/badge"
import { LookupSearchDialog, type LookupColumn, type LookupCriteria, type LookupField } from "@/components/lookup-search-dialog"
import { formatCurrency as formatINR, type Numeric } from "@/lib/number-format"
import type { DepositSearchResult } from "@/app/fixed-deposits/_components/deposit-account-search-dialog"

export type { DepositSearchResult }

const formatCurrency = (v: Numeric) => formatINR(v, { empty: "--" })

// Keys are the names /api/deposits/account-search reads from the request body
const FIELDS: LookupField[] = [
  { key: "accountNumber", label: "Account No.", inputMode: "numeric", mono: true },
  { key: "memberNumber", label: "Membership No.", inputMode: "numeric", mono: true },
  { key: "memberName", label: "Name" },
  { key: "fatherName", label: "Father Name" },
  { key: "contactNo", label: "Phone", inputMode: "tel" },
]

// Same columns as the previous deposit search popup
const COLUMNS: LookupColumn<DepositSearchResult>[] = [
  { header: "Account No", cell: (r) => r.account_number, className: "font-mono font-medium" },
  { header: "Member Name", cell: (r) => r.full_name, className: "font-medium" },
  { header: "Member No", cell: (r) => r.membership_no, className: "font-mono text-muted-foreground" },
  { header: "Type", cell: (r) => r.deposit_type_label, className: "text-muted-foreground" },
  { header: "Scheme", cell: (r) => r.scheme_name, className: "text-muted-foreground" },
  { header: "Balance", cell: (r) => formatCurrency(r.balance), className: "text-right tabular-nums font-medium" },
  {
    header: "Status",
    cell: (r) => (
      <Badge className={`text-[10px] ${r.account_status === "Active" ? "bg-teal-100 text-teal-700" : "bg-amber-100 text-amber-700"}`}>
        {r.account_status}
      </Badge>
    ),
  },
]

/**
 * "Search Deposit Account" popup behind the lens on FD / RD account and membership number fields.
 * `filterResult` keeps the screen's own filter (e.g. RD-only, Active/Matured only);
 * `zeroBalanceOnly` asks the API for accounts with clearbalance = 0 only.
 */
export function DepositAccountLookupDialog({
  open,
  onOpenChange,
  onSelect,
  title = "Search Deposit Account",
  filterResult,
  zeroBalanceOnly = false,
  typedAccountNo,
  typedMembershipNo,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (row: DepositSearchResult) => void
  title?: string
  filterResult?: (row: DepositSearchResult) => boolean
  zeroBalanceOnly?: boolean
  /** The number typed in an account number field, carried into the popup's Account No. box */
  typedAccountNo?: string
  /** The number typed in a membership number field, carried into the popup's Membership No. box */
  typedMembershipNo?: string
}) {
  const search = async (criteria: LookupCriteria): Promise<DepositSearchResult[]> => {
    const res = await fetch("/api/deposits/account-search", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...criteria, zeroBalanceOnly }),
    })
    const data = await res.json().catch(() => null)
    if (res.status === 401) throw new Error("Your session has expired. Please log in again.")
    if (!res.ok || !data?.success) throw new Error(data?.error || "Search failed. Please try again.")
    const rows: DepositSearchResult[] = data.results || []
    return filterResult ? rows.filter(filterResult) : rows
  }

  const initialValues: Record<string, string> = {}
  if (typedAccountNo?.trim()) initialValues.accountNumber = typedAccountNo.trim()
  if (typedMembershipNo?.trim()) initialValues.memberNumber = typedMembershipNo.trim()

  return (
    <LookupSearchDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description="Search for a deposit account using one or more criteria below"
      fields={FIELDS}
      columns={COLUMNS}
      search={search}
      getKey={(r) => String(r.account_number)}
      onSelect={onSelect}
      initialValues={Object.keys(initialValues).length ? initialValues : undefined}
      itemsLabel="accounts"
    />
  )
}
