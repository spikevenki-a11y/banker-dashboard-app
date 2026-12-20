"use client"

import { popup } from "@/lib/popup"
import { useState, useEffect, useMemo } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Dialog, DialogContent, DialogDescription,
  DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Camera, PenTool, CheckCircle2, UserPlus, ArrowLeft,
  ChevronRight, ChevronLeft, Check, User, MapPin, ShieldCheck,
  Pencil, Phone, Mail, Building2,
} from "lucide-react"
import { DashboardWrapper } from "../_components/dashboard-wrapper"
import { normalizePan, validateAadhaar, validateAdditionalKycDocs, validatePan } from "@/lib/member-profile-validation"
import { CUSTOMER_IMAGE_ACCEPT, checkCustomerImage, uploadCustomerDocument } from "@/components/customer-photo-signature"
import {
  createCustomerStepErrors, createFormToMemberFields, isOtherDocumentNoRequired, isPanRequired,
  isRationCardTypeRequired, isSpouseRequired, type CustomerStep, type FieldErrors,
} from "@/lib/customer-required-fields"
import { usePanIncomeLimit } from "@/hooks/usePanIncomeLimit"
import { useCustomerAgeRules } from "@/hooks/useCustomerAgeRules"
import { customerAge, dobError } from "@/lib/customer-age"

// ─── Types ────────────────────────────────────────────────────────────────────

interface Customer {
  caste: string | number | readonly string[] | undefined
  customer_type: string | number | readonly string[] | undefined
  full_name: string
  father_name: string
  spouse_name: string
  gender: string
  marital_status: string
  // blood_group: string
  dob: string
  age: string
  religion: string
  caste_category: string
  occupation: string
  qualification: string
  qualification_details: string
  anual_income: string
  dccb_account_number: string
  dccb_Branch: string
  board_resolution_number: string
  board_resolution_date: string
  ledger_folio_number: string
  house_no: string
  street: string
  village: string
  taluk: string
  district: string
  state: string
  pin_code: string
  phone: string
  alt_phone: string
  email: string
  permanant_house_no: string
  permanant_street: string
  permanant_village: string
  permanant_taluk: string
  permanant_district: string
  permanant_state: string
  permanant_pin_code: string
  permanant_phone: string
  pan_card_number: string
  aadhar_id: string
  ration_no: string
  ration_card_type: string
  voter_id: string
  driving_license_no: string
  passport_no: string
  eb_bill_no: string
  other_document_name: string
  other_document_no: string
}

const initialCustomer: Customer = {
  full_name: "", father_name: "", spouse_name: "",
  gender: "", marital_status: "", //blood_group: "A+",
  dob: "", age: "", religion: "", caste_category: "",
  occupation: "", qualification: "", qualification_details: "", 
  anual_income: "", dccb_account_number: "", dccb_Branch: "",
  board_resolution_number: "", board_resolution_date: "", ledger_folio_number: "",
  house_no: "", street: "", village: "", taluk: "", district: "", state: "", pin_code: "",
  phone: "", alt_phone: "", email: "",
  permanant_house_no: "", permanant_street: "", permanant_village: "",
  permanant_taluk: "", permanant_district: "", permanant_state: "",
  permanant_pin_code: "", permanant_phone: "",
  pan_card_number: "", aadhar_id: "", ration_no: "", ration_card_type: "", voter_id: "", driving_license_no: "",
  passport_no: "", eb_bill_no: "", other_document_name: "", other_document_no: "",
  caste: undefined, customer_type: undefined,
}

interface CreatedCustomer {
  customer_code: string
  full_name: string
  father_name: string
  phone: string
  aadhar_id: string
  email: string
  /** Photo/signature upload problems (the customer itself was created) */
  upload_warnings?: string[]
}

type TabKey = "personal" | "address" | "kycdetails"

// ─── Sub-components ───────────────────────────────────────────────────────────

function StepIndicator({ current }: { current: number }) {
  const steps = [
    { label: "Personal Details", icon: User },
    { label: "Address",          icon: MapPin },
    { label: "KYC Details",      icon: ShieldCheck },
  ]
  return (
    <div className="flex items-center gap-0">
      {steps.map((step, i) => {
        const done    = i < current
        const active  = i === current
        const Icon    = step.icon
        return (
          <div key={i} className="flex items-center flex-1 last:flex-none">
            <div className="flex items-center gap-2.5">
              <div className={[
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold transition-all",
                done   ? "bg-amber-500 border-amber-500 text-white"
                       : active ? "bg-amber-50 border-amber-500 text-amber-600"
                       : "bg-background border-muted-foreground/30 text-muted-foreground",
              ].join(" ")}>
                {done ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
              </div>
              <span className={[
                "text-sm font-medium hidden sm:block",
                active ? "text-foreground" : done ? "text-amber-600" : "text-muted-foreground",
              ].join(" ")}>
                {step.label}
              </span>
            </div>
            {i < steps.length - 1 && (
              <div className={[
                "mx-3 h-px flex-1 transition-colors",
                done ? "bg-amber-400" : "bg-border",
              ].join(" ")} />
            )}
          </div>
        )
      })}
    </div>
  )
}

function FieldGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/70">
          {title}
        </span>
        <div className="flex-1 h-px bg-border" />
      </div>
      {children}
    </div>
  )
}

function FormRow({ children, cols = 4 }: { children: React.ReactNode; cols?: number }) {
  const colMap: Record<number, string> = {
    2: "grid-cols-1 sm:grid-cols-2",
    3: "grid-cols-1 sm:grid-cols-3",
    4: "grid-cols-2 sm:grid-cols-4",
    5: "grid-cols-2 sm:grid-cols-5",
  }
  return (
    <div className={`grid gap-4 ${colMap[cols] ?? colMap[4]}`}>
      {children}
    </div>
  )
}

// Value of the "Select One" option. Select items can't use "" as a value, so this stands in for
// "nothing selected" inside the dropdown only: the form always stores "" for it, which the
// mandatory-field rules treat as not selected.
const SELECT_ONE = "__select_one__"

