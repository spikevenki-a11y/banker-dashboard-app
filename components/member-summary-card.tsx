"use client"

import { formatDate } from "@/lib/date-format"
import { useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Loader2, User, TrendingUp, TrendingDown, ShieldCheck, Eye, MapPin, Users } from "lucide-react"
import { formatCurrency as fmt } from "@/lib/number-format"
import { CustomerImageFrame, CustomerImageViewer, useCustomerDocuments } from "@/components/customer-photo-signature"

// Member Summary card + "View Member Details" profile modal.
// Same layout, fields and behaviour as Fixed Deposits → Create Deposit.

export type MemberSummaryInfo = {
  membership_no: string
  member_type: string
  membership_class: string
  status: string
  full_name: string
  father_name: string
  mobile_no: string
  aadhaar_no: string
  ledger_folio_number?: string
  religion?: string | null
  // Returned by the member lookup; picks the S/o or D/o relation line
  gender?: string | null
  // Returned by the member lookup; used to load the photo & signature
  customer_code?: string
}

// Loads the Member Summary card's details for a membership number, from the
// same lookup Loans → New Loan Application uses. Until the lookup returns (or
// if it fails), the page's own basic details in `fallback` are shown, so the
// card never blocks the page's search or transaction flow.
export function useMemberSummary(
  membershipNo: string | null | undefined,
  fallback?: Partial<MemberSummaryInfo>
): MemberSummaryInfo | null {
  const [loaded, setLoaded] = useState<MemberSummaryInfo | null>(null)
  const no = membershipNo ? String(membershipNo).trim() : ""

  useEffect(() => {
    setLoaded(null)
    if (!no) return
    let cancelled = false
    fetch("/api/savings/member-lookup", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ membership_no: no }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.found) setLoaded(data.member)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [no])

  if (!no) return null
  if (loaded && String(loaded.membership_no) === no) return loaded
  return {
    membership_no: no,
    full_name: "",
    member_type: "---",
    membership_class: "",
    status: "",
    father_name: "",
    mobile_no: "",
    aadhaar_no: "",
    ...fallback,
  }
}

type MemberProfile = {
  membership_no: string
  membership_class: string
  member_type: string
  status: string
  join_date: string
  ledger_folio_number: string
  board_resolution_number: string
  customer_code: string
  full_name: string
  father_name: string
  gender: string
  date_of_birth: string
  customer_type: string
  spouse_name: string
  marital_status: string
  occupation: string
  mobile_no: string
  customer_email: string
  house_no: string
  street: string
  village: string
  thaluk: string
  district: string
  state: string
  pincode: string
  address_phone: string
  permanent_house_no?: string | null
  permanent_street?: string | null
  permanent_village?: string | null
  permanent_thaluk?: string | null
  permanent_district?: string | null
  permanent_state?: string | null
  permanent_pincode?: string | null
  aadhaar_no: string
  pan_no: string
  ration_no: string
  ration_card_type?: string | null
  driving_license_no: string
  passport_no?: string | null
  eb_bill_no?: string | null
  other_document_name?: string | null
  other_document_no?: string | null
}

type NomineeItem = {
  account_number: string
  account_type?: string
  nominee_name: string
  nominee_relation: string
  is_member: boolean
  member_id: string | null
  nominee_dob: string | null
  nominee_gender: string | null
  nominee_age: number | null
  nominee_address: string | null
  nominee_phone?: string | null
  nominee_percentage: number | null
}

type AccountAsset = {
  account_type: string
  account_number: string
  scheme_name: string
  balance: number
  status: string
  opening_date: string
  interest_rate: number
  close_date?: string
  extra: any
}

type LoanAccount = {
  loan_application_id: number
  scheme_name: string
  loan_type: string
  sanctioned_amount: number
  interest_rate: number
  loan_tenure_months: number
  emi_amount: number
  sanction_date: string
  outstanding_balance: number
  paid_installments: number
  total_installments: number
  overdue_installments: number
  application_status: string
  loan_account_no: string
}

// Bank's perspective: the member's savings, deposits and shares are money the bank
// holds (liabilities); the member's loans are money owed to the bank (assets).
const LIABILITY_GROUPS = [
  { key: "savings", label: "Savings Accounts" },
  { key: "deposits", label: "Fixed / Term Deposits" },
  { key: "shares", label: "Share Deposits" },
] as const
type LiabilityGroup = (typeof LIABILITY_GROUPS)[number]["key"]

