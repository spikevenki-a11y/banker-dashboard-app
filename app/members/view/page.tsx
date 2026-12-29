"use client"

import { formatDate, formatDateTime } from "@/lib/date-format"
import { useState, useEffect, useMemo } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { LensInput } from "@/components/lens-input"
import { MemberLookupDialog } from "@/components/lookups/member-lookup"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  ArrowLeft,
  Search,
  User,
  Phone,
  Mail,
  MapPin,
  CreditCard,
  FileText,
  Calendar,
  Shield,
  Building2,
  Users,
  Hash,
  Eye,
  Wallet,
  Loader2,
  PiggyBank,
  Landmark,
  TrendingUp,
  TrendingDown,
  Banknote,
  Pencil,
  CheckCircle2,
  Book,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  AlertCircle,
  History,
  Lock,
} from "lucide-react"
import {
  CUSTOMER_IMAGE_ACCEPT,
  CustomerImageFrame,
  CustomerImageViewer,
  uploadCustomerDocument,
  useCustomerDocuments,
} from "@/components/customer-photo-signature"
import {
  MEMBER_EDIT_SECTIONS,
  MEMBER_FIELD_LABELS,
  normalizePan,
  pickSectionFields,
  validatePan,
  validateMemberSection,
  memberSectionRequiredErrors,
  type MemberEditSection,
} from "@/lib/member-profile-validation"
import {
  addressFieldErrors,
  kycFieldErrors,
  personalFieldErrors,
  isOtherDocumentNoRequired,
  isPanRequired,
  isRationCardTypeRequired,
  isSpouseRequired,
  permanentMatchesCurrent,
  withPermanentFromCurrent,
  type FieldErrors,
} from "@/lib/customer-required-fields"
import { usePanIncomeLimit } from "@/hooks/usePanIncomeLimit"
import { useCustomerAgeRules } from "@/hooks/useCustomerAgeRules"
import { customerAge, dobError } from "@/lib/customer-age"
import { formatAmount, formatCount, formatCurrency } from "@/lib/number-format"
import type { ShareHistory } from "@/lib/share-history"
import { NomineeEditor, nomineeTotals, type NomineeEntry } from "@/components/nominee-editor"
import { duplicateNomineeError, type NomineeRecord } from "@/lib/member-nominee-history"
import { popup } from "@/lib/popup"
import { Checkbox } from "@/components/ui/checkbox"

// GET /api/members/share-history
type ShareHistoryResponse = ShareHistory & {
  membership_no: string
  face_value: number | null
  /** member_shares.share_balance (the balance on the Liabilities row) */
  share_balance: number | null
}

type MemberData = {
  caste_category: string
  customer_code: string
  membership_class: string
  member_type: string
  membership_no: string
  ledger_folio_number: string
  board_resolution_number: string
  boardresolutiondate: string
  status: string
  full_name: string
  father_name: string
  gender: string
  date_of_birth: string
  customer_type: string
  spouse_name: string
  mobile_no: string
  email: string
  house_no: string
  street: string
  village: string
  thaluk: string
  district: string
  state: string
  pincode: string
  phone_no: string
  aadhaar_no: string
  pan_no: string
  ration_no: string
  driving_license_no: string
  // Additional saved customer details (Create Customer form)
  join_date?: string
  board_resolution_date?: string
  alt_mobile_no?: string
  marital_status?: string
  blood_group?: string
  occupation?: string
  qualification?: string
  qualification_details?: string
  dccb_account_number?: string
  address_email?: string
  permanent_house_no?: string
  permanent_street?: string
  permanent_village?: string
  permanent_thaluk?: string
  permanent_district?: string
  permanent_state?: string
  permanent_pincode?: string
  permanent_phone_no?: string
  ration_card_type?: string
  passport_no?: string
  eb_bill_no?: string
  other_document_name?: string
  other_document_no?: string
  religion?: string | null
  annual_income?: string | number | null
  dccb_branch?: string | null
  voter_id?: string | null
}

// Annual income as ₹ with Indian digit grouping; empty (shown as "—") when not recorded
function formatAnnualIncome(v?: string | number | null) {
  if (v === null || v === undefined || String(v).trim() === "") return ""
  const n = Number(v)
  return Number.isFinite(n) ? `${formatCurrency(n)}` : String(v)
}

// Edit history sections: the profile tabs, plus nominee changes (scripts/112)
type HistorySection = MemberEditSection | "nominees"
const historySectionLabel = (s: HistorySection) => (s === "nominees" ? "Nominees" : MEMBER_EDIT_SECTIONS[s].label)

type EditHistoryRow = {
  id: string
  change_id: string
  section: HistorySection
  field_name: string
  old_value: string | null
  new_value: string | null
  changed_by_name: string | null
  changed_at: string
}

