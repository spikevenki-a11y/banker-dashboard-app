"use client"

import { Badge } from "@/components/ui/badge"
import { LookupSearchDialog, type LookupColumn, type LookupCriteria, type LookupField } from "@/components/lookup-search-dialog"
import { formatCurrency } from "@/lib/number-format"
import type { SavingsAccountSearchResult } from "@/components/savings-account-search-dialog"

export type { SavingsAccountSearchResult }

// Keys are the names /api/savings/account-search reads from the request body
const FIELDS: LookupField[] = [
  { key: "accountNumber", label: "Account No.", inputMode: "numeric", mono: true },
  { key: "memberNumber", label: "Membership No.", inputMode: "numeric", mono: true },
  { key: "memberName", label: "Name" },
  { key: "fatherName", label: "Father Name" },
  { key: "contactNo", label: "Phone", inputMode: "tel" },
]

const statusClass = (status: string) => {
  const s = String(status || "").toLowerCase()
  return s === "active" ? "bg-teal-100 text-teal-700" : s === "closed" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"
}

const COLUMNS: LookupColumn<SavingsAccountSearchResult>[] = [
  { header: "Account No", cell: (r) => r.account_number, className: "font-mono font-medium" },
  { header: "Member Name", cell: (r) => r.full_name, className: "font-medium" },
  { header: "Father Name", cell: (r) => r.father_name || "---", className: "text-muted-foreground" },
  { header: "Member No", cell: (r) => r.membership_no, className: "font-mono text-muted-foreground" },
  { header: "Scheme", cell: (r) => r.scheme_name, className: "text-muted-foreground" },
  { header: "Balance", cell: (r) => formatCurrency(r.available_balance), className: "text-right tabular-nums font-medium" },
  {
    header: "Status",
    cell: (r) => <Badge className={`text-[10px] ${statusClass(r.account_status)}`}>{r.account_status}</Badge>,
  },
]

async function searchSavingsAccounts(criteria: LookupCriteria): Promise<SavingsAccountSearchResult[]> {
  const res = await fetch("/api/savings/account-search", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(criteria),
  })
  const data = await res.json().catch(() => null)
  if (res.status === 401) throw new Error("Your session has expired. Please log in again.")
  if (!res.ok || !data?.success) throw new Error(data?.error || "Search failed. Please try again.")
  return data.results || []
}

/** "Search Savings Account" popup behind the lens on savings account number fields. */
export function SavingsAccountLookupDialog({
  open,
  onOpenChange,
  onSelect,
  typedAccountNo,
  typedMembershipNo,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (row: SavingsAccountSearchResult) => void
  /** The number already in the field, carried into the popup's Account No. box */
  typedAccountNo?: string
  /** For a Membership No. field: the number typed there, carried into the popup's Membership No. box */
  typedMembershipNo?: string
}) {
  const initialValues: Record<string, string> = {}
  if (typedAccountNo?.trim()) initialValues.accountNumber = typedAccountNo.trim()
  if (typedMembershipNo?.trim()) initialValues.memberNumber = typedMembershipNo.trim()
  return (
    <LookupSearchDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search Savings Account"
      description="Search for a savings account using one or more criteria below"
      fields={FIELDS}
      columns={COLUMNS}
      search={searchSavingsAccounts}
      getKey={(r) => String(r.account_number)}
      onSelect={onSelect}
      initialValues={Object.keys(initialValues).length ? initialValues : undefined}
      itemsLabel="accounts"
    />
  )
}