const liabilityGroupOf = (accountType: string): LiabilityGroup => {
  const t = String(accountType || "").toLowerCase()
  if (t.includes("saving")) return "savings"
  if (t.includes("share")) return "shares"
  return "deposits" // Term, Recurring and Pigmy deposits
}

// Same rule as /api/members/accounts: closed accounts are left out of the totals
const CLOSED_STATUSES = ["CLOSED", "PREMATURE CLOSURE", "PREMATURE CLOSED", "REJECTED", "INACTIVE"]
const isOpenAccount = (status: string) => !CLOSED_STATUSES.includes(String(status || "").toUpperCase())
const sumOpen = (items: AccountAsset[]) =>
  Math.round(items.filter((a) => isOpenAccount(a.status)).reduce((t, a) => t + Number(a.balance || 0), 0) * 100) / 100

// Image frames on the summary card: same width, the signature shorter than the photo
const SUMMARY_PHOTO_SIZE = "h-28 w-24"
const SUMMARY_SIGNATURE_SIZE = "h-12 w-24"

// "INDIVIDUAL" → "Individual"; placeholders ("---") and blanks show no tag
function memberTypeLabel(type: string | null | undefined): string {
  const t = String(type || "").trim()
  if (!t || /^-+$/.test(t)) return ""
  return t.length <= 4 ? t.toUpperCase() : t.charAt(0).toUpperCase() + t.slice(1).toLowerCase()
}

// Relation line before the father's / spouse name: D/o for female members, else S/o
function relationPrefix(gender: string | null | undefined): string {
  const g = String(gender || "").trim().toLowerCase()
  return g === "female" || g === "f" ? "D/o" : "S/o"
}

function SummaryField({ label, value, mono = false }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`text-sm font-semibold break-words ${mono ? "font-mono tabular-nums" : ""}`}>{value || "---"}</dd>
    </div>
  )
}

