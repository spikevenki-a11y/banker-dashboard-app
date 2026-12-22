"use client"

import { popup } from "@/lib/popup"
import { formatDate } from "@/lib/date-format"
import { calculateAge } from "@/lib/member-age"
import { useState, useEffect, useCallback } from "react"
import { useAuth } from "@/lib/auth-context"
import { useRouter, useSearchParams } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Camera, PenTool, ArrowLeft, ArrowUpCircle, Search, User, MapPin,
  ShieldCheck, Building2, CheckCircle2, AlertCircle, AlertTriangle, Pencil, Phone, Users,
  Check, Copy, Eye, X, ChevronLeft, ChevronRight, Hash,
} from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { customerDocumentUrl, useCustomerDocuments } from "@/components/customer-photo-signature"
import { NomineeEditor, type NomineeEntry } from "@/components/nominee-editor"
import { enrollNomineeBlocker, type NomineeProvided } from "@/lib/member-nominee-rules"
import {
  MEMBER_TYPE_MEMBER,
  MEMBER_TYPE_NOMINAL,
  getEnrollmentRules,
  getMemberTypeError,
  type EnrollmentRules,
} from "@/lib/membership-enrollment-rules"

type OtherBranchMembership = {
  membership_no: string
  branch_id: string
  branch_name: string
  membership_class: string | null
  member_type: string | null
  status: string | null
  join_date: string | null
}

// Class A = Member, Class B = Nominal Member (as assigned by /api/memberships/create)
function membershipTypeLabel(m: OtherBranchMembership) {
  const cls = (m.membership_class || "").trim().toUpperCase()
  if (cls === "A") return "Member"
  if (cls === "B") return "Nominal Member"
  return m.member_type || "---"
}

type NewMemberForm = {
  spouse_name: string | number | readonly string[] | undefined
  boardresolutiondate: string | number | readonly string[] | undefined
  board_resolution_number: string | number | readonly string[] | undefined
  ledger_folio_number: string | number | readonly string[] | undefined
  aadhaar_no: string
  customer_code?: string
  full_name: string
  father_name?: string
  gender: string
  customer_type?: string
  house_no?: string
  street?: string
  village?: string
  thaluk?: string
  district?: string
  state?: string
  pincode?: string
  email: string
  phone: string
  address: string
  member_type: string
  date_of_birth: string
  dob?: string
  pan_no?: string
  ration_no?: string
  driving_license_no?: string
  id_type: string
  id_number: string
  spouseName?: string
  boardResolutionNumber?: string
  boardResolutionDate?: string
  ledgerFolioNumber?: string
}

// ─── Sub-components (match the visual language of the Create Customer screen) ──