/* Dropdown whose first option is "Select One" (the default: no real option is pre-selected) */
function ChoiceSelect({
  id, value, onValueChange, ariaLabel, invalid, triggerClassName, children,
}: {
  id?: string
  value: string | null | undefined
  /** Receives "" when "Select One" is chosen */
  onValueChange: (value: string) => void
  ariaLabel?: string
  invalid?: boolean
  triggerClassName?: string
  children: React.ReactNode
}) {
  const selected = typeof value === "string" && value !== ""
  return (
    <Select value={selected ? value : SELECT_ONE} onValueChange={(v) => onValueChange(v === SELECT_ONE ? "" : v)}>
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid ? true : undefined}
        className={`${triggerClassName ?? ""} ${selected ? "" : "text-muted-foreground"} ${invalid ? "border-destructive" : ""}`}
      >
        <SelectValue placeholder="Select One" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={SELECT_ONE} className="text-muted-foreground">Select One</SelectItem>
        {children}
      </SelectContent>
    </Select>
  )
}

// Red border on the field's input / select trigger when it has an error
const INVALID_CHILD =
  "[&_input]:border-destructive [&_input]:focus-visible:ring-destructive [&_[role=combobox]]:border-destructive"

function Field({
  id, label, required, hint, error, children,
}: {
  id?: string; label: string; required?: boolean; hint?: string; error?: string; children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
        {required && <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>}
      </Label>
      <div className={error ? INVALID_CHILD : undefined} aria-invalid={error ? true : undefined}>
        {children}
      </div>
      {error
        ? <p role="alert" className="text-xs text-destructive">{error}</p>
        : hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function UploadZone({
  preview, icon: Icon, label, sublabel, onChange,
}: {
  preview: string; icon: React.ElementType; label: string; sublabel: string; onChange: (f: File) => void
}) {
  return (
    <label className="group cursor-pointer">
      <input type="file" accept={CUSTOMER_IMAGE_ACCEPT} hidden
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

function AddressSection({
  prefix, title, values, onChange, sideAction, disabled, required, errors = {},
}: {
  prefix: string
  title: string
  values: Record<string, string>
  onChange: (k: string, v: string) => void
  sideAction?: React.ReactNode
  disabled?: boolean
  /** Show the mandatory star on every field */
  required?: boolean
  /** Errors keyed by this section's field keys (house_no, …, pin_code, phone) */
  errors?: Record<string, string | undefined>
}) {
  const fp = (key: string) => ({ required, error: errors[key] })
  const f = (key: string) => ({
    value: values[key] ?? "",
    disabled,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(key, e.target.value),
  })
  return (
    <div className="space-y-5">
      <div className="flex min-h-[1.75rem] items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
            <MapPin className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold text-foreground">{title}</span>
        </div>
        {sideAction}
      </div>
      <FormRow cols={2}>
        <Field id={`${prefix}house_no`} label="House / Door No." {...fp("house_no")}>
          <Input id={`${prefix}house_no`} placeholder="e.g. 12A" {...f("house_no")} />
        </Field>
        <Field id={`${prefix}street`} label="Street / Area" {...fp("street")}>
          <Input id={`${prefix}street`} placeholder="e.g. Gandhi Nagar" {...f("street")} />
        </Field>
        <Field id={`${prefix}village`} label="Revenue Village" {...fp("village")}>
          <Input id={`${prefix}village`} placeholder="e.g. Coimbatore" {...f("village")} />
        </Field>
        <Field id={`${prefix}taluk`} label="Taluk" {...fp("taluk")}>
          <Input id={`${prefix}taluk`} placeholder="e.g. Coimbatore North" {...f("taluk")} />
        </Field>
        <Field id={`${prefix}district`} label="District" {...fp("district")}>
          <Input id={`${prefix}district`} placeholder="e.g. Coimbatore" {...f("district")} />
        </Field>
        <Field id={`${prefix}state`} label="State" {...fp("state")}>
          <Input id={`${prefix}state`} placeholder="e.g. Tamil Nadu" {...f("state")} />
        </Field>
        <Field id={`${prefix}pin_code`} label="PIN Code" {...fp("pin_code")}>
          <Input id={`${prefix}pin_code`} placeholder="6-digit PIN" maxLength={6}
            disabled={disabled}
            value={values["pin_code"] ?? ""}
            onChange={(e) => onChange("pin_code", e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field id={`${prefix}phone`} label="Phone" {...fp("phone")}>
          <Input id={`${prefix}phone`} placeholder="10-digit mobile" maxLength={10}
            disabled={disabled}
            value={values["phone"] ?? ""}
            onChange={(e) => onChange("phone", e.target.value.replace(/\D/g, ""))} />
        </Field>
      </FormRow>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CustomerPage() {
  const router = useRouter()
  const [c, setC] = useState<Customer>(initialCustomer)
  // const [castes, setCastes] = useState<{ serial_no: string; caste_name: string }[]>([])

  useEffect(() => {
    fetch("/api/customers/caste", { credentials: "include" })
      .then((r) => r.json())
      // .then((d) => { if (d.success) setCastes(d.castes) })
      .catch(console.error)
  }, [])

  const [photo, setPhoto] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState("")
  const [signature, setSignature] = useState<File | null>(null)
  const [signaturePreview, setSignaturePreview] = useState("")
  const [sameAsPermanent, setSameAsPermanent] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [activeTab, setActiveTab] = useState<TabKey>("personal")
  const [isSuccessOpen, setIsSuccessOpen] = useState(false)
  const [createdCustomer, setCreatedCustomer] = useState<CreatedCustomer | null>(null)
  // Mandatory-field checks: steps the user tried to leave / submit show their errors
  const panIncomeLimit = usePanIncomeLimit()
  // Date of birth rules: business date and Customer Age Validation limits (Settings → Configurations)
  const { ageLimits, businessDate } = useCustomerAgeRules()
  const [checkedSteps, setCheckedSteps] = useState<CustomerStep[]>([])
  const [serverErrors, setServerErrors] = useState<FieldErrors>({})

  const [isEnrollOpen, setIsEnrollOpen] = useState(false)
  const [enrollForm, setEnrollForm] = useState({
    member_type: "", // "Select One" until the user chooses
    board_resolution_number: "",
    board_resolution_date: "",
    ledger_folio_number: "",
  })
  const [isEnrolling, setIsEnrolling] = useState(false)
  const [enrollError, setEnrollError] = useState<string | null>(null)
  // Enroll was clicked: show "Please select Account Type." if none chosen
  const [enrollTried, setEnrollTried] = useState(false)
  const [enrolledMembership, setEnrolledMembership] = useState<{ membership_no: string } | null>(null)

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

  const up = (patch: Partial<Customer>) => {
    setC((prev) => ({ ...prev, ...patch }))
    setServerErrors((prev) => (Object.keys(prev).length ? {} : prev))
  }

  // Age on the business date; never negative (a future date shows no age)
  const computedAge = customerAge(c.dob, businessDate)
  // Date of birth checked as soon as it is entered (and again on Next / Create and by the server)
  const dobEntryError = c.dob && ageLimits ? dobError(c.dob, { asOf: businessDate, limits: ageLimits }) : null

  const formatAadhar = (v: string) => v.replace(/(\d{4})(?=\d)/g, "$1 ").slice(0, 14)

  const TAB_ORDER: TabKey[] = ["personal", "address", "kycdetails"]
  const STEP_OF: Record<TabKey, CustomerStep> = { personal: "personal", address: "address", kycdetails: "kyc" }
  const TAB_OF: Record<CustomerStep, TabKey> = { personal: "personal", address: "address", kyc: "kycdetails" }
  const tabIndex = TAB_ORDER.indexOf(activeTab)

  // Mandatory fields — same rules as POST /api/customers/create (lib/customer-required-fields)
  const memberFields = useMemo(() => createFormToMemberFields(c as unknown as Record<string, unknown>), [c])
  const stepErrors = (step: CustomerStep) =>
    createCustomerStepErrors(step, memberFields, { sameAsCurrent: sameAsPermanent, panIncomeLimit, ageLimits, asOf: businessDate })
  const errors: FieldErrors = useMemo(() => {
    const e: FieldErrors = { ...serverErrors }
    for (const step of checkedSteps) Object.assign(e, stepErrors(step))
    return e
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverErrors, checkedSteps, memberFields, sameAsPermanent, panIncomeLimit, ageLimits, businessDate])
  const panRequired = isPanRequired(c.anual_income, panIncomeLimit)

  /** Marks the step as checked; true when it has no missing / invalid mandatory field. */
  const checkStep = (step: CustomerStep): boolean => {
    setCheckedSteps((prev) => (prev.includes(step) ? prev : [...prev, step]))
    const first = Object.values(stepErrors(step))[0]
    if (first) popup.warning(first)
    return !first
  }

  // Address errors re-keyed to AddressSection's field keys
  const ADDRESS_KEYS: [string, string][] = [
    ["house_no", "house_no"], ["street", "street"], ["village", "village"], ["taluk", "thaluk"],
    ["district", "district"], ["state", "state"], ["pin_code", "pincode"], ["phone", "phone_no"],
  ]
  const addressErrors = (prefix: "" | "permanent_") =>
    Object.fromEntries(ADDRESS_KEYS.map(([local, key]) => [local, errors[prefix + key]]))

  const goNext = () => {
    if (!checkStep(STEP_OF[activeTab])) return
    setActiveTab(TAB_ORDER[tabIndex + 1])
  }

  // Completion score (informational only)
  const completionPct = useMemo(() => {
    const tracked = [
      c.full_name, c.father_name, c.gender, c.dob,
      c.phone, c.village, c.district, c.state,
      c.aadhar_id,
    ]
    return Math.round((tracked.filter(Boolean).length / tracked.length) * 100)
  }, [c])

  const altPhoneError =
    c.alt_phone.length > 0 && c.alt_phone.length !== 10
      ? "Must be 10 digits"
      : c.alt_phone.length === 10 && c.alt_phone === c.phone
      ? "Must differ from primary number"
      : null

  const canSubmit = !isSubmitting && !altPhoneError && c.full_name.trim().length > 0

  const handleCreateCustomer = async () => {
    // Every step's mandatory fields; open the first step that has a problem
    for (const tab of TAB_ORDER) {
      if (!checkStep(STEP_OF[tab])) {
        setActiveTab(tab)
        return
      }
    }
    const aadhaarError = validateAadhaar(c.aadhar_id)
    if (aadhaarError) {
      setActiveTab("kycdetails")
      popup.warning(aadhaarError)
      return
    }
    const panError = validatePan(c.pan_card_number, c.full_name)
    if (panError) {
      setActiveTab("kycdetails")
      popup.warning(panError)
      return
    }
    const kycError = validateAdditionalKycDocs({
      passport_no: c.passport_no.trim(),
      eb_bill_no: c.eb_bill_no.trim(),
      other_document_name: c.other_document_name.trim(),
      other_document_no: c.other_document_no.trim(),
    })
    if (kycError) {
      setActiveTab("kycdetails")
      popup.warning(kycError)
      return
    }
    setIsSubmitting(true)
    try {
      const res = await fetch("/api/customers/create", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...c, same_as_current: sameAsPermanent }),
      })
      const data = await res.json()
      if (res.status === 400 && data.field_errors) {
        // Server-side mandatory-field check failed: highlight the fields
        setServerErrors(data.field_errors)
        if (data.step && TAB_OF[data.step as CustomerStep]) setActiveTab(TAB_OF[data.step as CustomerStep])
        popup.warning(data.error)
        return
      }
      if (!res.ok) throw new Error(data.error)

      const uploadWarnings: string[] = []
      for (const [type, file] of [["PHOTO", photo], ["SIGNATURE", signature]] as const) {
        if (!file) continue
        const up = await uploadCustomerDocument(data.customer_code, type, file)
        if (!up.ok) uploadWarnings.push(up.error)
      }

      setCreatedCustomer({
        customer_code: data.customer_code,
        full_name: c.full_name,
        father_name: c.father_name,
        phone: c.phone,
        aadhar_id: c.aadhar_id,
        email: c.email,
        upload_warnings: uploadWarnings,
      })
      setIsSuccessOpen(true)
      setSameAsPermanent(false)
      setC(initialCustomer)
      setCheckedSteps([])
      setServerErrors({})
      setActiveTab("personal")
      setPhoto(null)
      setSignature(null)
      setPhotoPreview("")
      setSignaturePreview("")
    } catch (e: any) {
      popup.error("Failed to create customer: " + e.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleOpenEnroll = () => {
    if (!createdCustomer) return
    setEnrollForm({
      member_type: "", // "Select One": the user must choose

      board_resolution_number: "",
      board_resolution_date: "",
      ledger_folio_number: "",
    })
    setEnrolledMembership(null)
    setEnrollError(null)
    setEnrollTried(false)
    setIsSuccessOpen(false)
    setIsEnrollOpen(true)
  }

  const canEnrollSubmit = !isEnrolling
  // Shown once Enroll was clicked without choosing an Account Type
  const memberTypeError = enrollTried && !enrollForm.member_type ? "Please select Account Type." : undefined

  const handleEnrollSubmit = async () => {
    if (!createdCustomer?.customer_code) return
    setEnrollTried(true)
    if (!enrollForm.member_type) return
    setIsEnrolling(true)
    setEnrollError(null)
    try {
      const res = await fetch("/api/memberships/create", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_code: createdCustomer.customer_code,
          member_type: enrollForm.member_type,
          board_resolution_number: enrollForm.board_resolution_number || null,
          board_resolution_date: enrollForm.board_resolution_date || null,
          ledger_folio_number: enrollForm.ledger_folio_number || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to enroll member")
      setEnrolledMembership({ membership_no: data.membership_no })
    } catch (e: any) {
      setEnrollError(e.message)
    } finally {
      setIsEnrolling(false)
    }
  }

  // ─── Permanent address from current ──────────────────────────────────────

  const copyCurrent = () => up({
    permanant_house_no: c.house_no,
    permanant_street:   c.street,
    permanant_village:  c.village,
    permanant_taluk:    c.taluk,
    permanant_district: c.district,
    permanant_state:    c.state,
    permanant_pin_code: c.pin_code,
    permanant_phone:    c.phone,
  })

  // Keep Permanent Address synchronized while the user edits Current Address
  useEffect(() => {
    if (!sameAsPermanent) return
    setC((prev) => ({
      ...prev,
      permanant_house_no: prev.house_no,
      permanant_street:   prev.street,
      permanant_village:  prev.village,
      permanant_taluk:    prev.taluk,
      permanant_district: prev.district,
      permanant_state:    prev.state,
      permanant_pin_code: prev.pin_code,
      permanant_phone:    prev.phone,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sameAsPermanent, c.house_no, c.street, c.village, c.taluk, c.district, c.state, c.pin_code, c.phone])

  return (
    <DashboardWrapper>
      <div className="flex flex-col gap-5 max-w-5xl mx-auto">

        {/* ── Page header ── */}
        <div className="flex items-start gap-3">
          <Button variant="ghost" size="icon" onClick={() => router.back()} className="mt-0.5 shrink-0">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-bold tracking-tight leading-tight">Create Customer</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Register a new customer in the banking system
            </p>
          </div>
          {/* Completion ring */}
          <div className="shrink-0 flex items-center gap-2 rounded-full border bg-muted/40 px-3 py-1.5">
            <div className="relative h-5 w-5">
              <svg className="rotate-[-90deg]" viewBox="0 0 20 20">
                <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-border" />
                <circle
                  cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2.5"
                  strokeDasharray={`${(completionPct / 100) * 50.3} 50.3`}
                  className="text-amber-500 transition-all duration-500"
                />
              </svg>
            </div>
            <span className="text-xs font-semibold text-muted-foreground">{completionPct}% done</span>
          </div>
        </div>

        {/* ── Identity card ── */}
        <Card className="overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600" />
          <CardContent className="p-5">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-6">


              {/* Identity fields */}
              <div className="flex-1 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field id="customer_type" label="Customer Type">
                  <ChoiceSelect
                    id="customer_type"
                    value={c.customer_type as string | undefined}
                    // "Select One" leaves it unset, as before anything was chosen
                    onValueChange={(v) => up({ customer_type: v || undefined })}
                  >
                    <SelectItem value="individual">Individual</SelectItem>
                    <SelectItem value="organization">Organization</SelectItem>
                  </ChoiceSelect>
                </Field>

                <Field id="full_name" label="Full Name" required error={errors.full_name}>
                  <Input
                    id="full_name"
                    placeholder="e.g. Ravi Kumar"
                    value={c.full_name}
                    onChange={(e) => up({ full_name: e.target.value })}
                  />
                </Field>

                <Field id="father_name" label="Father's Name" required>
                  <Input
                    id="father_name"
                    placeholder="e.g. Suresh Kumar"
                    value={c.father_name}
                    onChange={(e) => up({ father_name: e.target.value })}
                  />
                </Field>
              </div>
              
              {/* Upload zones */}
              <div className="flex gap-5 sm:gap-4 shrink-0 space-y-2">
                <UploadZone
                  preview={photoPreview}
                  icon={Camera}
                  label="Photo"
                  sublabel="Upload"
                  onChange={(f) => {
                    const err = checkCustomerImage(f, "Photo")
                    if (err) { popup.warning(err); return }
                    setPhoto(f)
                  }}
                />
                <UploadZone
                  preview={signaturePreview}
                  icon={PenTool}
                  label="Signature"
                  sublabel="Upload"
                  onChange={(f) => {
                    const err = checkCustomerImage(f, "Signature")
                    if (err) { popup.warning(err); return }
                    setSignature(f)
                  }}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── Step indicator ── */}
        <div className="px-1">
          <StepIndicator current={tabIndex} />
        </div>

        {/* ── Main form card ── */}
        <Card>
          <CardContent className="p-0">

            {/* ───────── PERSONAL DETAILS ───────── */}
            {activeTab === "personal" && (
              <div className="p-6 space-y-8">

                <FieldGroup title="Basic Information">
                  <FormRow cols={5}>
                    <Field id="dob" label="Date of Birth" required error={errors.date_of_birth || dobEntryError || undefined}>
                      <Input
                        id="dob" type="date"
                        value={c.dob}
                        max={businessDate || undefined}
                        onChange={(e) => up({ dob: e.target.value })}
                      />
                    </Field>
                    <Field id="age" label="Age">
                      <Input
                        id="age" readOnly
                        value={computedAge !== null ? String(computedAge) : ""}
                        placeholder="—"
                        className="bg-muted/50 cursor-default text-muted-foreground"
                      />
                    </Field>
                    <Field id="gender" label="Gender" required error={errors.gender}>
                      <ChoiceSelect id="gender" value={c.gender} onValueChange={(v) => up({ gender: v })}>
                        <SelectItem value="male">Male</SelectItem>
                        <SelectItem value="female">Female</SelectItem>
                        <SelectItem value="others">Others</SelectItem>
                      </ChoiceSelect>
                    </Field>
                    <Field id="marital_status" label="Marital Status" required error={errors.marital_status}>
                      <ChoiceSelect id="marital_status" value={c.marital_status} onValueChange={(v) => up({ marital_status: v })}>
                        <SelectItem value="single">Single</SelectItem>
                        <SelectItem value="married">Married</SelectItem>
                        <SelectItem value="divorced">Divorced</SelectItem>
                        <SelectItem value="widowed">Widowed</SelectItem>
                      </ChoiceSelect>
                    </Field>
                    {/* <Field id="blood_group" label="Blood Group">
                      <Select value={c.blood_group} onValueChange={(v) => up({ blood_group: v })}>
                        <SelectTrigger id="blood_group"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {["A+","A−","B+","B−","AB+","AB−","O+","O−"].map((g) => (
                            <SelectItem key={g} value={g}>{g}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field> */}
                  </FormRow>
                </FieldGroup>

                <FieldGroup title="Socio-Economic Details">
                  <FormRow cols={5}>
                    <Field id="spouse_name" label="Spouse Name" required={isSpouseRequired(c.marital_status)} error={errors.spouse_name}>
                      <Input
                        id="spouse_name" placeholder="If applicable"
                        value={c.spouse_name}
                        onChange={(e) => up({ spouse_name: e.target.value })}
                      />
                    </Field>
                    <Field id="religion" label="Religion">
                      <ChoiceSelect id="religion" value={c.religion} onValueChange={(v) => up({ religion: v })}>
                        <SelectItem value="Hinduism">Hinduism</SelectItem>
                        <SelectItem value="Christianity">Christianity</SelectItem>
                        <SelectItem value="Islam">Islam</SelectItem>
                        <SelectItem value="Buddhism">Buddhism</SelectItem>
                        <SelectItem value="Sikhism">Sikhism</SelectItem>
                      </ChoiceSelect>
                    </Field>
                    <Field id="caste_category" label="Caste Category">
                      <ChoiceSelect id="caste_category" value={c.caste_category} onValueChange={(v) => up({ caste_category: v })}>
                        <SelectItem value="General">General</SelectItem>
                        <SelectItem value="BC">BC</SelectItem>
                        <SelectItem value="DNC">DNC</SelectItem>
                        <SelectItem value="MBC">MBC</SelectItem>
                        <SelectItem value="OC">OC</SelectItem>
                        <SelectItem value="SC">SC</SelectItem>
                        <SelectItem value="ST">ST</SelectItem>
                        <SelectItem value="N/A">N/A</SelectItem>
                      </ChoiceSelect>
                    </Field>
                    {/* <Field id="caste" label="Caste">
                      <Select value={c.caste as string} onValueChange={(v) => up({ caste: v })}>
                        <SelectTrigger id="caste"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">None</SelectItem>
                          {castes.map((ct) => (
                            <SelectItem key={ct.serial_no} value={ct.caste_name}>{ct.caste_name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field> */}
                    <Field id="occupation" label="Occupation" required error={errors.occupation}>
                      {/* <Input
                        id="occupation" placeholder="e.g. Farmer"
                        value={c.occupation}
                        onChange={(e) => up({ occupation: e.target.value })}
                      /> */}
                      <ChoiceSelect id="occupation" value={c.occupation} onValueChange={(v) => up({ occupation: v })}>
                        <SelectItem value="Farmer">Farmer</SelectItem>
                        <SelectItem value="Cooperative">Cooperative</SelectItem>
                        <SelectItem value="Goverment/Public Sector">Goverment/Public Sector</SelectItem>
                        <SelectItem value="Salaried">Salaried</SelectItem>
                        <SelectItem value="Professional">Professional</SelectItem>
                        <SelectItem value="Self Employed / Business">Self Employed / Business</SelectItem>
                        <SelectItem value="Student">Student</SelectItem>
                        <SelectItem value="Retired">Retired</SelectItem>
                        <SelectItem value="Others">Others</SelectItem>
                        <SelectItem value="N/A">N/A</SelectItem>
                      </ChoiceSelect>
                    </Field>
                  </FormRow>
                </FieldGroup>

                <FieldGroup title="Education & Income">
                  <FormRow cols={3}>
                    <Field id="qualification" label="Qualification">
                      <ChoiceSelect id="qualification" value={c.qualification} onValueChange={(v) => up({ qualification: v })}>
                        <SelectItem value="No Formal Education">No Formal Education</SelectItem>
                        <SelectItem value="Higher Secondery">Higher Secondery</SelectItem>
                        <SelectItem value="SSLC">SSLC</SelectItem>
                        <SelectItem value="Diploma /ITI">Diploma /ITI</SelectItem>
                        <SelectItem value="Graduate">Graduate</SelectItem>
                        <SelectItem value="Post graduate">Post graduate</SelectItem>
                        <SelectItem value="Professional / Doctoral">Professional / Doctoral</SelectItem>
                        <SelectItem value="Others">Others</SelectItem>
                      </ChoiceSelect>
                    </Field>
                    <Field id="qualification_details" label="Qualification Details">
                      <Input
                        id="qualification_details" placeholder="e.g. Computer Science"
                        value={c.qualification_details}
                        onChange={(e) => up({ qualification_details: e.target.value })}
                      />
                    </Field>
                    <Field id="anual_income" label="Annual Income (₹)"
                      hint={panIncomeLimit !== null ? `PAN Card is mandatory from ₹${panIncomeLimit.toLocaleString("en-IN")}` : undefined}>
                      <Input
                        id="anual_income" type="amount" min="0" placeholder="e.g. 120000"
                        value={c.anual_income}
                        onChange={(e) => up({ anual_income: e.target.value })}
                      />
                    </Field>
                  </FormRow>
                </FieldGroup>

                <FieldGroup title="Bank Account Details">
                  <FormRow cols={3}>
                    <Field id="dccb_account_number" label="DCCB Account Number">
                      <Input
                        id="dccb_account_number" placeholder="Enter DCCB Account Number"
                        value={c.dccb_account_number}
                        maxLength={9}
                        onChange={(e) => up({ dccb_account_number: e.target.value })}
                      />
                    </Field>
                    
                    <Field id="dccb_Branch" label="DCCB Branch">
                      <Input
                        id="dccb_Branch" placeholder="Enter DCCB Branch"
                        value={c.dccb_Branch}
                        onChange={(e) => up({ dccb_Branch: e.target.value })}
                      />
                    </Field>
                  </FormRow>
                </FieldGroup>

              </div>
            )}

            {/* ───────── ADDRESS ───────── */}
            {activeTab === "address" && (
              <div className="p-6">
                <div className="grid grid-cols-1 min-[1200px]:grid-cols-2 gap-5 min-[1200px]:gap-6 items-start">

                  {/* Current address card */}
                  <Card className="border shadow-sm">
                    <CardContent className="p-4 sm:p-5 lg:p-6 space-y-6">
                      <AddressSection
                        prefix="cur_"
                        title="Current Address"
                        values={{
                          house_no: c.house_no, street: c.street, village: c.village,
                          taluk: c.taluk, district: c.district, state: c.state,
                          pin_code: c.pin_code, phone: c.phone,
                        }}
                        onChange={(k, v) => up({ [k]: v } as any)}
                        required
                        errors={addressErrors("")}
                      />

                      <div className="h-px bg-border" />

                      {/* Contact details */}
                      <FormRow cols={2}>
                        {/* <Field id="phone" label="Mobile Number" required>
                          <div className="relative">
                            <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                            <Input
                              id="phone" className="pl-8" placeholder="10-digit mobile"
                              maxLength={10} value={c.phone}
                              onChange={(e) => up({ phone: e.target.value.replace(/\D/g, "") })}
                            />
                          </div>
                        </Field> */}
                        <Field id="alt_phone" label="Alternate Mobile" hint={altPhoneError ?? undefined} error={errors.alt_mobile_no}>
                          <div className="relative">
                            <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                            <Input
                              id="alt_phone"
                              className={["pl-8", altPhoneError ? "border-destructive focus-visible:ring-destructive" : ""].join(" ")}
                              placeholder="Optional"
                              maxLength={10} value={c.alt_phone}
                              onChange={(e) => up({ alt_phone: e.target.value.replace(/\D/g, "") })}
                            />
                          </div>
                        </Field>
                        <Field id="email" label="Email Address" error={errors.email}>
                          <div className="relative">
                            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                            <Input
                              id="nc_email" type="email" className="pl-8"
                              placeholder="john.doe@email.com"
                              value={c.email}
                              onChange={(e) => up({ email: e.target.value })}
                            />
                          </div>
                        </Field>
                      </FormRow>
                    </CardContent>
                  </Card>

                  {/* Permanent address card */}
                  <Card className="border shadow-sm">
                    <CardContent className="p-4 sm:p-5 lg:p-6 space-y-6">
                      <AddressSection
                        prefix="perm_"
                        title="Permanent Address"
                        disabled={sameAsPermanent}
                        values={{
                          house_no: c.permanant_house_no, street: c.permanant_street,
                          village: c.permanant_village, taluk: c.permanant_taluk,
                          district: c.permanant_district, state: c.permanant_state,
                          pin_code: c.permanant_pin_code, phone: c.permanant_phone,
                        }}
                        onChange={(k, v) => up({ [`permanant_${k}`]: v } as any)}
                        required={!sameAsPermanent}
                        errors={sameAsPermanent ? {} : addressErrors("permanent_")}
                        sideAction={
                          <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-1.5">
                            <Checkbox
                              id="same_as_permanent"
                              checked={sameAsPermanent}
                              onCheckedChange={(checked: boolean) => {
                                setSameAsPermanent(checked)
                                setServerErrors({})
                              }}
                            />
                            <Label htmlFor="same_as_permanent" className="cursor-pointer text-xs font-medium text-amber-800">
                              Same as Current Address
                            </Label>
                          </div>
                        }
                      />
                    </CardContent>
                  </Card>

                </div>
              </div>
            )}

            {/* ───────── KYC DETAILS ───────── */}
            {activeTab === "kycdetails" && (
              <div className="p-6">
                <div className="rounded-xl border overflow-hidden">
                  {/* Header */}
                  <div className="grid grid-cols-[1fr_2fr_90px] gap-4 bg-muted/60 px-5 py-3 border-b">
                    <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Document</span>
                    <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Number</span>
                    <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground text-center">Status</span>
                  </div>

                  {[
                    {
                      label: "Aadhaar",
                      icon: ShieldCheck,
                      value: c.aadhar_id,
                      placeholder: "1234 5678 9123",
                      display: formatAadhar(c.aadhar_id),
                      onChange: (v: string) => up({ aadhar_id: v.replace(/\D/g, "").slice(0, 12) }),
                      maxLength: 14,
                      required: true,
                      error: errors.aadhaar_no ?? validateAadhaar(c.aadhar_id),
                    },
                    {
                      label: "PAN Card",
                      icon: Building2,
                      value: c.pan_card_number,
                      placeholder: "ABCDE1234F",
                      onChange: (v: string) => up({ pan_card_number: normalizePan(v) }),
                      maxLength: 10,
                      required: panRequired,
                      error: errors.pan_no ?? validatePan(c.pan_card_number, c.full_name),
                    },
                    {
                      label: "Ration Card",
                      icon: Building2,
                      value: c.ration_no,
                      placeholder: "Enter ration number",
                      onChange: (v: string) => up({ ration_no: v }),
                      required: false,
                    },
                    {
                      label: "Ration Card Type",
                      icon: Building2,
                      type: "select" as const,
                      value: c.ration_card_type,
                      placeholder: "Select One",
                      options: ["PHH", "NPHH", "NPHH-S", "NPHH-NC", "PHH AAY", "Others"],
                      onChange: (v: string) => up({ ration_card_type: v }),
                      required: isRationCardTypeRequired(c.ration_no),
                      error: errors.ration_card_type,
                    },
                    {
                      label: "Voter ID",
                      icon: Building2,
                      value: c.voter_id,
                      placeholder: "e.g. ABC1234567",
                      onChange: (v: string) => up({ voter_id: v.toUpperCase() }),
                      required: false,
                    },
                    {
                      label: "Driving License",
                      icon: Building2,
                      value: c.driving_license_no,
                      placeholder: "e.g. TN0120230012345",
                      onChange: (v: string) => up({ driving_license_no: v.toUpperCase() }),
                      required: false,
                    },
                    {
                      label: "Passport",
                      icon: Building2,
                      value: c.passport_no,
                      placeholder: "e.g. A1234567",
                      onChange: (v: string) => up({ passport_no: v.toUpperCase().slice(0, 8) }),
                      maxLength: 8,
                      required: false,
                    },
                    {
                      label: "EB Bill",
                      icon: Building2,
                      value: c.eb_bill_no,
                      placeholder: "EB service / consumer number",
                      onChange: (v: string) => up({ eb_bill_no: v }),
                      maxLength: 30,
                      required: false,
                    },
                    {
                      label: "Others",
                      icon: Building2,
                      type: "other" as const,
                      value: c.other_document_no,
                      placeholder: "Document number",
                      onChange: (v: string) => up({ other_document_no: v }),
                      maxLength: 50,
                      required: isOtherDocumentNoRequired(c.other_document_name),
                      error: errors.other_document_no,
                    },
                  ].map(({ label, value, placeholder, display, onChange, maxLength, required, type, options, error }: any, i: number, arr: any[]) => {
                    const entered = (value ?? "").trim().length > 0
                    return (
                      <div
                        key={label}
                        className={[
                          "grid grid-cols-[1fr_2fr_90px] gap-4 items-center px-5 py-3.5 transition-colors",
                          "hover:bg-muted/20",
                          i < arr.length - 1 ? "border-b" : "",
                        ].join(" ")}
                      >
                        <span className="text-sm font-medium">
                          {label}
                          {required && <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>}
                        </span>
                        {type === "other" ? (
                          <div className="max-w-xs space-y-1">
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <Input
                              placeholder="Document name"
                              aria-label="Other document name"
                              value={c.other_document_name}
                              maxLength={100}
                              onChange={(e) => up({ other_document_name: e.target.value })}
                              className="h-8 text-sm"
                            />
                            <Input
                              placeholder={placeholder}
                              aria-label="Other document number"
                              value={value ?? ""}
                              maxLength={maxLength}
                              aria-invalid={error ? true : undefined}
                              onChange={(e) => onChange(e.target.value.replace(/\s/g, ""))}
                              className={`h-8 text-sm ${error ? "border-destructive focus-visible:ring-destructive" : ""}`}
                            />
                          </div>
                          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                          </div>
                        ) : type === "select" ? (
                          <div className="max-w-xs space-y-1">
                          <ChoiceSelect
                            value={value}
                            onValueChange={(v) => onChange(v)}
                            ariaLabel={label}
                            invalid={!!error}
                            triggerClassName="h-8 text-sm"
                          >
                            {options?.map((opt: string) => (
                              <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                            ))}
                          </ChoiceSelect>
                          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                          </div>
                        ) : (
                          <div className="max-w-xs space-y-1">
                            <Input
                              placeholder={placeholder}
                              value={display ?? value ?? ""}
                              maxLength={maxLength}
                              aria-invalid={error ? true : undefined}
                              onChange={(e) => onChange(e.target.value.replace(/\s/g, ""))}
                              className={`h-8 text-sm ${error ? "border-destructive focus-visible:ring-destructive" : ""}`}
                            />
                            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                          </div>
                        )}
                        <div className="flex justify-center">
                          {entered && error ? (
                            <Badge variant="outline" className="border-destructive/40 text-[10px] font-semibold text-destructive">
                              Invalid
                            </Badge>
                          ) : entered ? (
                            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-50 text-[10px] font-semibold">
                              <Check className="h-2.5 w-2.5 mr-1" /> Entered
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] font-medium text-muted-foreground">
                              {required ? "Required" : "Optional"}
                            </Badge>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* ── Footer nav ── */}
            <div className="flex items-center justify-between border-t bg-muted/20 px-6 py-4">
              <div>
                {tabIndex > 0 && (
                  <Button variant="ghost" className="gap-1.5 text-muted-foreground hover:text-foreground"
                    onClick={() => setActiveTab(TAB_ORDER[tabIndex - 1])}>
                    <ChevronLeft className="h-4 w-4" /> Previous
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground">
                  Step {tabIndex + 1} of {TAB_ORDER.length}
                </span>
                <Button variant="outline" onClick={() => router.back()}>
                  Cancel
                </Button>
                {tabIndex < TAB_ORDER.length - 1 ? (
                  <Button
                    className="gap-1.5 bg-amber-600 hover:bg-amber-700 text-white"
                    onClick={goNext}
                  >
                    Next <ChevronRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    onClick={handleCreateCustomer}
                    disabled={!canSubmit}
                    className="gap-2 bg-amber-600 hover:bg-amber-700 text-white min-w-[150px]"
                  >
                    {isSubmitting
                      ? <><span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" /> Creating…</>
                      : <><Check className="h-3.5 w-3.5" /> Create Customer</>
                    }
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ── Success dialog ── */}
      <Dialog open={isSuccessOpen} onOpenChange={setIsSuccessOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-100">
                <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              </div>
              <div className="pt-0.5">
                <DialogTitle className="text-lg">Customer Created!</DialogTitle>
                <DialogDescription className="mt-0.5">
                  The customer has been registered in the system.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {createdCustomer && (
            <div className="mt-1 rounded-xl border overflow-hidden">
              <div className="bg-muted/40 px-4 py-2.5 border-b">
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Customer Information
                </p>
              </div>
              <div className="divide-y text-sm">
                {[
                  ["Customer Code", createdCustomer.customer_code],
                  ["Full Name",     createdCustomer.full_name],
                  ["Father's Name", createdCustomer.father_name],
                  ...(createdCustomer.phone     ? [["Mobile",  createdCustomer.phone]]    : []),
                  ...(createdCustomer.aadhar_id ? [["Aadhaar", formatAadhar(createdCustomer.aadhar_id)]] : []),
                  ...(createdCustomer.email     ? [["Email",   createdCustomer.email]]    : []),
                ].map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="font-medium text-right">{value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {createdCustomer?.upload_warnings && createdCustomer.upload_warnings.length > 0 && (
            <div role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <p className="font-semibold">Customer created, but some images were not saved:</p>
              <ul className="mt-1 list-disc pl-4">
                {createdCustomer.upload_warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
              <p className="mt-1">After enrolling the member, you can upload them from Member Management → View Member → Edit.</p>
            </div>
          )}

          <DialogFooter className="mt-4 gap-2 sm:justify-between">
            <Button variant="outline"
              onClick={() => { setIsSuccessOpen(false); setCreatedCustomer(null) }}>
              Close
            </Button>
            <Button
              onClick={handleOpenEnroll}
              disabled={!createdCustomer?.customer_code}
              className="gap-2 bg-amber-600 hover:bg-amber-700 text-white"
            >
              <UserPlus className="h-4 w-4" />
              Enroll as Member
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Enroll as Member dialog ── */}
      <Dialog
        open={isEnrollOpen}
        onOpenChange={(open) => {
          setIsEnrollOpen(open)
          if (!open) {
            setEnrolledMembership(null)
            setEnrollError(null)
            setCreatedCustomer(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          {!enrolledMembership ? (
            <>
              <DialogHeader>
                <DialogTitle>Enroll as Member</DialogTitle>
                <DialogDescription>
                  Create a membership for {createdCustomer?.full_name} using the customer just registered.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-1">
                <Field id="enroll_member_type" label="Account Type" required error={memberTypeError}>
                  <ChoiceSelect
                    id="enroll_member_type"
                    value={enrollForm.member_type}
                    onValueChange={(v) => setEnrollForm((p) => ({ ...p, member_type: v }))}
                  >
                    <SelectItem value="member">Member</SelectItem>
                    <SelectItem value="associate">Nominal Member</SelectItem>
                  </ChoiceSelect>
                </Field>

                <FormRow cols={2}>
                  <Field id="enroll_board_resolution_number" label="Board Resolution Number">
                    <Input
                      id="enroll_board_resolution_number"
                      placeholder="e.g. BR/2026/014"
                      value={enrollForm.board_resolution_number}
                      onChange={(e) => setEnrollForm((p) => ({ ...p, board_resolution_number: e.target.value }))}
                    />
                  </Field>
                  <Field id="enroll_board_resolution_date" label="Board Resolution Date">
                    <Input
                      id="enroll_board_resolution_date"
                      type="date"
                      value={enrollForm.board_resolution_date}
                      onChange={(e) => setEnrollForm((p) => ({ ...p, board_resolution_date: e.target.value }))}
                    />
                  </Field>
                </FormRow>

                <Field id="enroll_ledger_folio_number" label="Ledger Folio Number">
                  <Input
                    id="enroll_ledger_folio_number"
                    placeholder="e.g. LF-1029"
                    value={enrollForm.ledger_folio_number}
                    onChange={(e) => setEnrollForm((p) => ({ ...p, ledger_folio_number: e.target.value }))}
                  />
                </Field>

                {enrollError && (
                  <p className="text-sm text-destructive">{enrollError}</p>
                )}
              </div>

              <DialogFooter className="mt-2 gap-2 sm:justify-between">
                <Button variant="outline" onClick={() => setIsEnrollOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={handleEnrollSubmit}
                  disabled={!canEnrollSubmit}
                  className="gap-2 bg-amber-600 hover:bg-amber-700 text-white min-w-[150px]"
                >
                  {isEnrolling
                    ? <><span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" /> Enrolling…</>
                    : <><Check className="h-3.5 w-3.5" /> Create Member</>
                  }
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-100">
                    <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                  </div>
                  <div className="pt-0.5">
                    <DialogTitle className="text-lg">Member Enrolled!</DialogTitle>
                    <DialogDescription className="mt-0.5">
                      Membership number{" "}
                      <span className="font-semibold text-foreground">{enrolledMembership.membership_no}</span>{" "}
                      has been created.
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <DialogFooter className="mt-4 gap-2 sm:justify-between">
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsEnrollOpen(false)
                    setEnrolledMembership(null)
                    setCreatedCustomer(null)
                    router.push("/members")
                  }}
                >
                  Close
                </Button>
                <Button
                  onClick={() => router.push(`/members/share-deposit?memberNo=${enrolledMembership.membership_no}`)}
                  className="gap-2 bg-amber-600 hover:bg-amber-700 text-white"
                >
                  Share Deposit
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </DashboardWrapper>
  )
}