// The one Member Summary card used on every screen. Screens pass their member
// data. Every screen uses "compact" (label/value rows, photo above signature, for the
// narrow right-hand column); "default" is kept for a wider placement.
export function MemberSummaryCard({
  memberInfo,
  variant = "default",
}: {
  memberInfo: MemberSummaryInfo | null
  variant?: "default" | "compact"
}) {
  // Member photo & signature, loaded by customer code (auth-checked by the documents API)
  const { docs, loading: docsLoading } = useCustomerDocuments(memberInfo?.customer_code)
  const [viewing, setViewing] = useState<{ src: string; kind: "photo" | "signature" } | null>(null)

  if (variant === "compact") {
    const typeLabel = memberTypeLabel(memberInfo?.member_type)
    return (
      <Card className="gap-4 shadow-none">
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Member Summary</CardTitle>
            <ViewMemberDetailsButton
              memberInfo={memberInfo}
              label="View Details"
              className="h-11 border-slate-300 bg-card px-4 text-base font-semibold dark:border-input"
            />
          </div>
        </CardHeader>
        <CardContent>
          {memberInfo ? (
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xl font-bold leading-tight break-words">{memberInfo.full_name || "---"}</p>
                {typeLabel && (
                  <Badge variant="secondary" className="mt-1 uppercase text-muted-foreground">{typeLabel}</Badge>
                )}
                {memberInfo.father_name && (
                  <p className="mt-1 text-sm break-words text-muted-foreground">
                    {relationPrefix(memberInfo.gender)}{" "}
                    <span className="font-semibold text-foreground">{memberInfo.father_name}</span>
                  </p>
                )}
                <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                  {[
                    ["Member No", memberInfo.membership_no],
                    ["Aadhaar", memberInfo.aadhaar_no],
                    ["Phone", memberInfo.mobile_no],
                    ["Ledger No", memberInfo.ledger_folio_number],
                  ].map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="whitespace-nowrap text-muted-foreground">{label}</dt>
                      <dd className="font-semibold tabular-nums break-words">{value || "---"}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="flex w-[5.75rem] shrink-0 flex-col items-center gap-3">
                <CustomerImageFrame
                  kind="photo"
                  doc={docs.photo}
                  loading={docsLoading}
                  onEnlarge={(src) => setViewing({ src, kind: "photo" })}
                  sizeClassName="h-[5.75rem] w-[5.75rem]"
                />
                <CustomerImageFrame
                  kind="signature"
                  doc={docs.signature}
                  loading={docsLoading}
                  onEnlarge={(src) => setViewing({ src, kind: "signature" })}
                  sizeClassName="h-12 w-[5.75rem]"
                />
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Search a member to see details</p>
          )}
          <CustomerImageViewer image={viewing} onClose={() => setViewing(null)} />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm font-medium">Member Summary</CardTitle>
          </div>
          <ViewMemberDetailsButton memberInfo={memberInfo} />
        </div>
      </CardHeader>
      <CardContent>
        {memberInfo ? (
          <div className="flex items-start gap-4">
            {/* Left: name, relation and member details. A container, so the details
                grid adapts to the card's width wherever the card is placed. */}
            <div className="@container min-w-0 flex-1 space-y-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-lg font-bold leading-tight break-words">{memberInfo.full_name || "---"}</p>
                  {memberTypeLabel(memberInfo.member_type) && (
                    <Badge variant="outline">{memberTypeLabel(memberInfo.member_type)}</Badge>
                  )}
                </div>
                {memberInfo.father_name && (
                  <p className="text-sm text-muted-foreground break-words">
                    {relationPrefix(memberInfo.gender)} {memberInfo.father_name}
                  </p>
                )}
              </div>
              <dl className="grid grid-cols-1 gap-x-4 gap-y-3 @[16rem]:grid-cols-2">
                <SummaryField label="Member No" value={memberInfo.membership_no} mono />
                <SummaryField label="Aadhaar Number" value={memberInfo.aadhaar_no} mono />
                <SummaryField label="Phone Number" value={memberInfo.mobile_no} mono />
                <SummaryField label="Ledger Folio No" value={memberInfo.ledger_folio_number} mono />
              </dl>
            </div>
            {/* Right: photo above signature, equal-width frames, centred */}
            <div className="flex w-24 shrink-0 flex-col items-center gap-3">
              <CustomerImageFrame
                kind="photo"
                doc={docs.photo}
                loading={docsLoading}
                onEnlarge={(src) => setViewing({ src, kind: "photo" })}
                sizeClassName={SUMMARY_PHOTO_SIZE}
              />
              <CustomerImageFrame
                kind="signature"
                doc={docs.signature}
                loading={docsLoading}
                onEnlarge={(src) => setViewing({ src, kind: "signature" })}
                sizeClassName={SUMMARY_SIGNATURE_SIZE}
              />
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Search a member to see details</p>
        )}
        <CustomerImageViewer image={viewing} onClose={() => setViewing(null)} />
      </CardContent>
    </Card>
  )
}

// "View Member Details" button and the member profile popup it opens. Used by the
// Member Summary card and by pages that show member details in their own card.
export function ViewMemberDetailsButton({
  memberInfo,
  className = "",
  label,
}: {
  memberInfo: MemberSummaryInfo | null
  className?: string
  /** Replaces the default icon and "View Member Details" text */
  label?: string
}) {
  const [viewMemberOpen, setViewMemberOpen] = useState(false)
  const [viewMemberTab, setViewMemberTab] = useState("personal")
  const [viewMemberProfile, setViewMemberProfile] = useState<MemberProfile | null>(null)
  const [viewMemberAssets, setViewMemberAssets] = useState<AccountAsset[]>([])
  const [viewMemberSummary, setViewMemberSummary] = useState<any>(null)
  const [viewMemberLoans, setViewMemberLoans] = useState<LoanAccount[]>([])
  const [viewMemberLoading, setViewMemberLoading] = useState(false)
  const [viewMemberError, setViewMemberError] = useState("")
  // Nominees load the first time the Nominees tab is opened
  const [nominees, setNominees] = useState<NomineeItem[]>([])
  const [nomineesLoading, setNomineesLoading] = useState(false)
  const [nomineesFor, setNomineesFor] = useState<string | null>(null)

  useEffect(() => {
    const no = memberInfo?.membership_no ? String(memberInfo.membership_no) : ""
    if (!viewMemberOpen || viewMemberTab !== "nominees" || !no || nomineesFor === no) return
    let cancelled = false
    setNomineesLoading(true)
    fetch(`/api/members/nominees?membership_no=${encodeURIComponent(no)}`, { credentials: "include" })
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setNominees(data.success ? data.nominees || [] : [])
      })
      .catch(() => {
        if (!cancelled) setNominees([])
      })
      .finally(() => {
        if (cancelled) return
        setNomineesLoading(false)
        setNomineesFor(no)
      })
    return () => {
      cancelled = true
    }
  }, [viewMemberOpen, viewMemberTab, memberInfo?.membership_no, nomineesFor])

  const handleViewMember = async () => {
    if (!memberInfo) return
    setViewMemberOpen(true)
    setViewMemberTab("personal")
    setViewMemberLoading(true)
    setViewMemberError("")
    setViewMemberProfile(null)
    setViewMemberAssets([])
    setViewMemberSummary(null)
    setViewMemberLoans([])
    setNominees([])
    setNomineesFor(null)

    try {
      const no = memberInfo.membership_no
      const [profileRes, accountsRes, loansRes] = await Promise.all([
        fetch(`/api/members/profile?membership_no=${no}`, { credentials: "include" }),
        fetch(`/api/members/accounts?membership_no=${no}`, { credentials: "include" }),
        fetch(`/api/loans/accounts?membershipNo=${no}`, { credentials: "include" }),
      ])
      const [profileData, accountsData, loansData] = await Promise.all([
        profileRes.json(),
        accountsRes.json(),
        loansRes.json(),
      ])
      if (profileData.found) setViewMemberProfile(profileData.profile)
      if (accountsData.success) {
        setViewMemberAssets(accountsData.assets || [])
        setViewMemberSummary(accountsData.summary)
      }
      if (loansData.accounts) setViewMemberLoans(loansData.accounts)
    } catch {
      setViewMemberError("Failed to load member details. Please try again.")
    } finally {
      setViewMemberLoading(false)
    }
  }

  return (
    <>
      {memberInfo && (
        <Button
          variant="outline"
          size="sm"
          onClick={handleViewMember}
          className={`h-7 gap-1.5 text-xs bg-transparent ${className}`}
        >
          {label ?? (
            <>
              <Eye className="h-3.5 w-3.5" />
              View Member Details
            </>
          )}
        </Button>
      )}

      {/* Member Profile Modal */}
      <Dialog open={viewMemberOpen} onOpenChange={setViewMemberOpen}>
        <DialogContent className="w-[95vw] max-w-4xl sm:max-w-4xl h-[min(85dvh,760px)] overflow-hidden flex flex-col gap-0 p-0">
          {/* Fixed header */}
          <div className="px-6 pt-6 pb-4 border-b shrink-0">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-teal-700 text-lg">
                <User className="h-5 w-5" />
                Member Profile
              </DialogTitle>
              <DialogDescription asChild>
                <div className="flex items-center gap-2 flex-wrap mt-1">
                  <span className="font-mono text-sm font-medium text-foreground">
                    {memberInfo?.membership_no}
                  </span>
                  <span className="text-muted-foreground">·</span>
                  <span className="text-sm">{memberInfo?.full_name}</span>
                  <Badge
                    variant="outline"
                    className={
                      memberInfo?.status === "ACTIVE"
                        ? "border-green-300 bg-green-50 text-green-700"
                        : "border-red-300 bg-red-50 text-red-700"
                    }
                  >
                    {memberInfo?.status}
                  </Badge>
                  {memberInfo?.member_type && (
                    <Badge variant="outline" className="border-teal-300 text-teal-700">
                      {memberInfo.member_type}
                    </Badge>
                  )}
                  {memberInfo?.membership_class && (
                    <Badge variant="secondary">{memberInfo.membership_class}</Badge>
                  )}
                </div>
              </DialogDescription>
            </DialogHeader>
          </div>

          {/* Loading / error */}
          {viewMemberLoading && (
            <div className="flex flex-1 items-center justify-center py-16">
              <Loader2 className="h-7 w-7 animate-spin text-teal-600" />
              <span className="ml-3 text-sm text-muted-foreground">Loading member details…</span>
            </div>
          )}
          {viewMemberError && !viewMemberLoading && (
            <div className="flex flex-1 items-center justify-center py-16">
              <p className="text-sm text-red-500">{viewMemberError}</p>
            </div>
          )}

          {/* Tabbed content */}
          {!viewMemberLoading && !viewMemberError && (
            <Tabs value={viewMemberTab} onValueChange={setViewMemberTab} className="flex flex-col flex-1 min-h-0 gap-0">
              <TabsList className="mx-6 mt-3 shrink-0 flex h-auto w-auto flex-wrap justify-start">
                <TabsTrigger value="personal" className="gap-1.5 text-xs">
                  <User className="h-3.5 w-3.5" />Personal
                </TabsTrigger>
                <TabsTrigger value="address" className="gap-1.5 text-xs">
                  <MapPin className="h-3.5 w-3.5" />Address & KYC
                </TabsTrigger>
                {/* Banker's perspective: loans are bank assets, deposits are bank liabilities */}
                <TabsTrigger value="assets" className="gap-1.5 text-xs">
                  <TrendingUp className="h-3.5 w-3.5" />Assets
                </TabsTrigger>
                <TabsTrigger value="liabilities" className="gap-1.5 text-xs">
                  <TrendingDown className="h-3.5 w-3.5" />Liabilities
                </TabsTrigger>
                <TabsTrigger value="nominees" className="gap-1.5 text-xs">
                  <Users className="h-3.5 w-3.5" />Nominees
                </TabsTrigger>
              </TabsList>

              {/* ── Personal ─────────────────────────────────────── */}
              <TabsContent value="personal" className="mt-0 flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-6 py-4 space-y-5">
                {viewMemberProfile ? (
                  <>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Personal Information</p>
                      <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                        {[
                          ["Full Name",       viewMemberProfile.full_name],
                          ["Father Name",     viewMemberProfile.father_name || "---"],
                          ["Date of Birth",   viewMemberProfile.date_of_birth || "---"],
                          ["Gender",          viewMemberProfile.gender ? viewMemberProfile.gender.charAt(0).toUpperCase() + viewMemberProfile.gender.slice(1) : "---"],
                          ["Mobile",          viewMemberProfile.mobile_no || "---"],
                          ["Email",           viewMemberProfile.customer_email || "---"],
                          ["Marital Status",  viewMemberProfile.marital_status || "---"],
                          ["Spouse Name",     viewMemberProfile.spouse_name || "---"],
                          ["Occupation",      viewMemberProfile.occupation || "---"],
                          ["Customer Type",   viewMemberProfile.customer_type || "---"],
                          ["Customer Code",   viewMemberProfile.customer_code?.trim() || "---"],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <p className="text-xs text-muted-foreground">{label}</p>
                            <p className="mt-0.5 text-sm font-medium break-all">{value}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="border-t pt-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Membership Information</p>
                      <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                        {[
                          ["Membership No",          viewMemberProfile.membership_no],
                          ["Member Type",            viewMemberProfile.member_type || "---"],
                          ["Membership Class",       viewMemberProfile.membership_class || "---"],
                          ["Status",                 viewMemberProfile.status || "---"],
                          ["Join Date",              viewMemberProfile.join_date || "---"],
                          ["Ledger Folio No",        viewMemberProfile.ledger_folio_number || "---"],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <p className="text-xs text-muted-foreground">{label}</p>
                            <p className="mt-0.5 text-sm font-medium">{value}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">No personal data available.</p>
                )}
              </TabsContent>

              {/* ── Address & KYC ────────────────────────────────── */}
              <TabsContent value="address" className="mt-0 flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-6 py-4 space-y-5">
                {viewMemberProfile ? (
                  <>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Current Address</p>
                      <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                        {[
                          ["House No",    viewMemberProfile.house_no || "---"],
                          ["Street",      viewMemberProfile.street || "---"],
                          ["Village",     viewMemberProfile.village || "---"],
                          ["Taluk",       viewMemberProfile.thaluk || "---"],
                          ["District",    viewMemberProfile.district || "---"],
                          ["State",       viewMemberProfile.state || "---"],
                          ["Pincode",     viewMemberProfile.pincode || "---"],
                          ["Phone",       viewMemberProfile.address_phone || "---"],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <p className="text-xs text-muted-foreground">{label}</p>
                            <p className="mt-0.5 text-sm font-medium">{value}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {[
                      viewMemberProfile.permanent_house_no, viewMemberProfile.permanent_street,
                      viewMemberProfile.permanent_village, viewMemberProfile.permanent_thaluk,
                      viewMemberProfile.permanent_district, viewMemberProfile.permanent_state,
                      viewMemberProfile.permanent_pincode,
                    ].some(Boolean) && (
                      <div className="border-t pt-4">
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Permanent Address</p>
                        <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                          {[
                            ["House No",    viewMemberProfile.permanent_house_no || "---"],
                            ["Street",      viewMemberProfile.permanent_street || "---"],
                            ["Village",     viewMemberProfile.permanent_village || "---"],
                            ["Taluk",       viewMemberProfile.permanent_thaluk || "---"],
                            ["District",    viewMemberProfile.permanent_district || "---"],
                            ["State",       viewMemberProfile.permanent_state || "---"],
                            ["Pincode",     viewMemberProfile.permanent_pincode || "---"],
                          ].map(([label, value]) => (
                            <div key={label}>
                              <p className="text-xs text-muted-foreground">{label}</p>
                              <p className="mt-0.5 text-sm font-medium">{value}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="border-t pt-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                        <ShieldCheck className="inline h-3.5 w-3.5 mr-1" />KYC Documents
                      </p>
                      <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                        {[
                          ["Aadhaar No",         viewMemberProfile.aadhaar_no || "---"],
                          ["PAN No",             viewMemberProfile.pan_no || "---"],
                          ["Ration No",          viewMemberProfile.ration_no || "---"],
                          ["Ration Card Type",   viewMemberProfile.ration_card_type || "---"],
                          ["Driving License",    viewMemberProfile.driving_license_no || "---"],
                          ["Passport No",        viewMemberProfile.passport_no || "---"],
                          ["EB Bill No",         viewMemberProfile.eb_bill_no || "---"],
                          [viewMemberProfile.other_document_name ? `Others (${viewMemberProfile.other_document_name})` : "Others",
                                                 viewMemberProfile.other_document_no || "---"],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <p className="text-xs text-muted-foreground">{label}</p>
                            <p className="mt-0.5 text-sm font-medium font-mono">{value}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">No address data available.</p>
                )}
              </TabsContent>

              {/* ── Bank Liabilities: member's savings, deposits & shares ── */}
              <TabsContent value="liabilities" className="mt-0 flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-6 py-4 space-y-4">
                {(() => {
                  // Subtotal per category (open accounts) and the grand total
                  const grouped = LIABILITY_GROUPS.map((g) => {
                    const items = viewMemberAssets.filter((a) => liabilityGroupOf(a.account_type) === g.key)
                    return { ...g, items, subtotal: sumOpen(items) }
                  })
                  const grandTotal = Math.round(grouped.reduce((t, g) => t + g.subtotal, 0) * 100) / 100
                  return (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {grouped.map((g) => (
                        <div key={g.key} className="rounded-lg border p-3 text-center">
                          <p className="text-xs text-muted-foreground">{g.label}</p>
                          <p className="mt-0.5 text-sm font-bold">{fmt(g.subtotal)}</p>
                        </div>
                      ))}
                      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-center text-red-700">
                        <p className="text-xs opacity-70">Total Liabilities</p>
                        <p className="mt-0.5 text-base font-bold">{fmt(grandTotal)}</p>
                      </div>
                    </div>
                  )
                })()}

                {viewMemberAssets.length > 0 ? (
                  <div className="rounded-lg border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/50">
                          <TableHead className="text-xs">Type</TableHead>
                          <TableHead className="text-xs">Account No</TableHead>
                          <TableHead className="text-xs">Scheme</TableHead>
                          <TableHead className="text-xs">Rate</TableHead>
                          <TableHead className="text-xs text-right">Balance</TableHead>
                          <TableHead className="text-xs">Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {LIABILITY_GROUPS.map((g) => {
                          const items = viewMemberAssets.filter((a) => liabilityGroupOf(a.account_type) === g.key)
                          if (items.length === 0) return null
                          return [
                            ...items.map((a, i) => (
                              <TableRow key={`${g.key}-${i}`}>
                                <TableCell className="text-xs">
                                  <Badge variant="secondary" className="text-xs font-normal">{a.account_type}</Badge>
                                </TableCell>
                                <TableCell className="font-mono text-xs">{a.account_number}</TableCell>
                                <TableCell className="text-xs">{a.scheme_name}</TableCell>
                                <TableCell className="text-xs">{a.interest_rate ? `${a.interest_rate}%` : "---"}</TableCell>
                                <TableCell className="text-xs text-right font-semibold">{fmt(a.balance)}</TableCell>
                                <TableCell className="text-xs">
                                  <span className={`font-medium ${a.status === "ACTIVE" ? "text-green-600" : "text-muted-foreground"}`}>
                                    {a.status}
                                  </span>
                                </TableCell>
                              </TableRow>
                            )),
                            <TableRow key={`${g.key}-subtotal`} className="bg-muted/30">
                              <TableCell colSpan={4} className="text-xs font-semibold">Subtotal — {g.label}</TableCell>
                              <TableCell className="text-xs text-right font-bold">{fmt(sumOpen(items))}</TableCell>
                              <TableCell />
                            </TableRow>,
                          ]
                        })}
                      </TableBody>
                      <TableFooter>
                        <TableRow>
                          <TableCell colSpan={4} className="text-xs font-bold">Total Liabilities</TableCell>
                          <TableCell className="text-xs text-right font-bold text-red-700">{fmt(sumOpen(viewMemberAssets))}</TableCell>
                          <TableCell />
                        </TableRow>
                      </TableFooter>
                    </Table>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-10 text-center text-muted-foreground">
                    <TrendingUp className="h-8 w-8 opacity-20 mb-2" />
                    <p className="text-sm">No savings, deposit or share accounts found for this member.</p>
                  </div>
                )}
              </TabsContent>

              {/* ── Bank Assets: member's loans & outstanding balances ── */}
              <TabsContent value="assets" className="mt-0 flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-6 py-4 space-y-4">
                {viewMemberLoans.length > 0 ? (
                  <>
                    <div className="grid grid-cols-3 gap-3">
                      {(() => {
                        const activeLoans = viewMemberLoans.filter(l => l.application_status === "ACTIVE")
                        const totalOutstanding = viewMemberLoans.reduce((s, l) => s + Number(l.outstanding_balance || 0), 0)
                        const totalOverdue = viewMemberLoans.reduce((s, l) => s + Number(l.overdue_installments || 0), 0)
                        return [
                          { label: "Active Loans",       value: String(activeLoans.length),  color: "text-orange-700 bg-orange-50 border-orange-200" },
                          { label: "Total Outstanding",  value: fmt(totalOutstanding),        color: "text-teal-700 bg-teal-50 border-teal-200" },
                          { label: "Overdue EMIs",       value: String(totalOverdue),         color: totalOverdue > 0 ? "text-red-700 bg-red-50 border-red-200" : "text-green-700 bg-green-50 border-green-200" },
                        ].map(({ label, value, color }) => (
                          <div key={label} className={`rounded-lg border p-3 text-center ${color}`}>
                            <p className="text-xs opacity-70">{label}</p>
                            <p className="text-base font-bold mt-0.5">{value}</p>
                          </div>
                        ))
                      })()}
                    </div>

                    <div className="rounded-lg border overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/50">
                            <TableHead className="text-xs">Loan Scheme</TableHead>
                            <TableHead className="text-xs text-right">Sanctioned</TableHead>
                            <TableHead className="text-xs text-right">Outstanding</TableHead>
                            <TableHead className="text-xs text-right">EMI</TableHead>
                            <TableHead className="text-xs">EMIs Paid</TableHead>
                            <TableHead className="text-xs">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {viewMemberLoans.map((loan, i) => (
                            <TableRow key={i}>
                              <TableCell className="text-xs">
                                <p className="font-medium">{loan.scheme_name}</p>
                                {loan.sanction_date && <p className="text-muted-foreground text-xs">{formatDate(loan.sanction_date)}</p>}
                              </TableCell>
                              <TableCell className="text-xs text-right">{fmt(loan.sanctioned_amount)}</TableCell>
                              <TableCell className="text-xs text-right font-semibold text-red-600">{fmt(loan.outstanding_balance)}</TableCell>
                              <TableCell className="text-xs text-right">{fmt(loan.emi_amount)}</TableCell>
                              <TableCell className="text-xs">
                                {loan.paid_installments}/{loan.total_installments}
                                {Number(loan.overdue_installments) > 0 && (
                                  <span className="ml-1 text-red-500">({loan.overdue_installments} overdue)</span>
                                )}
                              </TableCell>
                              <TableCell className="text-xs">
                                <span className={`font-medium ${loan.application_status === "ACTIVE" ? "text-green-600" : loan.application_status === "OVERDUE" ? "text-red-600" : "text-muted-foreground"}`}>
                                  {loan.application_status}
                                </span>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                        <TableFooter>
                          <TableRow>
                            <TableCell className="text-xs font-bold">Total Assets (Loans)</TableCell>
                            <TableCell className="text-xs text-right font-bold">
                              {fmt(viewMemberLoans.reduce((t, l) => t + Number(l.sanctioned_amount || 0), 0))}
                            </TableCell>
                            <TableCell className="text-xs text-right font-bold text-red-600">
                              {fmt(viewMemberLoans.reduce((t, l) => t + Number(l.outstanding_balance || 0), 0))}
                            </TableCell>
                            <TableCell className="text-xs text-right font-bold">
                              {fmt(viewMemberLoans.reduce((t, l) => t + Number(l.emi_amount || 0), 0))}
                            </TableCell>
                            <TableCell colSpan={2} />
                          </TableRow>
                        </TableFooter>
                      </Table>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center justify-center py-10 text-center text-muted-foreground">
                    <TrendingDown className="h-8 w-8 opacity-20 mb-2" />
                    <p className="text-sm">No loan accounts found for this member.</p>
                  </div>
                )}
              </TabsContent>

              {/* ── Nominees ─────────────────────────────────────── */}
              <TabsContent value="nominees" className="mt-0 flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-6 py-4">
                {nomineesLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                    <span className="ml-2 text-sm text-muted-foreground">Loading nominees…</span>
                  </div>
                ) : nominees.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center text-muted-foreground">
                    <Users className="h-8 w-8 opacity-20 mb-2" />
                    <p className="text-sm">No nominees registered for this member.</p>
                  </div>
                ) : (
                  <div className="rounded-lg border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/50">
                          <TableHead className="text-xs">Account</TableHead>
                          <TableHead className="text-xs">Nominee Name</TableHead>
                          <TableHead className="text-xs">Relation</TableHead>
                          <TableHead className="text-xs">DOB / Age</TableHead>
                          <TableHead className="text-xs">Gender</TableHead>
                          <TableHead className="text-xs">Member</TableHead>
                          <TableHead className="text-xs">Phone</TableHead>
                          <TableHead className="text-xs">Address</TableHead>
                          <TableHead className="text-xs text-right">Share %</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {nominees.map((n, i) => (
                          <TableRow key={`${n.account_number}-${i}`}>
                            <TableCell className="text-xs">
                              <p className="font-mono">{n.account_number}</p>
                              {n.account_type && <p className="text-muted-foreground">{n.account_type}</p>}
                            </TableCell>
                            <TableCell className="text-xs font-medium">{n.nominee_name || "---"}</TableCell>
                            <TableCell className="text-xs capitalize">{n.nominee_relation || "---"}</TableCell>
                            <TableCell className="whitespace-nowrap text-xs">
                              {formatDate(n.nominee_dob, "---")}
                              {n.nominee_age != null && <span className="text-muted-foreground"> · {n.nominee_age} yrs</span>}
                            </TableCell>
                            <TableCell className="text-xs capitalize">{n.nominee_gender || "---"}</TableCell>
                            <TableCell className="text-xs">{n.is_member ? `Yes${n.member_id ? ` (${n.member_id})` : ""}` : "No"}</TableCell>
                            <TableCell className="whitespace-nowrap font-mono text-xs">{n.nominee_phone || "---"}</TableCell>
                            <TableCell className="max-w-[200px] text-xs">{n.nominee_address || "---"}</TableCell>
                            <TableCell className="text-right text-xs">
                              {n.nominee_percentage != null ? `${n.nominee_percentage}%` : "---"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </TabsContent>
            </Tabs>
          )}

          {/* Footer (always shown so the popup layout stays the same while loading) */}
          <div className="px-6 py-3 border-t shrink-0 flex justify-end">
            <Button variant="outline" size="sm" onClick={() => setViewMemberOpen(false)} className="bg-transparent">
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