type NomineeItem = {
  account_number: string
  account_type?: "Membership" | "Savings" | "Deposit"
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

type AccountItem = {
  account_type: string
  account_number: string
  scheme_name: string
  balance: number
  status: string
  opening_date: string
  interest_rate: number
  close_date?: string
  extra?: Record<string, any> | null
}

type AccountSummary = {
  total_assets: number
  total_liabilities: number
  net_worth: number
  total_accounts: number
}

type SearchFields = {
  membership_no: string
  member_name: string
  father_name: string
  phone_number: string
  aadhaar_number: string
  ledger_folio_number: string
}

export default function ViewMemberPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const membershipNoFromParams = searchParams.get("membership_no")
  const { user } = useAuth()
  const [searchFields, setSearchFields] = useState<SearchFields>({
    membership_no: membershipNoFromParams || "",
    member_name: "",
    father_name: "",
    phone_number: "",
    aadhaar_number: "",
    ledger_folio_number: "",
  })
  const [members, setMembers] = useState<MemberData[]>([])
  const [memberLookupOpen, setMemberLookupOpen] = useState(false)
  const [selectedMember, setSelectedMember] = useState<MemberData | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [activeTab, setActiveTab] = useState<"personal" | "address" | "kyc" | "nominees" | "accounts">("personal")
  const [assets, setAssets] = useState<AccountItem[]>([])
  const [liabilities, setLiabilities] = useState<AccountItem[]>([])
  const [accountSummary, setAccountSummary] = useState<AccountSummary | null>(null)
  const [isLoadingAccounts, setIsLoadingAccounts] = useState(false)
  const [accountsLoaded, setAccountsLoaded] = useState(false)
  const [nominees, setNominees] = useState<NomineeItem[]>([])
  const [isLoadingNominees, setIsLoadingNominees] = useState(false)
  const [nomineesLoaded, setNomineesLoaded] = useState(false)

  // Photo & signature of the selected member (customer_documents)
  const memberDocs = useCustomerDocuments(selectedMember?.customer_code)
  // Enlarged photo/signature
  const [viewingImage, setViewingImage] = useState<{ src: string; kind: "photo" | "signature" } | null>(null)
  const [docUploading, setDocUploading] = useState<"PHOTO" | "SIGNATURE" | null>(null)
  const [docMsg, setDocMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const handleDocUpload = async (type: "PHOTO" | "SIGNATURE", file: File | undefined) => {
    if (!file || !selectedMember || docUploading) return
    setDocUploading(type)
    setDocMsg(null)
    const result = await uploadCustomerDocument(selectedMember.customer_code, type, file)
    if (result.ok) {
      memberDocs.setDocument(result.document)
      setDocMsg({ type: "success", text: result.message })
    } else {
      setDocMsg({ type: "error", text: result.error })
    }
    setDocUploading(null)
  }

  // Edit unlocks the fields in place (same form as the read-only view)
  const [isEditing, setIsEditing] = useState(false)
  const [editForm, setEditForm] = useState<any>({})
  // Values when Edit was clicked (updated as sections save): Save sends only changed sections
  const [editBaseline, setEditBaseline] = useState<any>({})
  const [isSaving, setIsSaving] = useState(false)
  const [editMsg, setEditMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)
  // Mandatory fields: tabs whose Update was tried show their missing fields in red
  const panIncomeLimit = usePanIncomeLimit()
  // Date of birth rules: business date and Customer Age Validation limits (Settings → Configurations)
  const { ageLimits, businessDate } = useCustomerAgeRules()
  const [editSameAddress, setEditSameAddress] = useState(false)
  const [checkedEditSections, setCheckedEditSections] = useState<MemberEditSection[]>([])
  const editRuleOptions = {
    sameAsCurrent: editSameAddress,
    annualIncome: selectedMember?.annual_income,
    panIncomeLimit,
    // An unchanged stored date of birth is accepted as it is (same as the server)
    ageLimits,
    asOf: businessDate,
    savedDob: selectedMember?.date_of_birth ?? null,
  }
  // Read-only view: mandatory fields that are empty on this (older) record, by field key
  const missingBySection = useMemo(() => {
    const out: Record<"personal" | "address" | "kyc", string[]> = { personal: [], address: [], kyc: [] }
    if (!selectedMember) return out
    const m = selectedMember as unknown as Record<string, unknown>
    const empty = (k: string) => String(m[k] ?? "").trim() === ""
    out.personal = Object.keys({
      ...(empty("full_name") ? { full_name: "" } : {}),
      ...personalFieldErrors(m),
    })
    out.address = Object.keys(addressFieldErrors(m)).filter(empty) // format errors are not "Not provided"
    out.kyc = Object.keys(
      kycFieldErrors(m, { requireAadhaar: true, annualIncome: selectedMember.annual_income, panIncomeLimit })
    )
    return out
  }, [selectedMember, panIncomeLimit])
  const isMissing = (k: string) =>
    missingBySection.personal.includes(k) || missingBySection.address.includes(k) || missingBySection.kyc.includes(k)

  // Mandatory-field errors of these sections, keyed by field. An empty field reads
  // "Please enter <field>." / "Please select <field>."; other rule errors keep their own text.
  const requiredErrorsFor = (sections: MemberEditSection[]): FieldErrors => {
    const out: FieldErrors = {}
    for (const sec of sections) {
      const errs = memberSectionRequiredErrors(sec, pickSectionFields(sec, editForm), editRuleOptions)
      for (const [k, msg] of Object.entries(errs)) {
        const empty = String(editForm[k] ?? "").trim() === ""
        out[k] = (empty && missingFieldMessage(k)) || msg
      }
    }
    return out
  }
  const editErrors: FieldErrors = requiredErrorsFor(checkedEditSections)

  // Field to focus once its tab has rendered (first missing field on Save)
  const [focusField, setFocusField] = useState<string | null>(null)
  useEffect(() => {
    if (!focusField) return
    const el = document.getElementById(fieldId(focusField))
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" })
      el.focus({ preventScroll: true })
    }
    setFocusField(null)
  }, [focusField, activeTab])

  // One form field: a read-only box, or (in Edit, unless locked) the input in the same place
  const field = (p: FieldSpec) => {
    if (isEditing && !p.locked) {
      const error = p.error ?? editErrors[p.k]
      return p.options ? (
        <EditSelect key={p.k} label={p.label} k={p.k} form={editForm} onChange={ef} options={p.options} required={p.required} error={error} />
      ) : (
        <EditInput
          key={p.k} label={p.label} k={p.k} form={editForm} onChange={ef}
          type={p.type} digits={p.digits} max={p.max} required={p.required} error={error}
        />
      )
    }
    const value = p.view !== undefined ? p.view : (selectedMember as unknown as Record<string, unknown> | null)?.[p.k]
    return (
      <ViewField
        key={p.k}
        label={p.label}
        value={value === null || value === undefined ? "" : String(value)}
        mono={p.mono}
        capitalize={p.capitalize}
        missing={!isEditing && isMissing(p.k)}
        locked={isEditing}
      />
    )
  }

  // Number input of a KYC row (only in Edit)
  const kycInput = (
    k: string,
    o: {
      mono?: boolean; maxLength?: number; placeholder?: string; transform?: (v: string) => string
      ariaLabel?: string; invalid?: boolean; keepSpaces?: boolean
    } = {}
  ) => {
    if (!isEditing) return undefined
    const invalid = o.invalid ?? !!editErrors[k]
    return (
      <Input
        id={fieldId(k)}
        aria-label={o.ariaLabel ?? MEMBER_FIELD_LABELS[k] ?? k}
        aria-invalid={invalid ? true : undefined}
        placeholder={o.placeholder}
        maxLength={o.maxLength}
        value={editForm[k] ?? ""}
        onChange={(e) => {
          // Document numbers carry no spaces (same as Enroll Member)
          const v = o.keepSpaces ? e.target.value : e.target.value.replace(/\s/g, "")
          ef(k, o.transform ? o.transform(v) : v)
        }}
        className={`h-8 text-sm ${o.mono ? "font-mono" : ""} ${invalid ? "border-destructive focus-visible:ring-destructive" : ""}`}
      />
    )
  }

  // Edit history (read-only)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historySection, setHistorySection] = useState<HistorySection | "">("")
  const [historyRows, setHistoryRows] = useState<EditHistoryRow[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState("")

  const loadHistory = async (section: HistorySection | "") => {
    if (!selectedMember) return
    setHistorySection(section)
    setHistoryLoading(true)
    setHistoryError("")
    try {
      const qs = new URLSearchParams({ membership_no: String(selectedMember.membership_no) })
      if (section) qs.set("section", section)
      const res = await fetch(`/api/members/edit-history?${qs}`, { credentials: "include" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to load edit history.")
      setHistoryRows(data.history || [])
      if (data.not_configured) setHistoryError("Edit history is not set up yet.")
    } catch (e: any) {
      setHistoryRows([])
      setHistoryError(e?.message || "Failed to load edit history.")
    } finally {
      setHistoryLoading(false)
    }
  }

  const openHistory = (section: HistorySection | "" = "") => {
    setHistoryOpen(true)
    loadHistory(section)
  }

  // Share Capital transaction history (read-only)
  const [shareHistoryOpen, setShareHistoryOpen] = useState(false)
  const [shareHistory, setShareHistory] = useState<ShareHistoryResponse | null>(null)
  const [shareHistoryLoading, setShareHistoryLoading] = useState(false)
  const [shareHistoryError, setShareHistoryError] = useState("")

  // Edit Member → Nominees: the membership's own nominees, edited with the Enroll Member
  // nominee form and saved on their own (PUT /api/members/nominees). Kept while moving
  // between tabs; Cancel / leaving edit mode discards them.
  const [editNominees, setEditNominees] = useState<NomineeEntry[]>([])
  const [editNomineesBaseline, setEditNomineesBaseline] = useState("[]")
  const [editNomineesLoaded, setEditNomineesLoaded] = useState(false)
  const [editNomineesLoading, setEditNomineesLoading] = useState(false)
  const [editNomineesError, setEditNomineesError] = useState("")
  const [nomineeDraftOpen, setNomineeDraftOpen] = useState(false)
  const [savingNominees, setSavingNominees] = useState(false)

  const toNomineeEntries = (rows: NomineeRecord[]): NomineeEntry[] =>
    rows.map((n) => ({
      id: n.id,
      name: n.name,
      relation: n.relation,
      is_member: n.is_member,
      membership_id: n.member_id,
      dob: n.dob,
      gender: n.gender,
      age: n.age,
      address: n.address,
      phone: n.phone,
      percentage: n.percentage,
      guardian_name: n.guardian_name,
    }))

  const resetEditNominees = () => {
    setEditNominees([])
    setEditNomineesBaseline("[]")
    setEditNomineesLoaded(false)
    setEditNomineesError("")
    setNomineeDraftOpen(false)
  }

  const loadEditNominees = async (membershipNo: string) => {
    setEditNomineesLoading(true)
    setEditNomineesError("")
    try {
      const qs = new URLSearchParams({ membership_no: membershipNo, for_edit: "1" })
      const res = await fetch(`/api/members/nominees?${qs}`, { credentials: "include" })
      if (res.status === 401) {
        router.push("/login")
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to load nominees.")
      const entries = toNomineeEntries(data.nominees || [])
      setEditNominees(entries)
      setEditNomineesBaseline(JSON.stringify(entries))
      setEditNomineesLoaded(true)
    } catch (e: unknown) {
      setEditNomineesError(e instanceof Error ? e.message : "Failed to load nominees.")
    } finally {
      setEditNomineesLoading(false)
    }
  }

  // In edit mode the membership's own nominees are in the editor; the table keeps the rest
  const shownNominees = isEditing ? nominees.filter((n) => n.account_type !== "Membership") : nominees

  const nomineesDirty = editNomineesLoaded && JSON.stringify(editNominees) !== editNomineesBaseline
  const editNomineeTotals = nomineeTotals(editNominees)
  const nomineeSaveBlocker = nomineeDraftOpen
    ? "Click Add Nominee / Update Nominee to add what you entered, or clear the form."
    : !editNomineeTotals.ok
      ? `Nominee shares total ${editNomineeTotals.total}%. They must add up to exactly 100%.`
      : duplicateNomineeError(editNominees) || ""

  const saveNominees = async () => {
    if (!selectedMember || !nomineesDirty || savingNominees) return
    if (nomineeSaveBlocker) {
      popup.warning(nomineeSaveBlocker)
      return
    }
    const membershipNo = String(selectedMember.membership_no)
    await popup.confirm({
      title: "Save Nominees",
      message:
        editNominees.length === 0
          ? `Remove all nominees of member ${membershipNo}?`
          : `Save ${editNominees.length} nominee${editNominees.length !== 1 ? "s" : ""} (total ${editNomineeTotals.total}%) for member ${membershipNo}?`,
      confirmText: "Save",
      destructive: editNominees.length === 0,
      onConfirm: async () => {
        setSavingNominees(true)
        try {
          const res = await fetch("/api/members/nominees", {
            method: "PUT",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ membership_no: membershipNo, nominees: editNominees }),
          })
          if (res.status === 401) {
            router.push("/login")
            return
          }
          const data = await res.json().catch(() => ({}))
          if (!res.ok || !data.success) {
            popup.error(data.error || "Failed to update nominee details.")
            return
          }
          // Saved rows get new ids: reload the editor and the read-only list from the response
          const entries = toNomineeEntries(data.nominees || [])
          setEditNominees(entries)
          setEditNomineesBaseline(JSON.stringify(entries))
          setNomineesLoaded(false)
          popup.success(data.message || "Nominee details updated successfully.")
        } catch {
          popup.error("Failed to update nominee details. Please try again.")
        } finally {
          setSavingNominees(false)
        }
      },
    })
  }

  useEffect(() => {
    if (isEditing && activeTab === "nominees" && selectedMember && !editNomineesLoaded && !editNomineesLoading && !editNomineesError) {
      loadEditNominees(String(selectedMember.membership_no))
    }
  }, [isEditing, activeTab, selectedMember, editNomineesLoaded, editNomineesLoading, editNomineesError]) // eslint-disable-line react-hooks/exhaustive-deps

  const openShareHistory = async () => {
    if (!selectedMember) return
    setShareHistoryOpen(true)
    setShareHistory(null)
    setShareHistoryError("")
    setShareHistoryLoading(true)
    try {
      const qs = new URLSearchParams({ membership_no: String(selectedMember.membership_no) })
      const res = await fetch(`/api/members/share-history?${qs}`, { credentials: "include" })
      if (res.status === 401) {
        router.push("/login")
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to load share capital history.")
      setShareHistory(data as ShareHistoryResponse)
    } catch (e: unknown) {
      setShareHistoryError(e instanceof Error ? e.message : "Failed to load share capital history.")
    } finally {
      setShareHistoryLoading(false)
    }
  }


  const openEdit = (member: MemberData) => {
    const form = {
      // personal
      full_name: member.full_name || "",
      father_name: member.father_name || "",
      spouse_name: member.spouse_name || "",
      date_of_birth: member.date_of_birth || "",
      gender: member.gender || "",
      mobile_no: member.mobile_no || "",
      email: member.email || "",
      occupation: member.occupation || "",
      marital_status: member.marital_status || "",
      caste: "",
      // blood_group: "",
      caste_category: member.caste_category || "",
      religion: member.religion || "",
      alt_mobile_no: member.alt_mobile_no || "",
      qualification: member.qualification || "",
      qualification_details: member.qualification_details || "",
      dccb_account_number: member.dccb_account_number || "",
      // address
      house_no: member.house_no || "",
      street: member.street || "",
      village: member.village || "",
      thaluk: member.thaluk || "",
      district: member.district || "",
      state: member.state || "",
      pincode: member.pincode || "",
      phone_no: member.phone_no || "",
      permanent_house_no: member.permanent_house_no || "",
      permanent_street: member.permanent_street || "",
      permanent_village: member.permanent_village || "",
      permanent_thaluk: member.permanent_thaluk || "",
      permanent_district: member.permanent_district || "",
      permanent_state: member.permanent_state || "",
      permanent_pincode: member.permanent_pincode || "",
      permanent_phone_no: member.permanent_phone_no || "",
      // kyc
      pan_no: member.pan_no || "",
      ration_no: member.ration_no || "",
      ration_card_type: member.ration_card_type || "",
      voter_id: member.voter_id || "",
      passport_no: member.passport_no || "",
      eb_bill_no: member.eb_bill_no || "",
      other_document_name: member.other_document_name || "",
      other_document_no: member.other_document_no || "",
      driving_license_no: member.driving_license_no || "",
      // membership
      ledger_folio_number: member.ledger_folio_number || "",
      board_resolution_number: member.board_resolution_number || "",
      board_resolution_date: member.board_resolution_date || "",
    }
    setEditForm(form)
    setEditBaseline(form)
    setEditMsg(null)
    setCheckedEditSections([])
    setEditSameAddress(permanentMatchesCurrent(member as unknown as Record<string, unknown>))
    setDocMsg(null)
    resetEditNominees()
    setIsEditing(true)
    // Editable fields are on these three tabs
    if (activeTab === "nominees" || activeTab === "accounts") setActiveTab("personal")
  }

  // Edit footer: Previous / Next step through the tabs (DETAIL_TABS order). Only the tab
  // changes — the edit form is kept as entered and nothing is saved.
  const activeTabIndex = DETAIL_TABS.findIndex((t) => t.key === activeTab)
  const goToTab = (step: -1 | 1) => {
    const target = DETAIL_TABS[activeTabIndex + step]
    if (target) setActiveTab(target.key)
  }

  const cancelEdit = () => {
    resetEditNominees()
    setIsEditing(false)
    setEditMsg(null)
    setCheckedEditSections([])
  }

  const ef = (key: string, value: string) => {
    setEditForm((prev: any) => ({ ...prev, [key]: value }))
    setEditMsg((prev) => (prev?.type === "error" ? null : prev))
  }

  // What one section would send to /api/members/profile
  const sectionPayload = (section: MemberEditSection) => {
    let data = pickSectionFields(section, editForm)
    const sameAsCurrent = section === "address" && editSameAddress
    if (sameAsCurrent) data = withPermanentFromCurrent(data)
    if (section === "kyc") {
      data.pan_no = data.pan_no.toUpperCase()
      data.passport_no = data.passport_no.toUpperCase()
      data.voter_id = data.voter_id.toUpperCase()
    }
    return { data, sameAsCurrent }
  }

  // Save: each section with a change is validated, then saved in order (personal first, so the
  // KYC PAN check on the server sees the new name). A section that fails stops the save and
  // opens its tab; sections already saved stay saved.
  const handleSave = async () => {
    if (!selectedMember || isSaving) return
    const changed = EDIT_TAB_ORDER.filter((sec) => {
      const { data } = sectionPayload(sec)
      return JSON.stringify(data) !== JSON.stringify(pickSectionFields(sec, editBaseline))
    })
    if (changed.length === 0) {
      setIsEditing(false)
      setEditMsg({ type: "success", text: "No changes to save." })
      return
    }

    setCheckedEditSections(changed)

    // Mandatory fields first: name the first missing field, open its tab and focus it
    // (every missing field is outlined in red)
    for (const sec of changed) {
      const [firstKey, message] = Object.entries(requiredErrorsFor([sec]))[0] ?? []
      if (firstKey) {
        setEditMsg({ type: "error", text: message })
        setActiveTab(SECTION_TAB[sec])
        setFocusField(firstKey)
        return
      }
    }

    const holderName = changed.includes("personal") ? editForm.full_name : selectedMember.full_name
    for (const sec of changed) {
      const error = validateMemberSection(sec, sectionPayload(sec).data, holderName, editRuleOptions)
      if (error) {
        setEditMsg({ type: "error", text: error })
        setActiveTab(SECTION_TAB[sec])
        return
      }
    }

    setIsSaving(true)
    setEditMsg(null)
    const saved: string[] = []
    try {
      for (const sec of changed) {
        const { data, sameAsCurrent } = sectionPayload(sec)
        const res = await fetch("/api/members/profile", {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ membership_no: selectedMember.membership_no, section: sec, data, same_as_current: sameAsCurrent }),
        })
        const result = await res.json().catch(() => ({}))
        if (!res.ok) {
          setActiveTab(SECTION_TAB[sec])
          throw new Error(result.error || `Failed to update ${MEMBER_EDIT_SECTIONS[sec].label.toLowerCase()}.`)
        }
        // Reflect the saved values locally (field keys match MemberData)
        setEditBaseline((prev: any) => ({ ...prev, ...data }))
        setSelectedMember((prev) => (prev ? { ...prev, ...data } : prev))
        setMembers((prev) =>
          prev.map((m) => (m.membership_no === selectedMember.membership_no ? { ...m, ...data } : m))
        )
        saved.push(MEMBER_EDIT_SECTIONS[sec].label)
      }
      setIsEditing(false)
      setCheckedEditSections([])
      setEditMsg({ type: "success", text: `${saved.join(", ")} updated successfully.` })
    } catch (err: any) {
      const done = saved.length ? ` (${saved.join(", ")} saved.)` : ""
      setEditMsg({ type: "error", text: `${err?.message || "Update failed. Please try again."}${done}` })
    } finally {
      setIsSaving(false)
    }
  }

  // Leaving the member (Back, another member, new search) ends editing
  useEffect(() => {
    setIsEditing(false)
    setEditMsg(null)
  }, [selectedMember?.membership_no])

  // Runs the search with the fields on screen (or, after a lens Select, the updated fields)
  const handleSearch = async (fields: SearchFields = searchFields) => {
    setIsSearching(true)
    setHasSearched(true)
    setSelectedMember(null)
    setPage(1)
    try {
      const res = await fetch("/api/memberships/view_member", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      })
      const data = await res.json()
      if (res.ok && data.found && data.memberData) {
        setMembers(data.memberData)
      } else {
        setMembers([])
      }
    } catch {
      setMembers([])
    } finally {
      setIsSearching(false)
    }
  }

  // Auto-load a member when arriving with ?membership_no= (e.g. from Savings > View Account)
  useEffect(() => {
    if (!membershipNoFromParams) return

    const loadMemberByMembershipNo = async (no: string) => {
      setIsSearching(true)
      setHasSearched(true)
      setSelectedMember(null)
      setPage(1)
      try {
        const res = await fetch("/api/memberships/view_member", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            membership_no: no,
            member_name: "",
            father_name: "",
            phone_number: "",
            aadhaar_number: "",
            ledger_folio_number: "",
          }),
        })
        const data = await res.json()
        if (res.ok && data.found && data.memberData) {
          setMembers(data.memberData)
          if (data.memberData.length === 1) {
            setSelectedMember(data.memberData[0])
          }
        } else {
          setMembers([])
        }
      } catch {
        setMembers([])
      } finally {
        setIsSearching(false)
      }
    }

    loadMemberByMembershipNo(membershipNoFromParams)
  }, [membershipNoFromParams])

  const totalPages = Math.max(1, Math.ceil(members.length / pageSize))
  const paginatedMembers = members.slice((page - 1) * pageSize, page * pageSize)

  const handleSelectMember = (member: MemberData) => {
    setSelectedMember(member)
    setAccountsLoaded(false)
    setAssets([])
    setLiabilities([])
    setAccountSummary(null)
    setNomineesLoaded(false)
    setNominees([])
    resetEditNominees()
  }

  const fetchMemberNominees = async (membershipNo: string) => {
    setIsLoadingNominees(true)
    try {
      const res = await fetch(`/api/members/nominees?membership_no=${encodeURIComponent(membershipNo)}`, {
        credentials: "include",
      })
      const data = await res.json()
      setNominees(data.success ? data.nominees || [] : [])
    } catch {
      setNominees([])
    } finally {
      setIsLoadingNominees(false)
      setNomineesLoaded(true)
    }
  }

  useEffect(() => {
    if (activeTab === "nominees" && selectedMember && !nomineesLoaded) {
      fetchMemberNominees(selectedMember.membership_no)
    }
  }, [activeTab, selectedMember, nomineesLoaded])

  const fetchMemberAccounts = async (membershipNo: string) => {
    setIsLoadingAccounts(true)
    try {
      const res = await fetch(`/api/members/accounts?membership_no=${encodeURIComponent(membershipNo)}`, {
        credentials: "include",
      })
      const data = await res.json()
      if (data.success) {
        // The API reports from the member's side; this screen shows the bank's side,
        // so the two sides are swapped here:
        //   bank assets      = member's loans (money owed to the bank)
        //   bank liabilities = member's savings, deposits and shares (money the bank holds)
        setAssets(data.liabilities || [])
        setLiabilities(data.assets || [])
        const s = data.summary
        setAccountSummary(
          s
            ? {
                ...s,
                total_assets: s.total_liabilities,
                total_liabilities: s.total_assets,
                net_worth: Math.round((s.total_liabilities - s.total_assets) * 100) / 100,
              }
            : null
        )
      }
    } catch {
      setAssets([])
      setLiabilities([])
    } finally {
      setIsLoadingAccounts(false)
      setAccountsLoaded(true)
    }
  }

  useEffect(() => {
    if (activeTab === "accounts" && selectedMember && !accountsLoaded) {
      fetchMemberAccounts(selectedMember.membership_no)
    }
  }, [activeTab, selectedMember, accountsLoaded])

  const formatAadhaar = (val: string) => {
    if (!val) return "---"
    return `${val.slice(0, 4)} ${val.slice(4, 8)} ${val.slice(8)}`
  }

  return (
    <DashboardWrapper>
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push("/members")}>
            <ArrowLeft className="h-5 w-5" />
            <span className="sr-only">Back to members</span>
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">View Member</h1>
            <p className="text-sm text-muted-foreground">
              {/* Search and view member details */}
              Search, View and Modify Member details
            </p>
          </div>
        </div>

        {/* Search Card */}
        <Card>
          <CardHeader className="">
            <CardTitle className="flex items-center gap-2 text-base">
              <Search className="h-4 w-4" />
              Search Member
            </CardTitle>
          </CardHeader>
          <CardContent>
            {/* 6 fields + Search: 3 per row on tablets (button on its own row), one row of 7 on desktop */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-7">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Membership No.</Label>
                <Input
                  placeholder="Enter membership no."
                  value={searchFields.membership_no}
                  onChange={(e) => setSearchFields({ ...searchFields, membership_no: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                />
                {/* <LensInput
                  placeholder="Enter membership no."
                  value={searchFields.membership_no}
                  autoComplete="off"
                  onChange={(e) => setSearchFields({ ...searchFields, membership_no: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                  onLensClick={() => setMemberLookupOpen(true)}
                  lensLabel="Search member"
                /> */}
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Member Name</Label>
                <Input
                  placeholder="Enter name"
                  value={searchFields.member_name}
                  onChange={(e) => setSearchFields({ ...searchFields, member_name: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Father Name</Label>
                <Input
                  placeholder="Enter father name"
                  value={searchFields.father_name}
                  onChange={(e) => setSearchFields({ ...searchFields, father_name: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Phone Number</Label>
                <Input
                  placeholder="Enter phone"
                  value={searchFields.phone_number}
                  onChange={(e) => setSearchFields({ ...searchFields, phone_number: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Aadhaar Number</Label>
                <Input
                  placeholder="Enter Aadhaar"
                  value={searchFields.aadhaar_number}
                  onChange={(e) => setSearchFields({ ...searchFields, aadhaar_number: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Ledger No.</Label>
                <Input
                  placeholder="Enter ledger no."
                  value={searchFields.ledger_folio_number}
                  onChange={(e) => setSearchFields({ ...searchFields, ledger_folio_number: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                />
              </div>
              <div className="flex items-end sm:col-span-3 lg:col-span-1">
                <Button onClick={() => handleSearch()} disabled={isSearching} className="w-full gap-2">
                  <Search className="h-4 w-4" />
                  {isSearching ? "Searching..." : "Search"}
                </Button>
              </div>
            </div>
            {/* Lens popup: Select fills Membership No. and searches, as if typed and Enter pressed */}
            <MemberLookupDialog
              open={memberLookupOpen}
              onOpenChange={setMemberLookupOpen}
              typedMembershipNo={searchFields.membership_no}
              onSelect={(m) => {
                const fields = { ...searchFields, membership_no: String(m.membership_no) }
                setSearchFields(fields)
                handleSearch(fields)
              }}
            />
          </CardContent>
        </Card>

        {/* Results or Detail */}
        {selectedMember ? (
          /* Member Detail View */
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" onClick={() => setSelectedMember(null)} className="gap-2">
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to results
              </Button>
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openEdit(selectedMember)} disabled={isEditing}>
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openHistory("")}>
                  <History className="h-3.5 w-3.5" />
                  Edit History
                </Button>
              </div>
            </div>

            {/* Member header: membership no, class, phone, email and status are shown here only */}
            <Card>
              <CardContent className="py-5">
                <div className="flex flex-col gap-5 md:flex-row md:items-center md:gap-6">
                  <div className="flex min-w-0 flex-1 items-start gap-5">
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-amber-50 text-2xl font-semibold text-amber-600">
                      {String((isEditing ? editForm.full_name : selectedMember.full_name) || "").trim().charAt(0).toUpperCase() || (
                        <User className="h-7 w-7" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
                          <EditInput label="Member Name" k="full_name" form={editForm} onChange={ef} required error={editErrors.full_name} />
                          <EditInput label="Father's Name" k="father_name" form={editForm} onChange={ef} />
                        </div>
                      ) : (
                        <>
                          <h2 className="break-words text-xl font-semibold text-foreground">{selectedMember.full_name || "—"}</h2>
                          <p className="text-sm text-muted-foreground">
                            {relationPrefix(selectedMember.gender)} {selectedMember.father_name || "—"}
                          </p>
                        </>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <HeaderChip mono>#&nbsp;{selectedMember.membership_no}</HeaderChip>
                        <HeaderChip>Class {selectedMember.membership_class || "—"}</HeaderChip>
                        <HeaderChip icon={Phone} mono>{selectedMember.mobile_no || selectedMember.phone_no || "—"}</HeaderChip>
                        <HeaderChip icon={Mail}>{selectedMember.email || selectedMember.address_email || "—"}</HeaderChip>
                        <StatusChip status={selectedMember.status} />
                      </div>
                    </div>
                  </div>

                  {/* Photo & Signature (Edit adds Upload / Replace) */}
                  <div className="flex shrink-0 flex-col gap-2 border-t pt-4 md:border-t-0 md:border-l md:pl-6 md:pt-0">
                    <div className="flex flex-wrap items-end gap-4">
                      {(
                        [
                          { type: "PHOTO", kind: "photo", doc: memberDocs.docs.photo },
                          { type: "SIGNATURE", kind: "signature", doc: memberDocs.docs.signature },
                        ] as const
                      ).map(({ type, kind, doc }) => (
                        <div key={type} className="flex flex-col items-center gap-2">
                          <CustomerImageFrame
                            kind={kind}
                            doc={doc}
                            loading={memberDocs.loading}
                            onEnlarge={(src) => setViewingImage({ src, kind })}
                          />
                          {isEditing && (
                            <Button asChild variant="outline" size="sm" className="h-7 text-xs" disabled={docUploading !== null}>
                              <label className={docUploading !== null ? "pointer-events-none opacity-50" : "cursor-pointer"}>
                                {docUploading === type ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Pencil className="h-3.5 w-3.5" />
                                )}
                                {docUploading === type ? "Uploading..." : doc ? "Replace" : "Upload"}
                                <input
                                  type="file"
                                  accept={CUSTOMER_IMAGE_ACCEPT}
                                  hidden
                                  onChange={(e) => {
                                    handleDocUpload(type, e.target.files?.[0])
                                    e.target.value = ""
                                  }}
                                />
                              </label>
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                    {isEditing && (
                      <p className="text-[11px] text-muted-foreground">JPEG, PNG or WebP, up to 2 MB. Uploads are saved immediately.</p>
                    )}
                    {docMsg && (
                      <p
                        role={docMsg.type === "error" ? "alert" : "status"}
                        className={`flex max-w-xs items-start gap-1.5 text-xs ${docMsg.type === "success" ? "text-emerald-600" : "text-destructive"}`}
                      >
                        {docMsg.type === "success" ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        )}
                        {docMsg.text}
                      </p>
                    )}
                    <CustomerImageViewer image={viewingImage} onClose={() => setViewingImage(null)} />
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Tabs as steps, same as Enroll Member */}
            <nav aria-label="Member details" className="overflow-x-auto px-1">
              <div className="flex min-w-max items-center md:min-w-0">
                {DETAIL_TABS.map((tab, i) => {
                  const active = activeTab === tab.key
                  const missing =
                    tab.key === "personal" || tab.key === "address" || tab.key === "kyc"
                      ? missingBySection[tab.key].length
                      : 0
                  return (
                    <div key={tab.key} className="flex flex-1 items-center last:flex-none">
                      <button
                        type="button"
                        onClick={() => setActiveTab(tab.key)}
                        aria-current={active ? "step" : undefined}
                        className="group flex shrink-0 items-center gap-2.5 rounded-md py-1 pr-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                            active
                              ? "border-amber-500 bg-amber-50 text-amber-600"
                              : "border-muted-foreground/25 bg-background text-muted-foreground group-hover:border-amber-300"
                          }`}
                        >
                          <tab.icon className="h-4 w-4" />
                        </span>
                        <span
                          className={`whitespace-nowrap text-sm ${
                            active ? "font-semibold text-foreground" : "font-medium text-muted-foreground group-hover:text-foreground"
                          }`}
                        >
                          {tab.label}
                        </span>
                        {missing > 0 && (
                          <span
                            className="rounded-full bg-destructive/10 px-1.5 text-[10px] font-semibold text-destructive"
                            title={`${missing} mandatory field(s) not provided`}
                          >
                            {missing}
                          </span>
                        )}
                      </button>
                      {i < DETAIL_TABS.length - 1 && <div className="mx-3 h-px min-w-6 flex-1 bg-border" />}
                    </div>
                  )
                })}
              </div>
            </nav>

            {/* Tab content: read-only form; Edit unlocks the same fields */}
            <Card>
              <CardContent className="space-y-8 p-6">
                {(activeTab === "personal" || activeTab === "address" || activeTab === "kyc") &&
                  (isEditing ? (
                    <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
                      <Pencil className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        Editing. Change fields on the Personal Details, Address and KYC Details tabs, then click{" "}
                        <b>Save</b> at the bottom. Grey fields can&apos;t be changed here.
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2.5 rounded-lg border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
                      <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        Read-only. Click <b className="text-foreground">Edit</b> to unlock these fields (Save / Cancel appear at the bottom).
                      </span>
                    </div>
                  ))}
                {!isEditing && editMsg && (
                  <p
                    role={editMsg.type === "error" ? "alert" : "status"}
                    className={`flex items-start gap-1.5 text-sm ${editMsg.type === "success" ? "text-emerald-600" : "text-destructive"}`}
                  >
                    {editMsg.type === "success" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    {editMsg.text}
                  </p>
                )}

                {activeTab === "personal" && (
                  <>
                    <FormSection title="Basic Information">
                      <FormGrid cols={4}>
                        {field({
                          k: "date_of_birth", label: "Date of Birth", required: true, type: "date",
                          max: businessDate || undefined,
                          view: formatDate(selectedMember.date_of_birth, ""),
                          error:
                            editErrors.date_of_birth ||
                            (editForm.date_of_birth && ageLimits
                              ? dobError(editForm.date_of_birth, { asOf: businessDate, limits: ageLimits, unchangedFrom: selectedMember.date_of_birth })
                              : null) ||
                            undefined,
                        })}
                        <ViewField
                          label="Age"
                          value={calcAge(isEditing ? editForm.date_of_birth : selectedMember.date_of_birth, businessDate)}
                          locked={isEditing}
                        />
                        {field({ k: "gender", label: "Gender", required: true, options: GENDER_OPTIONS, capitalize: true })}
                        {field({ k: "marital_status", label: "Marital Status", required: true, options: MARITAL_STATUS_OPTIONS, capitalize: true })}
                      </FormGrid>
                    </FormSection>

                    <FormSection title="Socio-Economic Details">
                      <FormGrid cols={4}>
                        {isSpouseRequired(isEditing ? editForm.marital_status : selectedMember.marital_status) ? (
                          field({ k: "spouse_name", label: "Spouse Name", required: true })
                        ) : (
                          <HiddenField label="Spouse Name" text="Hidden – shown only when Married" />
                        )}
                        {field({ k: "religion", label: "Religion", options: RELIGION_OPTIONS })}
                        {field({ k: "caste_category", label: "Caste Category", options: CASTE_CATEGORY_OPTIONS })}
                        {field({ k: "occupation", label: "Occupation", required: true, options: OCCUPATION_OPTIONS })}
                      </FormGrid>
                    </FormSection>

                    <FormSection title="Education & Income">
                      <FormGrid cols={3}>
                        {field({ k: "qualification", label: "Qualification", options: QUALIFICATION_OPTIONS })}
                        {field({ k: "qualification_details", label: "Qualification Details" })}
                        {field({ k: "annual_income", label: "Annual Income (₹)", locked: true, view: formatAnnualIncome(selectedMember.annual_income) })}
                      </FormGrid>
                    </FormSection>

                    <FormSection title="Bank Account Details">
                      <FormGrid cols={3}>
                        {field({ k: "dccb_account_number", label: "DCCB Account Number", mono: true })}
                        {field({ k: "dccb_branch", label: "DCCB Branch", locked: true })}
                      </FormGrid>
                    </FormSection>

                    <FormSection title="Membership Details">
                      <FormGrid cols={4}>
                        {field({ k: "member_type", label: "Member Type", locked: true, capitalize: true })}
                        {field({ k: "customer_code", label: "Customer Code", locked: true, mono: true, view: selectedMember.customer_code?.trim() })}
                        {field({ k: "join_date", label: "Join Date", locked: true, view: formatDate(selectedMember.join_date, "") })}
                        {field({ k: "ledger_folio_number", label: "Ledger Folio No.", mono: true })}
                        {field({ k: "board_resolution_number", label: "Board Resolution No." })}
                        {field({
                          k: "board_resolution_date", label: "Board Resolution Date", type: "date",
                          view: formatDate(selectedMember.board_resolution_date, ""),
                        })}
                      </FormGrid>
                    </FormSection>
                  </>
                )}

                {activeTab === "address" && (
                  <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
                    <AddressCard title="Current Address">
                      <FormGrid cols={2}>
                        {ADDRESS_FIELDS_UI.map(([k, label, digits]) => field({ k, label, required: true, digits, mono: !!digits }))}
                      </FormGrid>
                      <div className="h-px bg-border" />
                      <FormGrid cols={2}>
                        {isEditing && field({ k: "mobile_no", label: "Mobile No", digits: 10 })}
                        {field({ k: "alt_mobile_no", label: "Alternate Mobile", digits: 10, mono: true })}
                        {isEditing && field({ k: "email", label: "Email Address", type: "email" })}
                      </FormGrid>
                    </AddressCard>

                    <AddressCard
                      title="Permanent Address"
                      action={
                        isEditing ? (
                          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-1.5 text-xs font-medium text-amber-800">
                            <Checkbox
                              checked={editSameAddress}
                              onCheckedChange={(checked) => {
                                const on = checked === true
                                setEditSameAddress(on)
                                // Unticking keeps the copied values so they can be edited
                                if (!on) setEditForm((prev: any) => withPermanentFromCurrent(prev))
                                setEditMsg(null)
                              }}
                            />
                            Same as Current Address
                          </label>
                        ) : permanentMatchesCurrent(selectedMember as unknown as Record<string, unknown>) ? (
                          <Badge variant="outline" className="border-amber-200 bg-amber-50/60 text-xs font-medium text-amber-800">
                            Same as Current Address
                          </Badge>
                        ) : null
                      }
                    >
                      <FormGrid cols={2}>
                        {ADDRESS_FIELDS_UI.map(([k, label, digits]) => {
                          const pk = `permanent_${k}`
                          return isEditing && editSameAddress ? (
                            <EditInput key={pk} label={label} k={pk} form={withPermanentFromCurrent(editForm)} onChange={ef} digits={digits} disabled />
                          ) : (
                            field({ k: pk, label, required: true, digits, mono: !!digits })
                          )
                        })}
                      </FormGrid>
                    </AddressCard>
                  </div>
                )}

                {activeTab === "kyc" && (
                  <div className="overflow-x-auto rounded-xl border">
                    <div className="min-w-[560px]">
                      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_96px] gap-4 border-b bg-muted/60 px-5 py-3">
                        <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Document</span>
                        <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Number</span>
                        <span className="text-center text-xs font-semibold uppercase tracking-widest text-muted-foreground">Status</span>
                      </div>
                      <KycRow
                        label="Aadhaar"
                        required
                        value={selectedMember.aadhaar_no}
                        display={selectedMember.aadhaar_no ? formatAadhaar(selectedMember.aadhaar_no) : ""}
                        mono
                        missing={isMissing("aadhaar_no")}
                        note={isEditing ? "Cannot be modified after enrollment" : undefined}
                      />
                      <KycRow
                        label="PAN Card"
                        required={isPanRequired(selectedMember.annual_income, panIncomeLimit)}
                        value={isEditing ? editForm.pan_no : selectedMember.pan_no}
                        mono
                        missing={isMissing("pan_no")}
                        error={isEditing ? editErrors.pan_no ?? validatePan(editForm.pan_no, editForm.full_name || selectedMember.full_name) ?? undefined : undefined}
                        editor={kycInput("pan_no", { mono: true, maxLength: 10, placeholder: "ABCDE1234F", transform: normalizePan })}
                      />
                      <KycRow
                        label="Ration Card"
                        value={isEditing ? editForm.ration_no : selectedMember.ration_no}
                        editor={kycInput("ration_no", { placeholder: "Enter ration number" })}
                      />
                      <KycRow
                        label="Ration Card Type"
                        required={isRationCardTypeRequired(isEditing ? editForm.ration_no : selectedMember.ration_no)}
                        value={isEditing ? editForm.ration_card_type : selectedMember.ration_card_type}
                        missing={isMissing("ration_card_type")}
                        error={isEditing ? editErrors.ration_card_type : undefined}
                        editor={
                          isEditing ? (
                            <Select value={editForm.ration_card_type || ""} onValueChange={(v) => ef("ration_card_type", v)}>
                              <SelectTrigger
                                id={fieldId("ration_card_type")}
                                aria-label="Ration Card Type"
                                aria-invalid={editErrors.ration_card_type ? true : undefined}
                                className={`h-8 text-sm ${editErrors.ration_card_type ? "border-destructive" : ""}`}
                              >
                                <SelectValue placeholder="Select One" />
                              </SelectTrigger>
                              <SelectContent>
                                {withCurrentOption(RATION_CARD_TYPE_OPTIONS, editForm.ration_card_type).map((opt) => (
                                  <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : undefined
                        }
                      />
                      <KycRow
                        label="Voter ID"
                        value={isEditing ? editForm.voter_id : selectedMember.voter_id}
                        mono
                        editor={kycInput("voter_id", {
                          mono: true, maxLength: 20, placeholder: "e.g. ABC1234567",
                          transform: (v) => v.toUpperCase().replace(/[^A-Z0-9/-]/g, ""),
                        })}
                      />
                      <KycRow
                        label="Driving License"
                        value={isEditing ? editForm.driving_license_no : selectedMember.driving_license_no}
                        mono
                        editor={kycInput("driving_license_no", { mono: true, placeholder: "e.g. TN0120230012345", transform: (v) => v.toUpperCase() })}
                      />
                      <KycRow
                        label="Passport"
                        value={isEditing ? editForm.passport_no : selectedMember.passport_no}
                        mono
                        editor={kycInput("passport_no", { mono: true, maxLength: 8, placeholder: "e.g. A1234567", transform: (v) => v.toUpperCase() })}
                      />
                      <KycRow
                        label="EB Bill"
                        value={isEditing ? editForm.eb_bill_no : selectedMember.eb_bill_no}
                        editor={kycInput("eb_bill_no", { maxLength: 30, placeholder: "EB service / consumer number" })}
                      />
                      <KycRow
                        last
                        label={!isEditing && selectedMember.other_document_name ? `Others (${selectedMember.other_document_name})` : "Others"}
                        required={isOtherDocumentNoRequired(isEditing ? editForm.other_document_name : selectedMember.other_document_name)}
                        value={isEditing ? editForm.other_document_no : selectedMember.other_document_no}
                        missing={isMissing("other_document_no")}
                        error={isEditing ? editErrors.other_document_no : undefined}
                        editor={
                          isEditing ? (
                            <div className="flex flex-col gap-2 sm:flex-row">
                              {kycInput("other_document_name", { maxLength: 100, placeholder: "Document name", ariaLabel: "Other document name", keepSpaces: true })}
                              {kycInput("other_document_no", {
                                maxLength: 50, placeholder: "Document number", ariaLabel: "Other document number",
                                invalid: !!editErrors.other_document_no,
                              })}
                            </div>
                          ) : undefined
                        }
                      />
                    </div>
                  </div>
                )}

                {activeTab === "nominees" && isEditing && (
                  <div className="space-y-3 rounded-lg border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">Membership Nominees</p>
                        <p className="text-xs text-muted-foreground">
                          Add, edit or remove nominees, then click Save Nominees. Up to 4 nominees; shares must total exactly 100%.
                        </p>
                      </div>
                      {nomineesDirty && (
                        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-700">
                          Unsaved nominee changes
                        </Badge>
                      )}
                    </div>
                    {editNomineesLoading ? (
                      <div className="flex items-center justify-center py-8">
                        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                      </div>
                    ) : editNomineesError ? (
                      <div className="flex flex-col items-center gap-3 py-6 text-center">
                        <p className="text-sm text-destructive">{editNomineesError}</p>
                        <Button variant="outline" size="sm" onClick={() => setEditNomineesError("")}>
                          Try again
                        </Button>
                      </div>
                    ) : editNomineesLoaded ? (
                      <>
                        <NomineeEditor
                          nominees={editNominees}
                          onChange={setEditNominees}
                          asOfDate={businessDate || undefined}
                          excludeMembershipNo={selectedMember.membership_no}
                          excludeMessage="The member cannot be their own nominee."
                          disabled={savingNominees}
                          showMemberSearch
                          enrollRules
                          allowEdit
                          confirmRemove
                          onDraftStartedChange={setNomineeDraftOpen}
                        />
                        {nomineesDirty && nomineeSaveBlocker && (
                          <p className="text-sm text-red-600" role="alert">
                            {nomineeSaveBlocker}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
                          <p className="mr-auto text-xs text-muted-foreground">
                            Nominee changes are saved with Save Nominees, not the Save button below.
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setEditNominees(JSON.parse(editNomineesBaseline))}
                            disabled={!nomineesDirty || savingNominees}
                          >
                            Undo Changes
                          </Button>
                          <Button
                            type="button"
                            onClick={saveNominees}
                            disabled={!nomineesDirty || savingNominees || !!nomineeSaveBlocker}
                            className="gap-2"
                          >
                            {savingNominees ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                            {savingNominees ? "Saving..." : "Save Nominees"}
                          </Button>
                        </div>
                      </>
                    ) : null}
                  </div>
                )}

                {activeTab === "nominees" && (
                  <div className="space-y-4">
                    {isEditing && (
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Savings &amp; deposit account nominees (view only)
                      </p>
                    )}
                    {isLoadingNominees ? (
                      <div className="flex items-center justify-center py-12">
                        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                      </div>
                    ) : shownNominees.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 text-center text-muted-foreground">
                        <Users className="mb-2 h-8 w-8 opacity-20" />
                        <p className="text-sm">
                          {isEditing
                            ? "No nominees registered on this member\u2019s savings or deposit accounts."
                            : "No nominees registered for this member\u2019s accounts."}
                        </p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border">
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-muted/50">
                              <TableHead className="text-xs">Account No.</TableHead>
                              <TableHead className="text-xs">Nominee Name</TableHead>
                              <TableHead className="text-xs">Relation</TableHead>
                              <TableHead className="text-xs">Date of Birth</TableHead>
                              <TableHead className="text-xs">Age</TableHead>
                              <TableHead className="text-xs">Gender</TableHead>
                              <TableHead className="text-xs">Member</TableHead>
                              <TableHead className="text-xs">Phone</TableHead>
                              <TableHead className="text-xs">Address</TableHead>
                              <TableHead className="text-xs text-right">Share %</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {shownNominees.map((n, i) => (
                              <TableRow key={`${n.account_number}-${i}`}>
                                <TableCell className="text-xs">
                                  <p className="font-mono">{n.account_number}</p>
                                  {n.account_type && <p className="text-muted-foreground">{n.account_type}</p>}
                                </TableCell>
                                <TableCell className="text-xs font-medium">{n.nominee_name || "---"}</TableCell>
                                <TableCell className="text-xs capitalize">{n.nominee_relation || "---"}</TableCell>
                                <TableCell className="text-xs">{formatDate(n.nominee_dob, "---")}</TableCell>
                                <TableCell className="text-xs">{n.nominee_age ?? "---"}</TableCell>
                                <TableCell className="text-xs capitalize">{n.nominee_gender || "---"}</TableCell>
                                <TableCell className="text-xs">
                                  {n.is_member ? `Yes${n.member_id ? ` (${n.member_id})` : ""}` : "No"}
                                </TableCell>
                                <TableCell className="whitespace-nowrap font-mono text-xs">{n.nominee_phone || "---"}</TableCell>
                                <TableCell className="min-w-[180px] max-w-[260px] whitespace-normal break-words text-xs leading-snug">{n.nominee_address || "---"}</TableCell>
                                <TableCell className="text-right text-xs">
                                  {n.nominee_percentage != null ? `${n.nominee_percentage}%` : "---"}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === "accounts" && (
                  <div className="space-y-6">
                    {isLoadingAccounts ? (
                      <div className="flex items-center justify-center py-12">
                        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                        <span className="ml-2 text-sm text-muted-foreground">Loading accounts...</span>
                      </div>
                    ) : (
                      <>
                        {/* Summary Cards */}
                        {accountSummary && (
                          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                            <div className="rounded-lg border bg-emerald-50 p-4">
                              <div className="flex items-center gap-2">
                                <TrendingUp className="h-4 w-4 text-emerald-600" />
                                <p className="text-xs font-medium text-emerald-700">Assets</p>
                              </div>
                              <p className="mt-2 text-lg font-bold text-emerald-800">
                                {formatCurrency(accountSummary.total_assets)}
                              </p>
                            </div>
                            <div className="rounded-lg border bg-red-50 p-4">
                              <div className="flex items-center gap-2">
                                <TrendingDown className="h-4 w-4 text-red-600" />
                                <p className="text-xs font-medium text-red-700">Liabilities</p>
                              </div>
                              <p className="mt-2 text-lg font-bold text-red-800">
                                {formatCurrency(accountSummary.total_liabilities)}
                              </p>
                            </div>
                            {/* <div className="rounded-lg border bg-blue-50 p-4">
                              <div className="flex items-center gap-2">
                                <Landmark className="h-4 w-4 text-blue-600" />
                                <p className="text-xs font-medium text-blue-700">Net Position</p>
                              </div>
                              <p className="mt-2 text-lg font-bold text-blue-800">
                                {formatCurrency(accountSummary.net_worth)}
                              </p>
                            </div> */}
                            <div className="rounded-lg border bg-muted/50 p-4">
                              <div className="flex items-center gap-2">
                                <Wallet className="h-4 w-4 text-muted-foreground" />
                                <p className="text-xs font-medium text-muted-foreground">Total Accounts</p>
                              </div>
                              <p className="mt-2 text-lg font-bold text-foreground">
                                {accountSummary.total_accounts}
                              </p>
                            </div>
                          </div>
                        )}

                        {/* Bank Assets — member's loans */}
                        <div className="space-y-3">
                          <div className="flex items-center gap-2">
                            <Banknote className="h-5 w-5 text-emerald-600" />
                            <h3 className="text-base font-semibold text-foreground">Assets</h3>
                            <Badge variant="outline" className="text-xs">
                              {assets.length} account{assets.length !== 1 ? "s" : ""}
                            </Badge>
                          </div>

                          {assets.length === 0 ? (
                            <div className="rounded-lg border border-dashed p-6 text-center">
                              <Banknote className="mx-auto h-8 w-8 text-muted-foreground/30" />
                              <p className="mt-2 text-sm text-muted-foreground">No asset accounts found</p>
                            </div>
                          ) : (
                            <div className="overflow-x-auto rounded-md border">
                              <Table>
                                <TableHeader>
                                  <TableRow className="bg-emerald-50/50">
                                    <TableHead className="font-semibold">Account Type</TableHead>
                                    <TableHead className="font-semibold">Account No.</TableHead>
                                    <TableHead className="font-semibold">Scheme</TableHead>
                                    <TableHead className="font-semibold">Disbursed On</TableHead>
                                    <TableHead className="font-semibold">Next Due</TableHead>
                                    <TableHead className="text-right font-semibold">Outstanding</TableHead>
                                    <TableHead className="font-semibold">Status</TableHead>
                                    <TableHead className="text-right font-semibold">Action</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {assets.map((acc, idx) => (
                                    <TableRow key={`asset-${idx}`}>
                                      <TableCell>
                                        <div className="flex items-center gap-2">
                                          <AccountTypeIcon type={acc.account_type} />
                                          <span className="text-sm font-medium">{acc.account_type}</span>
                                        </div>
                                      </TableCell>
                                      <TableCell className="font-mono text-sm">
                                        {acc.account_number}
                                        {/* {acc.extra?.reference_no && (
                                          <div className="text-[10px] text-muted-foreground">Ref {acc.extra.reference_no}</div>
                                        )} */}
                                      </TableCell>
                                      <TableCell className="text-sm text-muted-foreground">
                                        {acc.scheme_name}
                                        {acc.interest_rate > 0 && <span className="text-xs"> · {acc.interest_rate}% p.a.</span>}
                                        {acc.extra && (
                                          <div className="text-xs">
                                            Sanctioned {fmtInr(acc.extra.sanctioned_amount)}
                                            {/* {acc.extra.emi_amount ? ` · EMI ${fmtInr(acc.extra.emi_amount)}` : ""} */}
                                          </div>
                                        )}
                                        
                                        
                                      </TableCell>
                                      <TableCell className="text-sm">
                                        {acc.opening_date
                                          ? formatDate(acc.opening_date)
                                          : "---"}
                                      </TableCell>
                                      <TableCell className="text-sm">
                                        {acc.status !== "CLOSED" && acc.extra?.next_due_date && (
                                          acc.extra?.next_due_overdue ? (
                                            // due date before the business date and the instalment not fully paid
                                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                              <span className="font-medium text-orange-600 dark:text-orange-400">{fmtDay(acc.extra.next_due_date)}</span>
                                              <Badge
                                                variant="outline"
                                                className="h-5 border-orange-300 bg-orange-50 px-1.5 text-[10px] font-semibold text-orange-700 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300"
                                              >
                                                Overdue
                                              </Badge>
                                            </div>
                                          ) : (
                                            <div className="text-xs"> {fmtDay(acc.extra.next_due_date)}</div>
                                          )
                                        )}
                                        {Number(acc.extra?.overdue_installments) > 0 && (
                                          <div className="text-xs font-medium text-red-600">
                                            {acc.extra?.overdue_installments} overdue installment{Number(acc.extra?.overdue_installments) > 1 ? "s" : ""}
                                          </div>
                                        )}
                                      </TableCell>
                                      <TableCell className="text-right  text-sm font-semibold ">
                                        {formatCurrency(acc.balance)}
                                      </TableCell>
                                      <TableCell>
                                        <Badge
                                          variant={acc.status === "ACTIVE" ? "default" : "secondary"}
                                          className={statusBadgeClass(acc.status, "asset")}
                                        >
                                          {acc.status}
                                        </Badge>
                                      </TableCell>
                                      <TableCell className="text-right text-blue-700">
                                        {accountViewHref(acc) && (
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 gap-1 px-2 text-xs"
                                            onClick={() => router.push(accountViewHref(acc)!)}
                                          >
                                            <Eye className="h-3.5 w-3.5" />
                                            View
                                          </Button>
                                        )}
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>
                          )}
                        </div>

                        {/* Bank Liabilities — member's savings, deposits & shares */}
                        <div className="space-y-3">
                          <div className="flex items-center gap-2">
                            <PiggyBank className="h-5 w-5 text-red-600" />
                            <h3 className="text-base font-semibold text-foreground">Liabilities</h3>
                            <Badge variant="outline" className="text-xs">
                              {liabilities.length} account{liabilities.length !== 1 ? "s" : ""}
                            </Badge>
                          </div>

                          {liabilities.length === 0 ? (
                            <div className="rounded-lg border border-dashed p-6 text-center">
                              <PiggyBank className="mx-auto h-8 w-8 text-muted-foreground/30" />
                              <p className="mt-2 text-sm text-muted-foreground">No liability accounts found</p>
                            </div>
                          ) : (
                            <div className="overflow-x-auto rounded-md border">
                              <Table>
                                <TableHeader>
                                  <TableRow className="bg-red-50/50">
                                    <TableHead className="font-semibold">Account Type</TableHead>
                                    <TableHead className="font-semibold">Account No.</TableHead>
                                    <TableHead className="font-semibold">Scheme</TableHead>
                                    <TableHead className="font-semibold">Opening Date</TableHead>
                                    <TableHead className="text-right font-semibold">Balance</TableHead>
                                    <TableHead className="font-semibold">Status</TableHead>
                                    <TableHead className="text-right font-semibold">Action</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {liabilities.map((acc, idx) => (
                                    <TableRow key={`liability-${idx}`}>
                                      <TableCell>
                                        <div className="flex items-center gap-2">
                                          <AccountTypeIcon type={acc.account_type} />
                                          <span className="text-sm font-medium">{acc.account_type}</span>
                                        </div>
                                      </TableCell>
                                      <TableCell className="font-mono text-sm">{acc.account_number}</TableCell>
                                      <TableCell className="text-sm text-muted-foreground">
                                        {acc.scheme_name}
                                        {acc.interest_rate > 0 && <span className="text-xs"> · {acc.interest_rate}% p.a.</span>}
                                        {acc.extra?.maturity_date && (
                                          <div className="text-xs">
                                            Matures {fmtDay(acc.extra.maturity_date)}
                                            {acc.extra.maturity_amount ? ` · ${fmtInr(acc.extra.maturity_amount)}` : ""}
                                          </div>
                                        )}
                                        {acc.extra?.total_installments != null && (
                                          <div className="text-xs">
                                            {acc.extra.paid_installments || 0}/{acc.extra.total_installments} installments paid
                                          </div>
                                        )}
                                      </TableCell>
                                      <TableCell className="text-sm">
                                        {acc.opening_date
                                          ? formatDate(acc.opening_date)
                                          : "---"}
                                      </TableCell>
                                      <TableCell className="text-right text-sm font-semibold">
                                        {formatCurrency(acc.balance)}
                                      </TableCell>
                                      <TableCell>
                                        <Badge
                                          variant={acc.status === "ACTIVE" ? "default" : "secondary"}
                                          className={statusBadgeClass(acc.status, "liability")}
                                        >
                                          {acc.status}
                                        </Badge>
                                      </TableCell>
                                      <TableCell className="text-right text-blue-700">
                                        {accountViewHref(acc) ? (
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 gap-1 px-2 text-xs"
                                            onClick={() => router.push(accountViewHref(acc)!)}
                                          >
                                            <Eye className="h-3.5 w-3.5" />
                                            View
                                          </Button>
                                        ) : acc.account_type === "Share Capital" ? (
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 gap-1 px-2 text-xs"
                                            onClick={openShareHistory}
                                            aria-label="View share capital transactions"
                                          >
                                            <Eye className="h-3.5 w-3.5" />
                                            View
                                          </Button>
                                        ) : null}
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Save / Cancel for Edit */}
                {isEditing && (
                  <div className="-mx-6 -mb-6 flex flex-col gap-3 rounded-b-xl border-t bg-muted/20 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-col gap-3 text-sm sm:flex-row sm:items-center">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => goToTab(-1)}
                        disabled={isSaving || activeTabIndex <= 0}
                        className="gap-1 self-start sm:self-auto"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Previous
                      </Button>
                      {editMsg?.type === "error" && (
                        <span role="alert" className="flex items-start gap-1.5 text-destructive">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                          {editMsg.text}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => goToTab(1)}
                        disabled={isSaving || activeTabIndex >= DETAIL_TABS.length - 1}
                        className="gap-1"
                      >
                        Next
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                      <Button variant="outline" onClick={cancelEdit} disabled={isSaving}>
                        Cancel
                      </Button>
                      <Button onClick={handleSave} disabled={isSaving} className="gap-2">
                        {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        {isSaving ? "Saving..." : "Save"}
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        ) : (
          /* Search Results Table */
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                {hasSearched
                  ? `Search Results (${members.length})`
                  : "Member Results"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isSearching ? (
                <div className="flex items-center justify-center py-16">
                  <div className="text-center">
                    <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
                    <p className="text-sm text-muted-foreground">Searching members...</p>
                  </div>
                </div>
              ) : hasSearched && members.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <Search className="mb-3 h-10 w-10 text-muted-foreground/30" />
                  <p className="text-base font-medium text-muted-foreground">No members found</p>
                  <p className="mt-1 text-sm text-muted-foreground/70">
                    Try adjusting your search criteria
                  </p>
                </div>
              ) : members.length > 0 ? (
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead className="font-semibold">Membership No</TableHead>
                        <TableHead className="font-semibold">Ledger No</TableHead>
                        <TableHead className="font-semibold">Name</TableHead>
                        <TableHead className="font-semibold">Father Name</TableHead>
                        <TableHead className="font-semibold">Phone</TableHead>
                        <TableHead className="font-semibold">Aadhaar</TableHead>
                        <TableHead className="font-semibold">Class</TableHead>
                        <TableHead className="font-semibold">Status</TableHead>
                        {/* <TableHead className="text-right font-semibold">Action</TableHead> */}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedMembers.map((member, idx) => (
                        <TableRow
                          key={`${member.membership_no}-${idx}`}
                          className="cursor-pointer hover:bg-muted/50 transition-colors"
                          onClick={() => handleSelectMember(member)}
                        >
                          <TableCell className="font-mono text-sm font-medium">
                            {member.membership_no}
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {member.ledger_folio_number?.trim() || "---"}
                          </TableCell>
                          <TableCell>
                            <div>
                              <div className="font-medium">{member.full_name}</div>
                              {member.email && (
                                <div className="text-xs text-muted-foreground">{member.email}</div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-sm">{member.father_name || "---"}</TableCell>
                          <TableCell className="text-sm">
                            {member.phone_no || member.mobile_no || "---"}
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {member.aadhaar_no ? formatAadhaar(member.aadhaar_no) : "---"}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {member.membership_class === "A"
                                ? "Class A"
                                : member.membership_class === "B"
                                  ? "Class B"
                                  : member.membership_class || "---"}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={member.status?.toUpperCase() === "ACTIVE" ? "default" : "secondary"}
                              className={
                                member.status?.toUpperCase() === "ACTIVE"
                                  ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                                  : "bg-gray-100 text-gray-600"
                              }
                            >
                              {member.status || "---"}
                            </Badge>
                          </TableCell>
                          {/* <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="gap-1.5 text-primary hover:text-primary"
                              onClick={(e) => {
                                e.stopPropagation()
                                handleSelectMember(member)
                              }}
                            >
                              <Eye className="h-3.5 w-3.5" />
                              View
                            </Button>
                          </TableCell> */}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="flex items-center justify-between border-t pt-4 mt-2">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <span>Rows per page:</span>
                      <Select
                        value={String(pageSize)}
                        onValueChange={(v) => {
                          setPageSize(Number(v))
                          setPage(1)
                        }}
                      >
                        <SelectTrigger className="h-8 w-20">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="10">10</SelectItem>
                          <SelectItem value="20">20</SelectItem>
                          <SelectItem value="50">50</SelectItem>
                        </SelectContent>
                      </Select>
                      <span className="ml-2">
                        {members.length === 0
                          ? "No records"
                          : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, members.length)} of ${members.length}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setPage(1)} disabled={page === 1}>
                        <ChevronsLeft className="h-4 w-4" />
                      </Button>
                      <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setPage((p) => p - 1)} disabled={page === 1}>
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span className="px-3 text-sm">Page {page} of {totalPages}</span>
                      <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setPage((p) => p + 1)} disabled={page >= totalPages}>
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                      <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setPage(totalPages)} disabled={page >= totalPages}>
                        <ChevronsRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <Users className="mb-3 h-10 w-10 text-muted-foreground/20" />
                  <p className="text-sm text-muted-foreground">
                    Search by name, father name, phone, Aadhaar, or ledger number
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* ── Edit History Dialog (read-only) ─────────────────────────── */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="flex h-[min(680px,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
          <DialogHeader className="shrink-0 px-6 pt-6 pb-3 pr-12">
            <DialogTitle className="flex items-center gap-2">
              <History className="h-4 w-4 shrink-0" />
              Edit History — {selectedMember?.membership_no}
            </DialogTitle>
          </DialogHeader>

          <div className="mx-6 flex shrink-0 gap-1 overflow-x-auto border-b">
            {([["", "All"], ...EDIT_TAB_ORDER.map((k) => [k, MEMBER_EDIT_SECTIONS[k].label.replace(" Details", "")]), ["nominees", "Nominees"]] as [HistorySection | "", string][]).map(
              ([key, label]) => (
                <button
                  key={key || "all"}
                  onClick={() => loadHistory(key)}
                  className={`shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                    historySection === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              )
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            {historyLoading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : historyError ? (
              <p className="py-10 text-center text-sm text-destructive">{historyError}</p>
            ) : historyRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center text-muted-foreground">
                <History className="mb-2 h-8 w-8 opacity-20" />
                <p className="text-sm">No changes recorded{historySection ? ` for ${historySectionLabel(historySection)}` : ""}.</p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead className="whitespace-nowrap text-xs">Updated Date &amp; Time</TableHead>
                      <TableHead className="whitespace-nowrap text-xs">Updated By</TableHead>
                      <TableHead className="text-xs">Section</TableHead>
                      <TableHead className="whitespace-nowrap text-xs">Field Name</TableHead>
                      <TableHead className="whitespace-nowrap text-xs">Previous Value</TableHead>
                      <TableHead className="whitespace-nowrap text-xs">Updated Value</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyRows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="whitespace-nowrap text-xs">
                          {formatDateTime(r.changed_at)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs">{r.changed_by_name || "Unknown user"}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs">
                          <Badge variant="outline" className="text-[10px] font-medium">
                            {(MEMBER_EDIT_SECTIONS[r.section as MemberEditSection]?.label.replace(" Details", "") ?? (r.section === "nominees" ? "Nominees" : null)) || r.section}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs font-medium">
                          {MEMBER_FIELD_LABELS[r.field_name] || r.field_name}
                        </TableCell>
                        <TableCell className="min-w-[140px] max-w-[240px] break-words text-xs text-muted-foreground">
                          {r.old_value || <span className="italic">empty</span>}
                        </TableCell>
                        <TableCell className="min-w-[140px] max-w-[240px] break-words text-xs">
                          {r.new_value || <span className="italic text-muted-foreground">empty</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>

          <DialogFooter className="shrink-0 border-t px-6 py-3">
            <Button variant="outline" onClick={() => setHistoryOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Share Capital Transactions Dialog (read-only) ──────────────── */}
      <Dialog open={shareHistoryOpen} onOpenChange={setShareHistoryOpen}>
        <DialogContent className="flex h-[min(680px,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl">
          <DialogHeader className="shrink-0 px-6 pt-6 pb-3 pr-12">
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 shrink-0" />
              Share Capital Transactions — {selectedMember?.membership_no}
            </DialogTitle>
            {selectedMember?.full_name && (
              <p className="text-sm text-muted-foreground">{selectedMember.full_name}</p>
            )}
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            {shareHistoryLoading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : shareHistoryError ? (
              <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                <p className="text-sm text-destructive">{shareHistoryError}</p>
                <Button variant="outline" size="sm" onClick={openShareHistory}>
                  Try again
                </Button>
              </div>
            ) : shareHistory ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">Total Shares Held</p>
                    <p className="text-lg font-semibold tabular-nums">{fmtShares(shareHistory.totals.shares)}</p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">Total Share Capital</p>
                    <p className="text-lg font-semibold tabular-nums">{formatCurrency(shareHistory.totals.amount)}</p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">Face Value per Share</p>
                    <p className="text-lg font-semibold tabular-nums">
                      {shareHistory.face_value ? formatCurrency(shareHistory.face_value) : "Not configured"}
                    </p>
                  </div>
                </div>

                {(shareHistory.totals.pendingCredit > 0 || shareHistory.totals.pendingDebit > 0) && (
                  <p className="text-xs text-muted-foreground">
                    Awaiting verification (not included above):
                    {shareHistory.totals.pendingCredit > 0 && ` purchases ${formatCurrency(shareHistory.totals.pendingCredit)}`}
                    {shareHistory.totals.pendingCredit > 0 && shareHistory.totals.pendingDebit > 0 && " ·"}
                    {shareHistory.totals.pendingDebit > 0 && ` withdrawals ${formatCurrency(shareHistory.totals.pendingDebit)}`}
                  </p>
                )}
                {shareHistory.share_balance !== null &&
                  Math.round(shareHistory.share_balance * 100) !== Math.round(shareHistory.totals.amount * 100) && (
                    <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      The member&apos;s share balance ({formatCurrency(shareHistory.share_balance)}) differs from the
                      total of verified share transactions ({formatCurrency(shareHistory.totals.amount)}).
                    </p>
                  )}

                {shareHistory.rows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center text-muted-foreground">
                    <Building2 className="mb-2 h-8 w-8 opacity-20" />
                    <p className="text-sm">No share capital transactions for this member.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/50">
                          <TableHead className="whitespace-nowrap text-xs">Date</TableHead>
                          <TableHead className="whitespace-nowrap text-xs">Voucher No.</TableHead>
                          <TableHead className="whitespace-nowrap text-xs">Transaction Type</TableHead>
                          <TableHead className="whitespace-nowrap text-right text-xs">No. of Shares</TableHead>
                          <TableHead className="whitespace-nowrap text-right text-xs">Amount</TableHead>
                          <TableHead className="whitespace-nowrap text-right text-xs">Debit</TableHead>
                          <TableHead className="whitespace-nowrap text-right text-xs">Credit</TableHead>
                          <TableHead className="whitespace-nowrap text-right text-xs">Running Balance</TableHead>
                          <TableHead className="whitespace-nowrap text-xs">Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {shareHistory.rows.map((r) => (
                          <TableRow key={r.id} className={r.status === "PENDING" ? "bg-amber-50/40 dark:bg-amber-950/20" : undefined}>
                            <TableCell className="whitespace-nowrap text-xs">{formatDate(r.date)}</TableCell>
                            <TableCell className="whitespace-nowrap font-mono text-xs">
                              {r.voucherNo ?? "---"}
                              {r.voucherType && <span className="ml-1 font-sans text-muted-foreground">({r.voucherType})</span>}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-xs">
                              {r.type}
                              {r.narration && (
                                <span className="block max-w-[220px] truncate text-muted-foreground" title={r.narration}>
                                  {r.narration}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{fmtShares(r.shares)}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{formatCurrency(r.amount)}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{r.debit > 0 ? formatCurrency(r.debit) : "---"}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{r.credit > 0 ? formatCurrency(r.credit) : "---"}</TableCell>
                            <TableCell className="text-right text-xs font-medium tabular-nums">
                              {r.runningBalance === null ? "---" : formatCurrency(r.runningBalance)}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-xs">
                              {r.status === "VERIFIED" ? (
                                <Badge variant="outline" className="border-green-200 bg-green-100 text-[10px] text-green-700">
                                  Verified
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="border-amber-200 bg-amber-100 text-[10px] text-amber-700">
                                  Pending Verification
                                </Badge>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  Latest first. Running balance and totals count verified transactions only; rejected vouchers are not shown.
                </p>
              </>
            ) : null}
          </div>

          <DialogFooter className="shrink-0 border-t px-6 py-3">
            <Button variant="outline" onClick={() => setShareHistoryOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardWrapper>
  )
}

/* Edit Member tab order, used by the Prev / Next buttons */
const EDIT_TAB_ORDER: MemberEditSection[] = ["personal", "address", "kyc", "membership"]

/* ── Edit Member form helpers (options match the Create Customer form) ── */
const CASTE_CATEGORY_OPTIONS = ["General", "BC", "DNC", "MBC", "OC", "SC", "ST", "N/A"]
// Same choices as the Create Customer form (app/customers)
const RELIGION_OPTIONS = ["Hinduism", "Christianity", "Islam", "Buddhism", "Sikhism"]
const OCCUPATION_OPTIONS = [
  "Farmer", "Cooperative", "Goverment/Public Sector", "Salaried", "Professional",
  "Self Employed / Business", "Student", "Retired", "Others", "N/A",
]
const QUALIFICATION_OPTIONS = [
  "No Formal Education", "Higher Secondery", "SSLC", "Diploma /ITI", "Graduate",
  "Post graduate", "Professional / Doctoral", "Others",
]
const RATION_CARD_TYPE_OPTIONS = ["PHH", "NPHH", "NPHH-S", "NPHH-NC", "PHH AAY", "Others"]

type EditFormProps = { k: string; form: Record<string, string>; onChange: (k: string, v: string) => void }

const GENDER_OPTIONS: [string, string][] = [["male", "Male"], ["female", "Female"], ["others", "Others"]]
const MARITAL_STATUS_OPTIONS: [string, string][] = [
  ["single", "Single"], ["married", "Married"], ["divorced", "Divorced"], ["widowed", "Widowed"],
]

// Tab that holds each Edit Member section's fields (Membership Details sit on Personal Details)
const SECTION_TAB: Record<MemberEditSection, "personal" | "address" | "kyc"> = {
  personal: "personal",
  membership: "personal",
  address: "address",
  kyc: "kyc",
}

const DETAIL_TABS = [
  { key: "personal", label: "Personal Details", icon: User },
  { key: "address", label: "Address", icon: MapPin },
  { key: "kyc", label: "KYC Details", icon: Shield },
  { key: "nominees", label: "Nominees", icon: Users },
  { key: "accounts", label: "Assets & Liabilities", icon: Wallet },
] as const

// Address fields in Enroll Member order: [key, label, digits]
const ADDRESS_FIELDS_UI: [string, string, number?][] = [
  ["house_no", "House / Door No."],
  ["street", "Street / Area"],
  ["village", "Revenue Village"],
  ["thaluk", "Taluk"],
  ["district", "District"],
  ["state", "State"],
  ["pincode", "PIN Code", 6],
  ["phone_no", "Phone", 10],
]

type FieldSpec = {
  k: string
  label: string
  required?: boolean
  options?: (string | [string, string])[]
  type?: string
  digits?: number
  max?: string
  mono?: boolean
  capitalize?: boolean
  /** Text shown in the read-only box (default: the member's value for k) */
  view?: string | null
  /** Never editable on this screen */
  locked?: boolean
  /** Error in Edit (default: the mandatory-field error for k) */
  error?: string
}

/* DOM id of an Edit field, used to focus the first missing field on Save */
const fieldId = (k: string) => `member-field-${k}`

// Mandatory fields: [verb, name as shown on screen] for "Please enter Member Name."
const MISSING_FIELD_TEXT: Record<string, ["enter" | "select", string]> = {
  full_name: ["enter", "Member Name"],
  date_of_birth: ["select", "Date of Birth"],
  gender: ["select", "Gender"],
  marital_status: ["select", "Marital Status"],
  occupation: ["select", "Occupation"],
  spouse_name: ["enter", "Spouse Name"],
  mobile_no: ["enter", "Mobile Number"],
  pan_no: ["enter", "PAN Card Number"],
  ration_card_type: ["select", "Ration Card Type"],
  other_document_no: ["enter", "Other Document Number"],
}

/* "Please enter …" message for an empty mandatory field, or null if the field isn't known */
function missingFieldMessage(k: string): string | null {
  const permanent = k.startsWith("permanent_")
  const base = permanent ? k.slice("permanent_".length) : k
  const address = ADDRESS_FIELDS_UI.find(([a]) => a === base)
  if (address) return `Please enter ${address[1]} in ${permanent ? "Permanent" : "Current"} Address.`
  const t = MISSING_FIELD_TEXT[k]
  return t ? `Please ${t[0]} ${t[1]}.` : null
}

/* "S/o" or "D/o" from the member's gender */
function relationPrefix(gender?: string | null) {
  const g = String(gender ?? "").trim().toLowerCase()
  if (g === "female") return "D/o"
  if (g === "male") return "S/o"
  return "S/o D/o"
}

/* Saved value that is not one of the standard options stays selectable */
function withCurrentOption(options: string[], current?: string | null) {
  return current && !options.includes(current) ? [current, ...options] : options
}

function HeaderChip({
  icon: Icon, mono, children,
}: { icon?: React.ComponentType<{ className?: string }>; mono?: boolean; children: React.ReactNode }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-foreground ${mono ? "font-mono" : ""}`}>
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
      <span className="truncate">{children}</span>
    </span>
  )
}

function StatusChip({ status }: { status?: string | null }) {
  const active = String(status ?? "").toUpperCase() === "ACTIVE"
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold uppercase ${
        active ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-600"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-emerald-500" : "bg-gray-400"}`} />
      {status || "—"}
    </span>
  )
}

/* Section title with a rule, same as Enroll Member */
function FormSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/80">{title}</h3>
        <div className="h-px flex-1 bg-border" />
      </div>
      {children}
    </section>
  )
}

function FormGrid({ cols, children }: { cols: 2 | 3 | 4; children: React.ReactNode }) {
  const colClass = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[cols]
  return <div className={`grid grid-cols-1 gap-x-6 gap-y-4 ${colClass}`}>{children}</div>
}

function AddressCard({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="border shadow-sm">
      <CardContent className="space-y-5 p-4 sm:p-5">
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
              <MapPin className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-semibold text-foreground">{title}</span>
          </div>
          {action}
        </div>
        {children}
      </CardContent>
    </Card>
  )
}

/* Read-only field: a box the same size and place as the input it becomes in Edit */
function ViewField({
  label, value, mono = false, capitalize = false, missing = false, locked = false,
}: {
  label: string
  value?: string | null
  mono?: boolean
  capitalize?: boolean
  /** Mandatory but empty on this record: "Not provided" in red */
  missing?: boolean
  /** In Edit: this field can't be changed here */
  locked?: boolean
}) {
  const text = String(value ?? "").trim()
  return (
    <div className="min-w-0 space-y-1.5">
      <Label className="text-sm font-medium">{label}</Label>
      {missing ? (
        <div className="flex h-9 items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-3 text-sm font-medium text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          Not provided
        </div>
      ) : (
        <div
          title={locked ? "Can't be changed here" : text || undefined}
          className={`flex h-9 min-w-0 items-center rounded-md border bg-muted/40 px-3 text-sm ${
            text ? "text-foreground" : "text-muted-foreground"
          } ${locked ? "cursor-not-allowed opacity-70" : ""}`}
        >
          <span className={`truncate ${mono && text ? "font-mono" : ""} ${capitalize ? "capitalize" : ""}`}>{text || "—"}</span>
        </div>
      )}
    </div>
  )
}

/* Field that does not apply (e.g. Spouse Name when not married) */
function HiddenField({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label className="text-sm font-medium text-muted-foreground">{label}</Label>
      <div className="flex h-9 items-center rounded-md border border-dashed px-3 text-xs text-muted-foreground">{text}</div>
    </div>
  )
}

/* One row of the KYC table: document, number (or its input in Edit), status */
function KycRow({
  label, value, display, required = false, missing = false, error, editor, note, mono = false, last = false,
}: {
  label: string
  value?: string | null
  /** Formatted number for the read-only view (default: value) */
  display?: string
  required?: boolean
  missing?: boolean
  error?: string
  /** Input shown in Edit; without one the row stays read-only */
  editor?: React.ReactNode
  note?: string
  mono?: boolean
  last?: boolean
}) {
  const entered = String(value ?? "").trim().length > 0
  const shown = display ?? String(value ?? "").trim()
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_96px] items-center gap-4 px-5 py-3.5 hover:bg-muted/20 ${last ? "" : "border-b"}`}>
      <span className="text-sm font-medium">
        {label}
        <RequiredStar show={required && !!editor} />
      </span>
      <div className="min-w-0 max-w-sm space-y-1">
        {editor ? (
          <>
            {editor}
            <FieldError error={error} />
          </>
        ) : missing && !note ? (
          <span className="flex items-center gap-1 text-sm font-medium text-destructive">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            Not provided
          </span>
        ) : (
          <span className={`block truncate text-sm ${entered ? "text-foreground" : "text-muted-foreground"} ${mono && entered ? "font-mono" : ""}`}>
            {entered ? shown : "—"}
          </span>
        )}
        {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
      </div>
      <div className="flex justify-center">
        {entered && error ? (
          <Badge variant="outline" className="border-destructive/40 text-[10px] font-semibold text-destructive">Invalid</Badge>
        ) : entered ? (
          <Badge className="border-emerald-200 bg-emerald-50 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50">
            <CheckCircle2 className="mr-1 h-2.5 w-2.5" /> Entered
          </Badge>
        ) : missing ? (
          <Badge variant="outline" className="border-destructive/40 text-[10px] font-semibold text-destructive">Missing</Badge>
        ) : (
          <Badge variant="outline" className="text-[10px] font-medium text-muted-foreground">
            {required ? "Required" : "Optional"}
          </Badge>
        )}
      </div>
    </div>
  )
}

function RequiredStar({ show }: { show?: boolean }) {
  return show ? <span className="ml-0.5 text-destructive" aria-hidden="true">*</span> : null
}

function FieldError({ error }: { error?: string }) {
  return error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null
}

function EditInput({
  label, k, form, onChange, type = "text", digits, required, error, disabled, max,
}: EditFormProps & { label: string; type?: string; digits?: number; required?: boolean; error?: string; disabled?: boolean; max?: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label className="text-sm font-medium">{label}<RequiredStar show={required} /></Label>
      <Input
        id={fieldId(k)}
        type={type}
        inputMode={digits ? "numeric" : undefined}
        maxLength={digits}
        max={max}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        className={error ? "border-destructive focus-visible:ring-destructive" : undefined}
        value={form[k] ?? ""}
        onChange={(e) => onChange(k, digits ? e.target.value.replace(/\D/g, "") : e.target.value)}
      />
      <FieldError error={error} />
    </div>
  )
}

function EditSelect({
  label, k, form, onChange, options, required, error,
}: EditFormProps & { label: string; options: (string | [string, string])[]; required?: boolean; error?: string }) {
  const items = options.map((o) => (Array.isArray(o) ? o : [o, o])) as [string, string][]
  const current = form[k] ?? ""
  // Keep a saved value visible even if it isn't one of the standard options
  if (current && !items.some(([value]) => value === current)) items.unshift([current, current])
  return (
    <div className="min-w-0 space-y-1.5">
      <Label className="text-sm font-medium">{label}<RequiredStar show={required} /></Label>
      <Select value={current} onValueChange={(val) => onChange(k, val)}>
        <SelectTrigger id={fieldId(k)} aria-invalid={error ? true : undefined} className={error ? "border-destructive" : undefined}>
          <SelectValue placeholder="Select" />
        </SelectTrigger>
        <SelectContent>
          {items.map(([value, text]) => (
            <SelectItem key={value} value={value}>{text}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError error={error} />
    </div>
  )
}

/* Age in whole years on the business date from a YYYY-MM-DD date of birth (never negative) */
function calcAge(dob: string | null | undefined, businessDate: string): string {
  const age = customerAge(dob, businessDate)
  return age === null ? "" : String(age)
}

/* Icon for each account type */
// Screen that shows an account's full details (none for share capital)
function accountViewHref(acc: { account_type: string; account_number: string }): string | null {
  const no = encodeURIComponent(acc.account_number)
  switch (acc.account_type) {
    case "Savings":
      return `/savings/view_account?account=${no}`
    case "Term Deposit":
    case "Recurring Deposit":
    case "Pigmy Deposit":
      return `/fixed-deposits/view?account=${no}`
    case "Loan":
      return `/loans/${no}`
    default:
      return null
  }
}

// Share counts: whole shares without decimals, part shares to 2 decimals
const fmtShares = (n: number | null) =>
  n === null ? "---" : Number.isInteger(n) ? formatCount(n) : formatAmount(n)

const fmtInr = (n: number | null | undefined) =>
  formatCurrency(n)

const fmtDay = (d: string | null | undefined) =>
  d ? formatDate(d) : "---"

// Status badge colours shared by both tables
function statusBadgeClass(status: string, side: "asset" | "liability") {
  const s = String(status || "").toUpperCase()
  if (s === "ACTIVE") {
    return side === "asset"
      ? "bg-emerald-100 text-emerald-700 border-emerald-200 text-[10px]"
      : "bg-green-100 text-green-700 border-green-200 text-[10px]"
  }
  if (s === "OVERDUE") return "bg-red-600 text-white border-red-700 text-[10px]"
  if (s === "MATURITY" || s === "MATURED") return "bg-orange-100 text-orange-700 border-orange-200 text-[10px]"
  return "text-[10px]"
}

function AccountTypeIcon({ type }: { type: string }) {
  switch (type) {
    case "Loan":
      return <CreditCard className="h-4 w-4 text-red-500" />
    case "Savings":
      return <PiggyBank className="h-4 w-4 text-emerald-500" />
    case "Term Deposit":
      return <Landmark className="h-4 w-4 text-blue-500" />
    case "Recurring Deposit":
      return <Calendar className="h-4 w-4 text-violet-500" />
    case "Pigmy Deposit":
      return <Wallet className="h-4 w-4 text-amber-500" />
    case "Share Capital":
      return <Building2 className="h-4 w-4 text-teal-500" />
    default:
      return <Banknote className="h-4 w-4 text-muted-foreground" />
  }
}