/** "Nominee provided?" — always mandatory: Select One / Yes / No. */
function NomineeProvidedQuestion({
  value,
  onChange,
  disabled,
  error,
}: {
  value: NomineeProvided
  onChange: (v: NomineeProvided) => void
  disabled?: boolean
  error?: string
}) {
  return (
    <div className="max-w-xs space-y-1.5">
      <Label htmlFor="nominee-provided" className="text-sm">
        Nominee provided?<span className="text-red-600" aria-hidden="true"> *</span>
      </Label>
      <Select value={value || "SELECT"} onValueChange={(v) => onChange(v === "SELECT" ? "" : (v as NomineeProvided))} disabled={disabled}>
        <SelectTrigger
          id="nominee-provided"
          className="w-full"
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "nominee-provided-error" : undefined}
        >
          <SelectValue placeholder="Select One" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="SELECT">Select One</SelectItem>
          <SelectItem value="YES">Yes</SelectItem>
          <SelectItem value="NO">No</SelectItem>
        </SelectContent>
      </Select>
      {error && (
        <p id="nominee-provided-error" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}

// Section title with a rule — same look as View Member (FormSection). `icon` is accepted
// for the existing call sites but not drawn, as on View Member.
function FieldGroup({ title, children }: { title: string; icon?: React.ElementType; children: React.ReactNode }) {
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

function FormRow({ children, cols = 4 }: { children: React.ReactNode; cols?: number }) {
  // Same grid as View Member (FormGrid)
  const colMap: Record<number, string> = {
    2: "sm:grid-cols-2",
    3: "sm:grid-cols-2 lg:grid-cols-3",
    4: "sm:grid-cols-2 lg:grid-cols-4",
    5: "sm:grid-cols-2 lg:grid-cols-5",
  }
  return (
    <div className={`grid grid-cols-1 gap-x-6 gap-y-4 ${colMap[cols] ?? colMap[4]}`}>
      {children}
    </div>
  )
}

function Field({
  id, label, required, hint, className, children,
}: {
  id?: string; label: string; required?: boolean; hint?: string; className?: string; children: React.ReactNode
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
        {required && <span className="ml-0.5 text-destructive">*</span>}
      </Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

// Read-only customer detail (all saved customer information, display only)
function InfoGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
}

function InfoItem({ label, value, mono, className }: { label: string; value?: string | null; mono?: boolean; className?: string }) {
  const text = value === undefined || value === null || String(value).trim() === "" ? "---" : String(value)
  return (
    <div className={`min-w-0 rounded-md border bg-muted/40 px-3 py-2 ${className ?? ""}`}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-0.5 break-words text-sm font-medium ${mono ? "font-mono" : ""}`}>{text}</p>
    </div>
  )
}

function joinAddress(parts: (string | null | undefined)[], pincode?: string | null) {
  const a = parts.filter((x) => x && String(x).trim()).join(", ")
  if (!a && !pincode) return ""
  return pincode ? `${a}${a ? " - " : ""}${pincode}` : a
}

function ageFrom(dob?: string | null) {
  if (!dob) return ""
  const d = new Date(dob)
  if (isNaN(d.getTime())) return ""
  const now = new Date()
  let age = now.getFullYear() - d.getFullYear()
  const m = now.getMonth() - d.getMonth()
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--
  return age >= 0 ? String(age) : ""
}

/** "9843127560" → "+91 98431 27560"; anything else is shown as entered. */
function formatMobile(mobile?: string | null) {
  const digits = String(mobile ?? "").replace(/\D/g, "")
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits
  if (local.length !== 10) return mobile ? String(mobile) : ""
  return `+91 ${local.slice(0, 5)} ${local.slice(5)}`
}

/** Only the last 4 digits of the Aadhaar are shown: "XXXX XXXX 4821". */
function maskAadhaar(aadhaar?: string | null) {
  const digits = String(aadhaar ?? "").replace(/\D/g, "")
  return digits.length >= 4 ? `XXXX XXXX ${digits.slice(-4)}` : ""
}

/**
 * The member just created, for the success popup: loaded from the saved record
 * (GET /api/members/profile); the form's values only if that lookup fails.
 */
type CreatedMember = {
  membershipNo: string
  name: string
  /** membership status from the record; "" when it couldn't be loaded */
  status: string
  fatherOrSpouse: string
  dob: string
  mobile: string
  aadhaar: string
}

function SuccessField({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 px-5 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-1 truncate text-[15px] font-semibold text-foreground">{value || "-"}</div>
    </div>
  )
}

// Small grey chip under the member name — same as View Member's header chips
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

// Tabs shown as steps, same as View Member
const ENROLL_STEPS = [
  { key: "personal", label: "Personal Details", icon: User },
  { key: "address", label: "Address", icon: MapPin },
  { key: "kyc", label: "KYC Details", icon: ShieldCheck },
  { key: "nominees", label: "Nominees", icon: Users },
] as const

function UploadZone({
  preview, icon: Icon, label, sublabel, onChange,
}: {
  preview: string | null; icon: React.ElementType; label: string; sublabel: string; onChange: (f: File) => void
}) {
  return (
    <label className="group cursor-pointer">
      <input type="file" accept="image/*" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onChange(f) }} />
      <div className="relative flex flex-col items-center gap-2">
        <div className={[
          "relative h-24 w-24 overflow-hidden rounded-xl border-2 border-dashed transition-all",
          "group-hover:border-amber-400 group-hover:shadow-md",
          preview ? "border-amber-300 bg-amber-50/30" : "border-muted-foreground/25 bg-muted/30",
        ].join(" ")}>
          {preview ? (
            <img src={preview} alt={label} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-muted-foreground/50 group-hover:text-amber-500 transition-colors">
              <Icon className="h-7 w-7" />
              <span className="text-[9px] font-medium uppercase tracking-wide">{sublabel}</span>
            </div>
          )}
          {preview && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity">
              <Pencil className="h-4 w-4 text-white" />
            </div>
          )}
        </div>
        <span className="text-xs font-medium text-muted-foreground group-hover:text-foreground transition-colors">
          {label}
        </span>
      </div>
    </label>
  )
}

export default function EnrollMemberPage() {
  const { user } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [isSearching, setIsSearching] = useState(false)
  const [hasAutoSearched, setHasAutoSearched] = useState(false)
  const [fieldsReadOnly, setFieldsReadOnly] = useState(true)
  const [memberFieldsReadOnly, setMemberFieldsReadOnly] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCustomerNotFoundOpen, setIsCustomerNotFoundOpen] = useState(false)
  // Customer already holds an active membership in this branch (server returns 409)
  const [isAlreadyEnrolledOpen, setIsAlreadyEnrolledOpen] = useState(false)
  const [isSuccessDialogOpen, setIsSuccessDialogOpen] = useState(false)
  const [createdMember, setCreatedMember] = useState<CreatedMember | null>(null)
  const [memberNoCopied, setMemberNoCopied] = useState(false)
  const [photo, setPhoto] = useState<File | null>(null)
  const [signature, setSignature] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [signaturePreview, setSignaturePreview] = useState<string | null>(null)
  // Full customer record from the Aadhaar lookup (display only; not sent on submit)
  const [customerDetails, setCustomerDetails] = useState<Record<string, any> | null>(null)
  const customerDocs = useCustomerDocuments(customerDetails?.customer_code)
  const storedPhotoUrl = customerDocs.docs.photo ? customerDocumentUrl(customerDocs.docs.photo) : null
  const storedSignatureUrl = customerDocs.docs.signature ? customerDocumentUrl(customerDocs.docs.signature) : null
  const cd = customerDetails || {}
  // Existing memberships of the found customer in other branches
  const [otherMemberships, setOtherMemberships] = useState<OtherBranchMembership[]>([])
  const [isOtherMembershipsOpen, setIsOtherMembershipsOpen] = useState(false)
  // Nominees for the new membership (saved with it in nominee_details)
  const [nominees, setNominees] = useState<NomineeEntry[]>([])
  // "Nominee provided?" — mandatory; "" = Select One
  const [nomineeProvided, setNomineeProvided] = useState<NomineeProvided>("")
  // Something typed in the nominee entry form that has not been added yet
  const [nomineeDraftStarted, setNomineeDraftStarted] = useState(false)
  // Create Member was pressed: show the Nominees tab's errors
  const [nomineeErrorsShown, setNomineeErrorsShown] = useState(false)
  const [activeTab, setActiveTab] = useState("personal")
  const stepIndex = Math.max(0, ENROLL_STEPS.findIndex((s) => s.key === activeTab))
  const [businessDate, setBusinessDate] = useState<string>("")
  // Membership types this branch may enroll (hierarchy level 2 → Nominal Member only).
  // Until loaded the existing options are shown; the API enforces the rule regardless.
  const [enrollmentRules, setEnrollmentRules] = useState<EnrollmentRules>(() => getEnrollmentRules(null))
  const defaultMemberType = enrollmentRules.nominal_only ? MEMBER_TYPE_NOMINAL : MEMBER_TYPE_MEMBER
  useEffect(() => {
    fetch("/api/memberships/enrollment-rules", { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        if (!d?.success) return
        const rules = getEnrollmentRules(d.hierarchy_level ?? null)
        setEnrollmentRules(rules)
        if (rules.nominal_only) setNewMember((prev) => ({ ...prev, member_type: MEMBER_TYPE_NOMINAL }))
      })
      .catch(() => {})
  }, [])
  useEffect(() => {
    fetch("/api/fas/get-login-date", { credentials: "include" })
      .then((r) => r.json())
      .then((d) => d?.businessDate && setBusinessDate(String(d.businessDate).slice(0, 10)))
      .catch(() => {})
  }, [])

  const [newMember, setNewMember] = useState<NewMemberForm>({
    aadhaar_no: "",
    customer_code: "",
    full_name: "",
    father_name: "",
    gender: "",
    email: "",
    phone: "",
    address: "",
    member_type: "member",
    date_of_birth: "",
    id_type: "",
    id_number: "",
    spouseName: "",
    boardResolutionNumber: "",
    spouse_name: "",
    boardresolutiondate: "",
    board_resolution_number: "",
    ledger_folio_number: "",
  })

  useEffect(() => {
    if (!photo) return
    const url = URL.createObjectURL(photo)
    setPhotoPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  useEffect(() => {
    if (!signature) return
    const url = URL.createObjectURL(signature)
    setSignaturePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [signature])

  // Shows a popup when the customer already holds memberships in other branches.
  // Any failure here is ignored so registration continues as normal.
  const checkOtherBranchMemberships = async (customerCode?: string) => {
    setOtherMemberships([])
    if (!customerCode) return
    try {
      const res = await fetch(
        `/api/memberships/other-branches?customer_code=${encodeURIComponent(String(customerCode).trim())}`,
        { credentials: "include" }
      )
      const data = await res.json().catch(() => null)
      if (res.ok && data?.success && data.memberships.length > 0) {
        setOtherMemberships(data.memberships)
        setIsOtherMembershipsOpen(true)
      }
    } catch {
      // ignore
    }
  }

  // Function to search by Aadhaar
  const searchByAadhaar = useCallback(async (aadhaarNo: string) => {
    if (!aadhaarNo || aadhaarNo.length < 12) {
      return false
    }

    setIsSearching(true)
    setCustomerDetails(null)
    setNominees([])
    setNomineeProvided("")
    setNomineeErrorsShown(false)
    try {
      const response = await fetch("/api/customers/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aadhaar_no: aadhaarNo }),
      })

      const data = await response.json()
      console.log("Aadhaar lookup response:", data)

      if (data.found && data.customer) {
        const customer = data.customer
        setCustomerDetails(customer)
        setNewMember(prev => ({
          ...prev,
          aadhaar_no: aadhaarNo,
          customer_code: customer.customer_code,
          customer_type: customer.customer_type || "",
          full_name: customer.full_name || "",
          father_name: customer.father_name || "",
          gender: customer.gender || "",
          email: customer.email || "",
          phone: customer.mobile_no || "",
          date_of_birth: customer.date_of_birth || "",
          spouseName: customer.spouse_name || "",
          house_no: customer.house_no || "",
          street: customer.street || "",
          village: customer.village || "",
          thaluk: customer.thaluk || customer.taluk || "",
          district: customer.district || "",
          state: customer.state || "",
          pincode: customer.pincode || "",
          pan_no: customer.pan_no || "",
          ration_no: customer.ration_no || "",
          driving_license_no: customer.driving_license_no || "",
          address: `${customer.house_no || ""}, ${customer.street || ""} ,${customer.village || ""} ,${customer.thaluk || ""} ,${customer.district || ""} ,${customer.state || ""} - ${customer.pincode || ""}`,
        }))
        setFieldsReadOnly(true)
        setMemberFieldsReadOnly(false)
        checkOtherBranchMemberships(customer.customer_code)
        return true
      } else {
        setIsCustomerNotFoundOpen(true)
        return false
      }
    } catch (error) {
      console.error("Aadhaar lookup error:", error)
      popup.error("Failed to lookup customer. Please try again.")
      return false
    } finally {
      setIsSearching(false)
    }
  }, [])

  // Auto-search when aadhaar param is present in URL (from Create Customer flow)
  useEffect(() => {
    const aadhaarFromUrl = searchParams.get("aadhaar")
    if (aadhaarFromUrl && !hasAutoSearched) {
      setHasAutoSearched(true)
      setNewMember(prev => ({ ...prev, aadhaar_no: aadhaarFromUrl }))
      searchByAadhaar(aadhaarFromUrl)
    }
  }, [searchParams, hasAutoSearched, searchByAadhaar])

  const handleAadhaarSearch = async () => {
    if (!newMember.aadhaar_no || newMember.aadhaar_no.length < 12) {
      popup.warning("Please enter a valid 12-digit Aadhaar number")
      return
    }
    await searchByAadhaar(newMember.aadhaar_no)
  }

  const handleEnrollMember = async () => {
    const memberTypeError = getMemberTypeError(enrollmentRules, newMember.member_type)
    if (memberTypeError) {
      popup.warning(memberTypeError)
      return
    }
    const nomineeBlock = enrollNomineeBlocker(nomineeProvided, nominees, {
      draftStarted: nomineeProvided === "YES" && nomineeDraftStarted,
    })
    if (nomineeBlock) {
      setNomineeErrorsShown(true)
      setActiveTab("nominees")
      popup.warning(nomineeBlock.message)
      return
    }
    setIsSubmitting(true)
    try {
      const res = await fetch("/api/memberships/create", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...newMember,
          nominee_provided: nomineeProvided,
          nominees: nomineeProvided === "YES" ? nominees : [],
        }),
      })

      const data = await res.json()
      if (res.status === 409) {
        setIsAlreadyEnrolledOpen(true)
        return
      }
      if (!res.ok) throw new Error(data.error)
      const membershipNo = String(data?.membership_no ?? "").trim()
      // No member number back → don't show the success popup
      if (!data?.success || !membershipNo) throw new Error(data?.error || "No member number was returned")

      // Popup details from the saved record. The member is already created, so a failed
      // lookup only falls back to the form's values — it is never reported as a failure.
      const fromForm: CreatedMember = {
        membershipNo,
        name: newMember.full_name,
        status: "",
        fatherOrSpouse: newMember.father_name || String(newMember.spouseName ?? newMember.spouse_name ?? ""),
        dob: newMember.date_of_birth || newMember.dob || "",
        mobile: newMember.phone,
        aadhaar: newMember.aadhaar_no,
      }
      let created = fromForm
      try {
        const pr = await fetch(`/api/members/profile?membership_no=${encodeURIComponent(membershipNo)}`, { credentials: "include" })
        const pd = await pr.json().catch(() => null)
        const p = pr.ok && pd?.found ? pd.profile : null
        if (p) {
          created = {
            membershipNo: String(p.membership_no ?? membershipNo),
            name: String(p.full_name ?? "").trim() || fromForm.name,
            status: String(p.status ?? "").trim().toUpperCase(),
            fatherOrSpouse: String(p.father_name ?? "").trim() || String(p.spouse_name ?? "").trim() || fromForm.fatherOrSpouse,
            dob: p.date_of_birth || fromForm.dob,
            mobile: String(p.mobile_no ?? "").trim() || fromForm.mobile,
            aadhaar: String(p.aadhaar_no ?? "").trim() || fromForm.aadhaar,
          }
        }
      } catch {
        /* keep the form's values */
      }

      setCreatedMember(created)
      setMemberNoCopied(false)
      setIsSuccessDialogOpen(true)

      // Reset form
      setNewMember({
        aadhaar_no: "",
        customer_code: "",
        full_name: "",
        father_name: "",
        gender: "",
        email: "",
        phone: "",
        address: "",
        member_type: defaultMemberType,
        date_of_birth: "",
        dob: "",
        id_type: "",
        id_number: "",
        spouse_name: "",
        boardresolutiondate: "",
        board_resolution_number: "",
        ledger_folio_number: "",
      })
      setFieldsReadOnly(true)
      setMemberFieldsReadOnly(true)
      setCustomerDetails(null)
      setNominees([])
      setNomineeProvided("")
      setNomineeErrorsShown(false)
      setActiveTab("personal")
    } catch (e: any) {
      popup.error("Failed to create member: " + e.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <DashboardWrapper>
      <div className="mx-auto max-w-7xl space-y-6">

        {/* ── Page header (same as View Member) ── */}
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push("/members")}>
            <ArrowLeft className="h-5 w-5" />
            <span className="sr-only">Back to members</span>
          </Button>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Register a new Membership details</h1>
            <p className="text-sm text-muted-foreground">
              Search by Aadhaar to enroll an existing customer as a member
            </p>
          </div>
        </div>

        {/* ── Customer Lookup ── */}
        <Card>
          <CardHeader className="">
            <CardTitle className="flex items-center gap-2 text-base">
              <Search className="h-4 w-4" />
              Customer Lookup
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
              <Field id="customer_type_select" label="Operation Type" className="md:col-span-1">
                <select
                  id="customer_type_select"
                  className="flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] md:text-sm"
                >
                  <option value="">Select Category</option>
                  <option value="individual">Individual</option>
                  <option value="organization">Organization</option>
                </select>
              </Field>
              <Field id="aadhaar" label="Aadhaar Card Number" required className="md:col-span-4">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      id="aadhaar"
                      className="pl-8"
                      placeholder="Enter 12-digit Aadhaar number"
                      maxLength={12}
                      value={newMember.aadhaar_no}
                      onChange={(e) => {
                        const value = e.target.value.replace(/\D/g, "")
                        setNewMember({ ...newMember, aadhaar_no: value })
                      }}
                    />
                  </div>
                  <Button
                    onClick={handleAadhaarSearch}
                    disabled={isSearching || newMember.aadhaar_no.length !== 12}
                    className="shrink-0 gap-2"
                  >
                    <Search className="h-4 w-4" />
                    {isSearching ? "Searching..." : "Search"}
                  </Button>
                </div>
              </Field>
            </div>
          </CardContent>
        </Card>

        {/* ── Member snapshot ── */}
        <Card>
          <CardContent className="py-5">
            <div className="flex flex-col gap-5 md:flex-row md:items-center md:gap-6">
              <div className="flex min-w-0 flex-1 items-start gap-5">
              {/* Initial of the member's name, as on View Member */}
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-amber-50 text-2xl font-semibold text-amber-600">
                {newMember.full_name.trim().charAt(0).toUpperCase() || <User className="h-7 w-7" />}
              </div>
              <div className="min-w-0 flex-1">
              {/* Identity fields */}
              <div className="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id="customer_type" label="Customer Type">
                  <Select
                    value={newMember.customer_type}
                    disabled={true}
                    onValueChange={(value) => setNewMember({ ...newMember, customer_type: value })}
                  >
                    <SelectTrigger id="customer_type" className="w-full">
                      <SelectValue placeholder="Select category" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="individual">Individual</SelectItem>
                      <SelectItem value="organization">Organization</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>

                
                <Field id="name" label="Full Name" required>
                  <Input
                    id="name"
                    placeholder="Full Name"
                    value={newMember.full_name}
                    onChange={(e) => setNewMember({ ...newMember, full_name: e.target.value })}
                  />
                </Field>
                <Field label="Account Type">
                  <Select
                    value={newMember.member_type}
                    onValueChange={(value) => setNewMember({ ...newMember, member_type: value })}
                  >
                    <SelectTrigger className={`${memberFieldsReadOnly ? "bg-muted" : ""} w-full`} defaultValue={0}>
                      <SelectValue placeholder="Select account type" />
                    </SelectTrigger>
                    <SelectContent>
                      {!enrollmentRules.nominal_only && <SelectItem value="0" >Select Account Type</SelectItem>}
                      {!enrollmentRules.nominal_only && <SelectItem value={MEMBER_TYPE_MEMBER}>Member</SelectItem>}
                      <SelectItem value={MEMBER_TYPE_NOMINAL}>Nominal Member</SelectItem>
                    </SelectContent>
                  </Select>
                  {enrollmentRules.nominal_only && (
                    <p className="text-xs text-muted-foreground">
                      Only Nominal Member enrollment is allowed for this branch (hierarchy level 2).
                    </p>
                  )}
                </Field>


                <Field id="father_name" label="Father's Name" required>
                  <Input
                    id="father_name"
                    placeholder="Father's Name"
                    value={newMember.father_name}
                    onChange={(e) => setNewMember({ ...newMember, father_name: e.target.value })}
                  />
                </Field>
              </div>
              {(newMember.customer_code || newMember.aadhaar_no.length === 12 || newMember.phone) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {newMember.customer_code && <HeaderChip icon={Hash} mono>{String(newMember.customer_code).trim()}</HeaderChip>}
                  {newMember.aadhaar_no.length === 12 && <HeaderChip icon={ShieldCheck} mono>{maskAadhaar(newMember.aadhaar_no)}</HeaderChip>}
                  {newMember.phone && <HeaderChip icon={Phone} mono>{newMember.phone}</HeaderChip>}
                </div>
              )}
              </div>
              </div>

              {/* Photo & Signature, as on View Member */}
              <div className="flex shrink-0 flex-wrap items-end gap-4 border-t pt-4 md:border-t-0 md:border-l md:pl-6 md:pt-0">
                <UploadZone
                  preview={photoPreview || storedPhotoUrl}
                  icon={Camera}
                  label="Photo"
                  sublabel="Upload"
                  onChange={(f) => setPhoto(f)}
                />
                <UploadZone
                  preview={signaturePreview || storedSignatureUrl}
                  icon={PenTool}
                  label="Signature"
                  sublabel="Upload"
                  onChange={(f) => setSignature(f)}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── Tabs as steps (same as View Member) ── */}
        <nav aria-label="Membership details" className="overflow-x-auto px-1">
          <div className="flex min-w-max items-center md:min-w-0">
            {ENROLL_STEPS.map((step, i) => {
              const active = activeTab === step.key
              const needsAttention =
                step.key === "nominees" && nomineeErrorsShown && !!enrollNomineeBlocker(nomineeProvided, nominees)
              return (
                <div key={step.key} className="flex flex-1 items-center last:flex-none">
                  <button
                    type="button"
                    onClick={() => setActiveTab(step.key)}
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
                      <step.icon className="h-4 w-4" />
                    </span>
                    <span
                      className={`whitespace-nowrap text-sm ${
                        active ? "font-semibold text-foreground" : "font-medium text-muted-foreground group-hover:text-foreground"
                      }`}
                    >
                      {step.label}
                    </span>
                    {step.key === "nominees" && nomineeProvided === "YES" && nominees.length > 0 && (
                      <span className="rounded-full bg-muted px-1.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
                        {nominees.length}
                      </span>
                    )}
                    {needsAttention && (
                      <span
                        className="rounded-full bg-destructive/10 px-1.5 text-[10px] font-semibold text-destructive"
                        title="Needs attention"
                      >
                        !
                      </span>
                    )}
                  </button>
                  {i < ENROLL_STEPS.length - 1 && <div className="mx-3 h-px min-w-6 flex-1 bg-border" />}
                </div>
              )
            })}
          </div>
        </nav>

        {/* ── Tab content ── */}
        <Card>
          <CardContent className="p-0">
            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">

              {/* PERSONAL DETAILS TAB */}
              <TabsContent value="personal" className="p-6 space-y-8 mt-0">
                <FieldGroup title="Basic Information" icon={User}>
                  <FormRow cols={3}>
                    <Field label="Date of Birth">
                      <Input
                        value={newMember.date_of_birth}
                        type="date"
                        onChange={(e) => setNewMember({ ...newMember, dob: e.target.value })}
                        readOnly={fieldsReadOnly}
                        className={fieldsReadOnly ? "bg-muted" : ""}
                      />
                    </Field>
                    <Field label="Gender">
                      <Select
                        value={newMember.gender}
                        onValueChange={(value) => setNewMember({ ...newMember, gender: value })}
                      >
                        <SelectTrigger className={`w-full ${fieldsReadOnly ? "bg-muted" : ""}`}>
                          <SelectValue placeholder="Select gender" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="male">Male</SelectItem>
                          <SelectItem value="female">Female</SelectItem>
                          <SelectItem value="others">Others</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label="Spouse Name">
                      <Input
                        value={newMember.spouseName}
                        onChange={(e) => setNewMember({ ...newMember, spouseName: e.target.value })}
                        readOnly={fieldsReadOnly}
                        className={fieldsReadOnly ? "bg-muted" : ""}
                      />
                    </Field>
                  </FormRow>
                </FieldGroup>

                <FieldGroup title="Additional Details">
                  <InfoGrid>
                    <InfoItem label="Customer Code" value={cd.customer_code?.trim()} mono />
                    <InfoItem label="Age" value={ageFrom(cd.date_of_birth)} />
                    <InfoItem label="Marital Status" value={cd.marital_status} className="capitalize" />
                    <InfoItem label="Caste Category" value={cd.caste_category} />
                    <InfoItem label="Occupation" value={cd.occupation} />
                    <InfoItem label="Qualification" value={cd.qualification} />
                    <InfoItem label="Qualification Details" value={cd.qualification_details} />
                    <InfoItem label="DCCB Account Number" value={cd.dccb_account_number} mono />
                  </InfoGrid>
                </FieldGroup>

                <FieldGroup title="Contact Details" icon={Phone}>
                  <InfoGrid>
                    <InfoItem label="Mobile Number" value={cd.mobile_no} />
                    <InfoItem label="Alternate Mobile" value={cd.alt_mobile_no} />
                    <InfoItem label="Email" value={cd.email || cd.address_email} className="sm:col-span-2" />
                  </InfoGrid>
                </FieldGroup>

                <FieldGroup title="Board Resolution & Ledger">
                  <FormRow cols={3}>
                    <Field label="Board Resolution Number">
                      <Input
                        value={newMember.boardResolutionNumber}
                        onChange={(e) => setNewMember({ ...newMember, boardResolutionNumber: e.target.value })}
                        className={fieldsReadOnly ? "bg-muted" : ""}
                      />
                    </Field>
                    <Field label="Board Resolution Date">
                      <Input
                        type="date"
                        value={newMember.boardResolutionDate}
                        onChange={(e) => setNewMember({ ...newMember, boardResolutionDate: e.target.value })}
                        className={fieldsReadOnly ? "bg-muted" : ""}
                      />
                    </Field>
                    <Field label="Ledger Folio Number">
                      <Input
                        value={newMember.ledgerFolioNumber}
                        onChange={(e) => setNewMember({ ...newMember, ledgerFolioNumber: e.target.value })}
                        className={fieldsReadOnly ? "bg-muted" : ""}
                      />
                    </Field>
                  </FormRow>
                </FieldGroup>
              </TabsContent>

              {/* ADDRESS TAB */}
              <TabsContent value="address" className="p-6 mt-0 space-y-8">
                <FieldGroup title="Address & Contact" icon={MapPin}>
                  <FormRow cols={3}>
                    <Field id="address" label="Address" className="sm:col-span-2">
                      <Input
                        id="address"
                        placeholder="123 Main St, City, State ZIP"
                        value={newMember.address}
                        onChange={(e) => setNewMember({ ...newMember, address: e.target.value })}
                        readOnly={fieldsReadOnly}
                        className={fieldsReadOnly ? "bg-muted" : ""}
                      />
                    </Field>
                    <Field label="Mobile Number">
                      <div className="relative">
                        <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          className={`pl-8 ${fieldsReadOnly ? "bg-muted" : ""}`}
                          value={newMember.phone}
                          readOnly={fieldsReadOnly}
                        />
                      </div>
                    </Field>
                  </FormRow>
                </FieldGroup>

                <FieldGroup title="Current Address" icon={MapPin}>
                  <InfoGrid>
                    <InfoItem label="House / Door No." value={cd.house_no} />
                    <InfoItem label="Street / Area" value={cd.street} />
                    <InfoItem label="Village" value={cd.village} />
                    <InfoItem label="Taluk" value={cd.thaluk} />
                    <InfoItem label="District" value={cd.district} />
                    <InfoItem label="State" value={cd.state} />
                    <InfoItem label="PIN Code" value={cd.pincode} />
                    <InfoItem label="Phone" value={cd.phone_no} />
                  </InfoGrid>
                </FieldGroup>

                <FieldGroup title="Permanent Address" icon={MapPin}>
                  <InfoGrid>
                    <InfoItem label="House / Door No." value={cd.permanent_house_no} />
                    <InfoItem label="Street / Area" value={cd.permanent_street} />
                    <InfoItem label="Village" value={cd.permanent_village} />
                    <InfoItem label="Taluk" value={cd.permanent_thaluk} />
                    <InfoItem label="District" value={cd.permanent_district} />
                    <InfoItem label="State" value={cd.permanent_state} />
                    <InfoItem label="PIN Code" value={cd.permanent_pincode} />
                    <InfoItem label="Phone" value={cd.permanent_phone_no} />
                    <InfoItem
                      label="Full Permanent Address"
                      value={joinAddress(
                        [cd.permanent_house_no, cd.permanent_street, cd.permanent_village, cd.permanent_thaluk, cd.permanent_district, cd.permanent_state],
                        cd.permanent_pincode
                      )}
                      className="sm:col-span-2 lg:col-span-4"
                    />
                  </InfoGrid>
                </FieldGroup>
              </TabsContent>

              {/* KYC TAB */}
              <TabsContent value="kyc" className="p-6 mt-0 space-y-8">
                <FieldGroup title="KYC Documents" icon={ShieldCheck}>
                  <FormRow cols={4}>
                    <Field label="Aadhaar Number">
                      <div className="relative">
                        <ShieldCheck className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          className={`pl-8 ${fieldsReadOnly ? "bg-muted" : ""}`}
                          value={newMember.aadhaar_no}
                          onChange={(e) => setNewMember({ ...newMember, id_type: e.target.value })}
                          readOnly={fieldsReadOnly}
                        />
                      </div>
                    </Field>
                    <Field label="PAN Number">
                      <div className="relative">
                        <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          className={`pl-8 ${fieldsReadOnly ? "bg-muted" : ""}`}
                          value={newMember.pan_no}
                          onChange={(e) => setNewMember({ ...newMember, id_number: e.target.value })}
                          readOnly={fieldsReadOnly}
                        />
                      </div>
                    </Field>
                    <Field label="Driving License Number">
                      <div className="relative">
                        <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          className={`pl-8 ${fieldsReadOnly ? "bg-muted" : ""}`}
                          value={newMember.driving_license_no}
                          onChange={(e) => setNewMember({ ...newMember, id_number: e.target.value })}
                          readOnly={fieldsReadOnly}
                        />
                      </div>
                    </Field>
                    <Field label="Ration Card Number">
                      <div className="relative">
                        <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          className={`pl-8 ${fieldsReadOnly ? "bg-muted" : ""}`}
                          value={newMember.ration_no}
                          onChange={(e) => setNewMember({ ...newMember, id_number: e.target.value })}
                          readOnly={fieldsReadOnly}
                        />
                      </div>
                    </Field>
                  </FormRow>
                </FieldGroup>

                <FieldGroup title="Other KYC Documents" icon={ShieldCheck}>
                  <InfoGrid>
                    <InfoItem label="Ration Card Type" value={cd.ration_card_type} />
                    <InfoItem label="Passport Number" value={cd.passport_no} mono />
                    <InfoItem label="EB Bill Number" value={cd.eb_bill_no} />
                    <InfoItem
                      label={cd.other_document_name ? `Others (${cd.other_document_name})` : "Others"}
                      value={cd.other_document_no}
                    />
                  </InfoGrid>
                </FieldGroup>
              </TabsContent>

              {/* NOMINEES TAB */}
              <TabsContent value="nominees" className="p-6 mt-0">
                <FieldGroup title="Nominee Details" icon={Users}>
                  {memberFieldsReadOnly && (
                    <p className="text-sm text-muted-foreground">Search a customer by Aadhaar to add nominees.</p>
                  )}
                  <NomineeProvidedQuestion
                    value={nomineeProvided}
                    onChange={(v) => setNomineeProvided(v)}
                    disabled={memberFieldsReadOnly}
                    error={nomineeErrorsShown && nomineeProvided === "" ? "Select whether a nominee is provided." : ""}
                  />
                  {nomineeProvided === "NO" && (
                    <p className="text-sm text-muted-foreground">The member will be created without nominee details.</p>
                  )}
                  {nomineeProvided === "YES" && (
                    <>
                      <NomineeEditor
                        nominees={nominees}
                        onChange={setNominees}
                        asOfDate={businessDate || undefined}
                        disabled={memberFieldsReadOnly}
                        showMemberSearch
                        enrollRules
                        showErrors={nomineeErrorsShown}
                        onDraftStartedChange={setNomineeDraftStarted}
                      />
                      {nomineeErrorsShown &&
                        (() => {
                          const block = enrollNomineeBlocker(nomineeProvided, nominees, { draftStarted: nomineeDraftStarted })
                          return block?.field === "list" ? (
                            <p className="text-sm text-red-600" role="alert">
                              {block.message}
                            </p>
                          ) : null
                        })()}
                      <p className="text-xs text-muted-foreground">
                        <span className="text-red-600">*</span> required ·{" "}
                        <span className="text-orange-500">*</span> required when it applies (Membership ID for a member nominee, Guardian
                        Name for a nominee under 18)
                      </p>
                    </>
                  )}
                </FieldGroup>
              </TabsContent>
            </Tabs>

            {/* ── Footer actions (same bar as View Member → Edit) ── */}
            <div className="flex flex-col gap-3 rounded-b-xl border-t bg-muted/20 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => setActiveTab(ENROLL_STEPS[Math.max(0, stepIndex - 1)].key)}
                disabled={isSubmitting || stepIndex <= 0}
                className="gap-1 self-start sm:self-auto"
              >
                <ChevronLeft className="h-4 w-4" />
                Previous
              </Button>
              <div className="flex shrink-0 flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActiveTab(ENROLL_STEPS[Math.min(ENROLL_STEPS.length - 1, stepIndex + 1)].key)}
                  disabled={isSubmitting || stepIndex >= ENROLL_STEPS.length - 1}
                  className="gap-1"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button variant="outline" onClick={() => router.push("/members")} disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button
                  onClick={handleEnrollMember}
                  disabled={isSubmitting || memberFieldsReadOnly || !newMember.full_name}
                  className="min-w-[150px] gap-2"
                >
                  {isSubmitting ? (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current/30 border-t-current" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {isSubmitting ? "Creating..." : "Create Member"}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Existing memberships in other branches */}
      <AlertDialog open={isOtherMembershipsOpen} onOpenChange={setIsOtherMembershipsOpen}>
        <AlertDialogContent className="flex max-h-[85vh] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] flex-col sm:max-w-xl">
          <AlertDialogHeader className="shrink-0">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-100">
                <Building2 className="h-6 w-6 text-amber-600" />
              </div>
              <div className="min-w-0 pt-0.5 text-left">
                <AlertDialogTitle className="text-lg">Existing Memberships Found</AlertDialogTitle>
                <AlertDialogDescription className="mt-0.5">
                  {cd.full_name ? <span className="font-medium text-foreground">{cd.full_name}</span> : "This customer"} already
                  holds {otherMemberships.length === 1 ? "a membership" : `${otherMemberships.length} memberships`} in other
                  branches. You can still continue with the registration.
                </AlertDialogDescription>
              </div>
            </div>
          </AlertDialogHeader>

          <div className="min-h-0 overflow-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/60 text-left">
                <tr>
                  <th className="px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Branch Name</th>
                  <th className="px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Membership Type</th>
                  <th className="px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">Join Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {otherMemberships.map((m) => (
                  <tr key={`${m.branch_id}-${m.membership_no}`}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium">{m.branch_name}</p>
                      <p className="font-mono text-xs text-muted-foreground">{m.membership_no}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p>{membershipTypeLabel(m)}</p>
                        {m.status && <p className="text-xs text-muted-foreground">{m.membership_class} Class</p>}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(m.join_date, "---")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <AlertDialogFooter className="mt-2 shrink-0">
            <AlertDialogAction
              onClick={() => setIsOtherMembershipsOpen(false)}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              Continue Registration
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Already Enrolled Dialog */}
      <AlertDialog open={isAlreadyEnrolledOpen} onOpenChange={setIsAlreadyEnrolledOpen}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-100">
                <AlertTriangle className="h-6 w-6 text-amber-600" aria-hidden="true" />
              </div>
              <div className="pt-0.5 text-left">
                <AlertDialogTitle className="text-lg">Member Already Enrolled</AlertDialogTitle>
                <AlertDialogDescription className="mt-0.5">
                  This member is already enrolled in this bank.
                </AlertDialogDescription>
              </div>
            </div>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-2">
            <AlertDialogAction onClick={() => setIsAlreadyEnrolledOpen(false)} className="min-w-24">
              OK
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Customer Not Found Dialog */}
      <AlertDialog open={isCustomerNotFoundOpen} onOpenChange={setIsCustomerNotFoundOpen}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-100">
                <AlertCircle className="h-6 w-6 text-amber-600" />
              </div>
              <div className="pt-0.5">
                <AlertDialogTitle className="text-lg">Customer Not Found</AlertDialogTitle>
                <AlertDialogDescription className="mt-0.5">
                  This member is not a registered customer yet. Please create a customer and try again.
                </AlertDialogDescription>
              </div>
            </div>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-2 gap-2 sm:justify-between">
            <AlertDialogAction
              onClick={() => setIsCustomerNotFoundOpen(false)}
              className="bg-transparent border border-input hover:bg-accent hover:text-accent-foreground text-foreground"
            >
              Close
            </AlertDialogAction>
            <AlertDialogAction
              onClick={() => {
                setIsCustomerNotFoundOpen(false)
                router.push("/customers")
              }}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              Create Customer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Success Dialog */}
      <Dialog open={isSuccessDialogOpen} onOpenChange={setIsSuccessDialogOpen}>
        <DialogContent showCloseButton={false} className="gap-5 rounded-2xl p-6 sm:max-w-[640px]">
          <button
            type="button"
            onClick={() => {
              setIsSuccessDialogOpen(false)
              router.push("/members")
            }}
            className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-lg bg-red-50 text-red-600 transition-colors hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-4 pr-12">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-emerald-50">
              <CheckCircle2 className="h-8 w-8 text-emerald-600" />
            </div>
            <div>
              <DialogTitle className="text-2xl font-bold">Member Created Successfully!</DialogTitle>
              <DialogDescription className="mt-1 text-base">New member has been enrolled in the system.</DialogDescription>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-orange-200 bg-orange-50 px-5 py-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-orange-800">Member No</p>
              <p className="mt-1 break-all font-mono text-2xl font-bold tracking-wide text-foreground sm:text-3xl">
                {createdMember?.membershipNo}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                if (!createdMember?.membershipNo) return
                try {
                  await navigator.clipboard.writeText(createdMember.membershipNo)
                  setMemberNoCopied(true)
                  setTimeout(() => setMemberNoCopied(false), 2000)
                } catch {
                  popup.warning("Could not copy. Please note the member number.")
                }
              }}
              className="shrink-0 gap-1.5 border-orange-300 bg-white font-semibold text-orange-700 hover:bg-orange-100 hover:text-orange-800"
            >
              {memberNoCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {memberNoCopied ? "Copied" : "Copy"}
            </Button>
          </div>

          <div className="overflow-hidden rounded-xl border">
            <div className="border-b bg-muted/40 px-5 py-3">
              <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Membership Information</p>
            </div>
            <div className="divide-y">
              <SuccessField
                label="Member Name"
                value={
                  <span className="flex items-center gap-3">
                    <span className="truncate">{createdMember?.name || "-"}</span>
                    {createdMember?.status && (
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-wide ${
                          createdMember.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {createdMember.status}
                      </span>
                    )}
                  </span>
                }
              />
              <div className="grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0">
                <SuccessField label="Father's / Spouse Name" value={createdMember?.fatherOrSpouse} />
                <SuccessField
                  label="Date of Birth / Age"
                  value={
                    createdMember?.dob
                      ? (() => {
                          // age as on the business date, from the YYYY-MM-DD date (no timezone shift)
                          const age = calculateAge(createdMember.dob, businessDate || new Date())
                          return `${formatDate(createdMember.dob)}${age !== null && age >= 0 ? ` · ${age} yrs` : ""}`
                        })()
                      : "-"
                  }
                />
              </div>
              <div className="grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0">
                <SuccessField label="Mobile" value={formatMobile(createdMember?.mobile)} />
                <SuccessField label="Aadhaar" value={maskAadhaar(createdMember?.aadhaar)} />
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => {
                setIsSuccessDialogOpen(false)
                router.push(`/members/view?membership_no=${encodeURIComponent(createdMember?.membershipNo ?? "")}`)
              }}
              className="gap-2 px-6 text-base"
            >
              <Eye className="h-5 w-5" />
              View Member
            </Button>
            <Button
              type="button"
              size="lg"
              onClick={() => {
                setIsSuccessDialogOpen(false)
                router.push(`/members/share-deposit?memberNo=${encodeURIComponent(createdMember?.membershipNo ?? "")}`)
              }}
              className="gap-2 bg-orange-500 px-6 text-base text-white hover:bg-orange-600"
            >
              <ArrowUpCircle className="h-5 w-5" />
              Share Deposit
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </DashboardWrapper>
  )
}
