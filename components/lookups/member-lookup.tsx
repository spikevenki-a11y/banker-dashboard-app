"use client"

import { Badge } from "@/components/ui/badge"
import { LookupSearchDialog, type LookupColumn, type LookupCriteria, type LookupField } from "@/components/lookup-search-dialog"

/** One row of /api/savings/member-search (active members of the session branch) */
export type MemberLookupResult = {
  membership_no: string
  member_type: string
  status: string
  membership_class: string
  ledger_folio_number: string | null
  full_name: string
  father_name: string | null
  mobile_no: string | null
  date_of_birth: string | null
  aadhaar_no: string | null
  customer_code: string
  gender: string | null
}

// Keys are the names /api/savings/member-search reads from the request body
const FIELDS: LookupField[] = [
  { key: "memberNumber", label: "Membership No.", inputMode: "numeric", mono: true },
  { key: "memberName", label: "Name" },
  { key: "fatherName", label: "Father Name" },
  { key: "contactNo", label: "Phone", inputMode: "tel" },
  { key: "aadhaarNumber", label: "Aadhaar", inputMode: "numeric", mono: true },
  { key: "ledgerFolioNumber", label: "Ledger No." },
]

// Same columns as the Members popups had (no Aadhaar column), plus Ledger No.
const COLUMNS: LookupColumn<MemberLookupResult>[] = [
  { header: "Membership No", cell: (r) => r.membership_no, className: "font-mono font-medium" },
  { header: "Name", cell: (r) => r.full_name, className: "font-medium" },
  { header: "Father's Name", cell: (r) => r.father_name || "---", className: "text-muted-foreground" },
  { header: "Phone", cell: (r) => r.mobile_no || "---", className: "font-mono text-muted-foreground" },
  { header: "Ledger No", cell: (r) => r.ledger_folio_number || "---", className: "font-mono text-muted-foreground" },
  { header: "Type", cell: (r) => <Badge variant="outline" className="text-[10px]">{r.member_type || "---"}</Badge> },
]

async function searchMembers(criteria: LookupCriteria): Promise<MemberLookupResult[]> {
  const res = await fetch("/api/savings/member-search", {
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

/** "Search Member" popup behind the lens on membership number fields (active members only). */
export function MemberLookupDialog({
  open,
  onOpenChange,
  onSelect,
  typedMembershipNo,
  excludeMembershipNo,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (row: MemberLookupResult) => void
  /** The number already in the field, carried into the popup's Membership No. box */
  typedMembershipNo?: string
  /** A member to leave out of the results (e.g. the account holder when picking a nominee) */
  excludeMembershipNo?: string
}) {
  const exclude = excludeMembershipNo?.trim()
  const search = async (criteria: LookupCriteria) => {
    const rows = await searchMembers(criteria)
    return exclude ? rows.filter((m) => String(m.membership_no) !== exclude) : rows
  }

  return (
    <LookupSearchDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search Member"
      description="Search for a member using one or more criteria below"
      fields={FIELDS}
      columns={COLUMNS}
      search={search}
      getKey={(r) => String(r.membership_no)}
      onSelect={onSelect}
      initialValues={typedMembershipNo ? { memberNumber: typedMembershipNo } : undefined}
      itemsLabel="members"
    />
  )
}
