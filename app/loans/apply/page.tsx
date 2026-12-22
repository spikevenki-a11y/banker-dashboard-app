"use client"

import { popup } from "@/lib/popup"
import { formatDate } from "@/lib/date-format"
import { useState, useEffect, useRef, useCallback } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  ArrowLeft, Search, Loader2, CheckCircle2, Calculator,
  FileText, Users, IndianRupee, Clock, ChevronRight, AlertCircle,
  Upload, ImageIcon, X, Camera, RefreshCw, Printer,
} from "lucide-react"
import { useAuth } from "@/lib/auth-context"
import { printLtLoanApplication } from "@/lib/print/print-lt-loan-application"
import { printLoanApplication } from "@/lib/print/print-loan-application"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { MemberSummaryCard } from "@/components/member-summary-card"
import { MemberSearchDialog } from "@/components/member-search-dialog"
import { LoanSchemeDetailsCard, type LoanSchemeDetails } from "@/components/loan-scheme-details-card"
import {
  getEcDateError, getEcYearsError, calculateEcYears, calculatePropertyMaxSanctionAmount, PATTA_NO_MAX_LENGTH,
} from "@/lib/land-security"
import { calculateAge, getSchemeAgeError } from "@/lib/member-age"
import { calculateMaxSanctionAmount } from "@/lib/gold-guideline"
import { formatCurrency } from "@/lib/number-format"
import { getLoanSecurityError, getSecurityValue } from "@/lib/loan-security-value"

// ── Types ────────────────────────────────────────────────────────────────────

type MemberInfo = {
  membership_no: string
  member_type: string
  membership_class: string
  status: string
  full_name: string
  father_name: string
  mobile_no: string
  date_of_birth: string
  aadhaar_no: string
  customer_code: string
  gender: string
  ledger_folio_number: string
}

type LoanScheme = {
  scheme_id: number
  scheme_name: string
  scheme_description: string
  loan_type: string
  interest_rate: number
  min_loan_amount: number
  max_loan_amount: number
  min_tenure_months: number
  max_tenure_months: number
  processing_fee_percent: number
  collateral_required: boolean
  scheme_status: string
  minimum_age?: number | string | null
  maximum_age?: number | string | null
}

type EMISchedule = {
  installment_no: number
  due_date: string
  emi_amount: number
  principal: number
  interest: number
  balance: number
}

type MemberDepositAccount = {
  accountNumber: string
  depositType: string        // T | R | P
  depositTypeLabel: string   // FD | RD | Pigmy
  depositTypeCode: string    // FD | RD | OTHER
  schemeName: string
  balance: number
  depositAmount: number
  openDate: string
  maturityDate: string | null
  maturityAmount: number | null
  interestRate: number
  periodMonths: number | null
}

type Appraiser = {
  appraiser_id: number
  appraiser_code: string
  appraiser_name: string
  license_no: string | null
  license_valid_till: string | null
}

type GoldItem = {
  ornament_name: string
  gold_form: string
  purity_karat: string
  number_of_pieces: string
  gross_weight_grams: string
  stone_weight_grams: string
  net_weight_grams: string
}

const emptyGoldItem: GoldItem = {
  ornament_name: "",
  gold_form: "ORNAMENTS",
  purity_karat: "22",
  number_of_pieces: "1",
  gross_weight_grams: "",
  stone_weight_grams: "0",
  net_weight_grams: "",
}

type SecurityForm = {
  // Common
  description: string
  assessed_value: string
  valuation_date: string
  is_primary_security: boolean
  // Gold
  gold_form: string
  purity_karat: string
  number_of_items: string
  gross_weight_grams: string
  stone_weight_grams: string
  net_weight_grams: string
  packet_no: string
  appraiser_name: string
  appraiser_license_no: string
  appraisal_date: string
  gold_rate_per_gram: string
  gold_rate_date: string
  market_value: string
  storage_location: string
  // Property (Land / Building)
  property_type: string
  ownership_type: string
  survey_no: string
  patta_no: string
  owner_name: string
  address_line1: string
  city: string
  district: string
  state_name: string
  pincode: string
  land_area_sqft: string
  land_area_acres: string
  built_up_area_sqft: string
  registration_no: string
  registration_date: string
  document_type: string
  guideline_value: string
  encumbrance_cert_date: string
  title_clear: boolean
  legal_opinion_by: string
  legal_opinion_date: string
  // Land only
  ec_date_from: string
  ec_date_to: string
  vao_details: string
  revenue_village: string
  ec_years_obtained: string
  // Vehicle
  vehicle_type: string
  vehicle_registration_no: string
  chassis_no: string
  engine_no: string
  manufacturer: string
  model: string
  year_of_manufacture: string
  vehicle_registration_date: string
  rc_book_held: boolean
  insurance_policy_no: string
  insurance_expiry: string
  purchase_price: string
  current_market_value: string
  // Deposit (FD / RD / NSC / KVP)
  deposit_type: string
  deposit_account_no: string
  certificate_no: string
  institution_name: string
  deposit_amount: string
  deposit_date: string
  maturity_date: string
  maturity_amount: string
  deposit_interest_rate: string
  lien_amount: string
  // Insurance
  policy_no: string
  policy_type: string
  insurer_name: string
  insured_name: string
  sum_assured: string
  surrender_value: string
  surrender_value_date: string
  premium_amount: string
  premium_frequency: string
  policy_start_date: string
  policy_maturity_date: string
  assignment_done: boolean
  assignee_name: string
  // Personal Surety
  surety_membership_no: string
  surety_customer_code: string
  surety_name: string
  surety_mobile_no: string
  surety_annual_income: string
  surety_eligible_security_amount: string
}

const emptySecurityForm: SecurityForm = {
  description: "", assessed_value: "", valuation_date: "", is_primary_security: true,
  gold_form: "ORNAMENTS", purity_karat: "22", number_of_items: "", gross_weight_grams: "",
  stone_weight_grams: "0", net_weight_grams: "", packet_no: "", appraiser_name: "",
  appraiser_license_no: "", appraisal_date: "", gold_rate_per_gram: "", gold_rate_date: "",
  market_value: "", storage_location: "",
  property_type: "", ownership_type: "OWNED", survey_no: "", patta_no: "", owner_name: "", address_line1: "",
  city: "", district: "", state_name: "", pincode: "", land_area_sqft: "", land_area_acres: "",
  built_up_area_sqft: "", registration_no: "", registration_date: "", document_type: "",
  guideline_value: "", encumbrance_cert_date: "", title_clear: false,
  legal_opinion_by: "", legal_opinion_date: "",
  ec_date_from: "", ec_date_to: "", vao_details: "", revenue_village: "", ec_years_obtained: "",
  vehicle_type: "FOUR_WHEELER", vehicle_registration_no: "", chassis_no: "", engine_no: "",
  manufacturer: "", model: "", year_of_manufacture: "", vehicle_registration_date: "",
  rc_book_held: false, insurance_policy_no: "", insurance_expiry: "", purchase_price: "",
  current_market_value: "",
  deposit_type: "FD", deposit_account_no: "", certificate_no: "", institution_name: "",
  deposit_amount: "", deposit_date: "", maturity_date: "", maturity_amount: "",
  deposit_interest_rate: "", lien_amount: "",
  policy_no: "", policy_type: "LIFE", insurer_name: "", insured_name: "", sum_assured: "",
  surrender_value: "", surrender_value_date: "", premium_amount: "", premium_frequency: "ANNUAL",
  policy_start_date: "", policy_maturity_date: "", assignment_done: false, assignee_name: "",
  surety_membership_no: "", surety_customer_code: "", surety_name: "", surety_mobile_no: "",
  surety_annual_income: "", surety_eligible_security_amount: "",
}

// ── Component ────────────────────────────────────────────────────────────────

export default function LoanApplicationPage() {
  const router = useRouter()
  const { user } = useAuth()

  // Member lookup
  const [membershipNo, setMembershipNo] = useState("")
  const [isSearching, setIsSearching] = useState(false)
  const [memberInfo, setMemberInfo] = useState<MemberInfo | null>(null)
  const [memberError, setMemberError] = useState("")

  // Member search popup (shared with Savings → Open Account)
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)

  // Schemes
  const [schemes, setSchemes] = useState<LoanScheme[]>([])
  const [selectedLoanType, setSelectedLoanType] = useState("")
  const [selectedSchemeId, setSelectedSchemeId] = useState("")
  const [loadingSchemes, setLoadingSchemes] = useState(true)

  // Appraisers (Settings → Management → Manage Appraiser Details)
  const [appraisers, setAppraisers] = useState<Appraiser[]>([])
  const [loadingAppraisers, setLoadingAppraisers] = useState(true)
  // "select" = gold security submitted without an appraiser, "create" = no usable appraiser exists
  const [appraiserPopup, setAppraiserPopup] = useState<"select" | "create" | null>(null)

  // Form fields
  const [applicationDate, setApplicationDate] = useState("")
  const [loanAmount, setLoanAmount] = useState("")
  const [interestRate, setInterestRate] = useState("")
  const [remarks, setRemarks] = useState("")


  // EMI calculation

  // Submit
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successOpen, setSuccessOpen] = useState(false)
  const [createdApplicationNo, setCreatedApplicationNo] = useState("")
  // Snapshot of the submitted application for "Print Application Form" in the success popup
  const [printOpts, setPrintOpts] = useState<Parameters<typeof printLtLoanApplication>[0] | null>(null)
  // Land security prints the LT/MT form from printOpts (unchanged); every other security
  // type prints its own form, loaded from the saved application
  const [printIsLand, setPrintIsLand] = useState(false)
  const [printApplicationId, setPrintApplicationId] = useState<number | string | null>(null)
  const [isPrinting, setIsPrinting] = useState(false)

  const userFullName = ((user as any)?.fullName as string | undefined) ?? ""

  const handlePrintApplicationForm = async () => {
    if (!printOpts) return
    setIsPrinting(true)
    try {
      if (printIsLand) {
        await printLtLoanApplication({ ...printOpts, generatedBy: userFullName })
      } else if (printApplicationId == null) {
        popup.error("The application number is not available for printing.")
      } else {
        await printLoanApplication({
          loanApplicationId: printApplicationId,
          branchName: printOpts.branchName,
          generatedBy: userFullName,
        })
      }
    } catch (e: any) {
      popup.error(e?.message || "Failed to print the application form")
    } finally {
      setIsPrinting(false)
    }
  }

  // Loan purposes
  const [purposes, setPurposes] = useState<any[]>([])
  const [selectedPurposeId, setSelectedPurposeId] = useState("")

  // Loan securities
  const [securities, setSecurities] = useState<any[]>([])
  const [selectedSecurityId, setSelectedSecurityId] = useState("")
  const [securityTypeError, setSecurityTypeError] = useState("")
  const [securityForm, setSecurityForm] = useState<SecurityForm>(emptySecurityForm)
  const [memberDepositAccounts, setMemberDepositAccounts] = useState<MemberDepositAccount[]>([])
  const [loadingDepositAccounts, setLoadingDepositAccounts] = useState(false)

  // Personal Surety (13) — surety member lookup
  const [isSuretySearching, setIsSuretySearching] = useState(false)
  const [suretyError, setSuretyError] = useState("")
  // Show Land EC errors once the user has tried to submit
  const [showLandErrors, setShowLandErrors] = useState(false)
  const [suretySearchOpen, setSuretySearchOpen] = useState(false)

  // Gold item-by-item tracking
  const [goldItems, setGoldItems] = useState<GoldItem[]>([])
  const [goldItemDraft, setGoldItemDraft] = useState<GoldItem>(emptyGoldItem)

  // Gold document uploads (staged before submission)
  const [goldFiles, setGoldFiles] = useState<File[]>([])
  const [goldFileCategories, setGoldFileCategories] = useState<Record<number, string>>({})
  const [goldFileError, setGoldFileError] = useState<string | null>(null)
  const [goldFilePreviews, setGoldFilePreviews] = useState<string[]>([])
  const goldFileInputRef = useRef<HTMLInputElement>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment")
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const sf = (key: keyof SecurityForm, value: any) =>
    setSecurityForm((prev) => {
      const next = { ...prev, [key]: value }
      // No. of Years EC Obtained follows the EC period
      if (key === "ec_date_from" || key === "ec_date_to") {
        const years = calculateEcYears(next.ec_date_from, next.ec_date_to)
        next.ec_years_obtained = years === null ? "" : String(years)
      }
      return next
    })

  // Gold Details date fields default to the branch business date, editable afterwards
  const defaultSecurityForm = (): SecurityForm => ({
    ...emptySecurityForm,
    appraisal_date: applicationDate,
    gold_rate_date: applicationDate,
    valuation_date: applicationDate,
  })

  const sfDraft = (key: keyof GoldItem, value: string) =>
    setGoldItemDraft((prev) => ({ ...prev, [key]: value }))

  // Pieces / Gross Weight / Disallowed Weight accept only 0 or positive values
  const blockNonNumericKeys = (integer: boolean) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (["-", "+", "e", "E"].includes(e.key) || (integer && e.key === ".")) e.preventDefault()
  }
  const toNonNegative = (value: string, integer = false) => {
    if (integer) return value.replace(/\D/g, "")
    const [whole, ...fraction] = value.replace(/[^\d.]/g, "").split(".")
    return fraction.length ? `${whole}.${fraction.join("")}` : whole
  }
  const isNegative = (value: string) => parseFloat(value) < 0
  const hasNegativeGoldValue = (item: GoldItem) =>
    isNegative(item.number_of_pieces) || isNegative(item.gross_weight_grams) || isNegative(item.stone_weight_grams)
  // Disallowed weight must be strictly less than gross weight
  const DISALLOWED_WEIGHT_MSG = "Disallowed weight must be less than gross weight."
  const isDisallowedWeightInvalid = (item: GoldItem) =>
    item.gross_weight_grams !== "" &&
    (parseFloat(item.stone_weight_grams) || 0) >= (parseFloat(item.gross_weight_grams) || 0)

  const handleAddGoldItem = () => {
    if (!goldItemDraft.ornament_name.trim() || !goldItemDraft.gross_weight_grams) return
    if (hasNegativeGoldValue(goldItemDraft) || isDisallowedWeightInvalid(goldItemDraft)) return
    const gross = parseFloat(goldItemDraft.gross_weight_grams) || 0
    const stone = parseFloat(goldItemDraft.stone_weight_grams) || 0
    const net = Math.max(0, gross - stone)
    setGoldItems((prev) => [...prev, { ...goldItemDraft, net_weight_grams: net.toFixed(3) }])
    setGoldItemDraft(emptyGoldItem)
  }

  const handleRemoveGoldItem = (idx: number) =>
    setGoldItems((prev) => prev.filter((_, i) => i !== idx))

  const handleGoldFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || [])
    setGoldFileError(null)
    const valid: File[] = []
    for (const f of selected) {
      if (f.size > 5 * 1024 * 1024) { setGoldFileError(`"${f.name}" exceeds 5 MB limit`); continue }
      const ok = ["image/jpeg", "image/jpg", "image/png", "image/webp", "application/pdf"].includes(f.type)
      if (!ok) { setGoldFileError(`"${f.name}" is not a supported file type`); continue }
      valid.push(f)
    }
    setGoldFiles((prev) => {
      const combined = [...prev, ...valid]
      setGoldFilePreviews(combined.map((f) => f.type.startsWith("image/") ? URL.createObjectURL(f) : ""))
      const cats: Record<number, string> = {}
      combined.forEach((_, i) => { cats[i] = goldFileCategories[i] || "GOLD_PHOTO" })
      setGoldFileCategories(cats)
      return combined
    })
    e.target.value = ""
  }

  const removeGoldFile = (idx: number) => {
    setGoldFiles((prev) => {
      const next = prev.filter((_, i) => i !== idx)
      setGoldFilePreviews(next.map((f) => f.type.startsWith("image/") ? URL.createObjectURL(f) : ""))
      const cats: Record<number, string> = {}
      next.forEach((_, i) => { cats[i] = goldFileCategories[i > idx ? i - 1 : i] || "GOLD_PHOTO" })
      setGoldFileCategories(cats)
      return next
    })
  }

  const openCamera = useCallback(async (facing: "environment" | "user" = cameraFacing) => {
    setGoldFileError(null)
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
      })
      streamRef.current = stream
      setCameraOpen(true)
      // attach stream after modal renders
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          videoRef.current.play()
        }
      }, 100)
    } catch {
      setGoldFileError("Camera access denied or not available on this device.")
    }
  }, [cameraFacing])

  const closeCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    setCameraOpen(false)
  }, [])

  const capturePhoto = useCallback(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext("2d")!.drawImage(video, 0, 0)
    canvas.toBlob((blob) => {
      if (!blob) return
      const fileName = `gold-capture-${Date.now()}.jpg`
      const file = new File([blob], fileName, { type: "image/jpeg" })
      const preview = URL.createObjectURL(file)
      setGoldFiles((prev) => {
        const combined = [...prev, file]
        setGoldFilePreviews(combined.map((f) => f.type.startsWith("image/") ? URL.createObjectURL(f) : ""))
        const cats: Record<number, string> = {}
        combined.forEach((_, i) => { cats[i] = goldFileCategories[i] || "GOLD_PHOTO" })
        setGoldFileCategories(cats)
        return combined
      })
      closeCamera()
    }, "image/jpeg", 0.9)
  }, [closeCamera, goldFileCategories])

  const flipCamera = useCallback(() => {
    const next = cameraFacing === "environment" ? "user" : "environment"
    setCameraFacing(next)
    openCamera(next)
  }, [cameraFacing, openCamera])

  // ── Effects ────────────────────────────────────────────────────────────────

  useEffect(() => {
    fetchSchemes()
    fetchAppraisers()
    getLoginDate()
  }, [])

  const selectedScheme = schemes.find((s) => String(s.scheme_id) === selectedSchemeId)

  // Member's age as of the application date, checked against the selected scheme's age limits.
  // Recomputed whenever the member or the scheme changes.
  const memberAge = memberInfo && applicationDate ? calculateAge(memberInfo.date_of_birth, applicationDate) : null
  const schemeAgeError = memberInfo && selectedScheme && applicationDate
    ? getSchemeAgeError(memberAge, selectedScheme.minimum_age, selectedScheme.maximum_age, selectedScheme.scheme_name)
    : ""

  // Loan types come from the loan_type of the schemes loaded from loan_schemes
  const loanTypes = Array.from(new Set(schemes.map((s) => s.loan_type).filter(Boolean))).sort()
  const filteredSchemes = schemes.filter((s) => s.loan_type === selectedLoanType)

  // Changing the loan type clears the scheme and everything loaded for it
  const handleLoanTypeChange = (type: string) => {
    setSelectedLoanType(type)
    setSelectedSchemeId(""); setInterestRate("")
    setPurposes([]); setSelectedPurposeId("")
    setSecurities([]); setSelectedSecurityId(""); setSecurityTypeError(""); setSecurityForm(emptySecurityForm)
    setGoldItems([]); setGoldItemDraft(emptyGoldItem); setSuretyError("")
  }

  useEffect(() => {
    if (selectedScheme) setInterestRate(String(selectedScheme.interest_rate))
  }, [selectedScheme])


  // Gold item totals → propagate to securityForm summary fields
  useEffect(() => {
    if (selectedSecurityId !== "6" || goldItems.length === 0) return
    const totalGross = goldItems.reduce((s, i) => s + (parseFloat(i.gross_weight_grams) || 0), 0)
    const totalStone = goldItems.reduce((s, i) => s + (parseFloat(i.stone_weight_grams) || 0), 0)
    const totalNet = Math.max(0, totalGross - totalStone)
    const totalPieces = goldItems.reduce((s, i) => s + (parseInt(i.number_of_pieces) || 1), 0)
    const rate = parseFloat(securityForm.gold_rate_per_gram) || 0
    const mv = +(totalNet * rate).toFixed(2)
    setSecurityForm((prev) => ({
      ...prev,
      gross_weight_grams: totalGross.toFixed(3),
      stone_weight_grams: totalStone.toFixed(3),
      net_weight_grams: totalNet.toFixed(3),
      number_of_items: String(totalPieces),
      market_value: mv > 0 ? String(mv) : prev.market_value,
      assessed_value: mv > 0 ? String(mv) : prev.assessed_value,
    }))
  }, [goldItems, securityForm.gold_rate_per_gram, selectedSecurityId])

  // Fetch member's deposit accounts when security type is Deposit (8) and member is known
  useEffect(() => {
    if (Number(selectedSecurityId) !== 8 || !memberInfo) {
      setMemberDepositAccounts([])
      return
    }
    setLoadingDepositAccounts(true)
    fetch(`/api/deposits/by-member?membership_no=${memberInfo.membership_no}`, { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setMemberDepositAccounts(data.deposits ?? []))
      .catch(() => setMemberDepositAccounts([]))
      .finally(() => setLoadingDepositAccounts(false))
  }, [selectedSecurityId, memberInfo])

  // ── Data fetchers ──────────────────────────────────────────────────────────

  async function fetchSchemes() {
    try {
      const res = await fetch("/api/loans/schemes", { credentials: "include" })
      const data = await res.json()
      if (res.ok) setSchemes(data.schemes || [])
    } catch (e) {
      console.error("Failed to fetch loan schemes:", e)
    } finally {
      setLoadingSchemes(false)
    }
  }

  async function fetchAppraisers() {
    try {
      const res = await fetch("/api/settings/appraisers?status=ACTIVE", { credentials: "include" })
      const data = await res.json()
      if (res.ok) setAppraisers(data.appraisers || [])
    } catch (e) {
      console.error("Failed to fetch appraisers:", e)
    } finally {
      setLoadingAppraisers(false)
    }
  }

  const isAppraiserLicenseExpired = (a: Appraiser) =>
    !!a.license_valid_till && !!applicationDate && a.license_valid_till < applicationDate

  // Active (filtered by the API) and licence not expired as of the business date
  const availableAppraisers = appraisers.filter((a) => !isAppraiserLicenseExpired(a))

  const selectedAppraiser = availableAppraisers.find(
    (a) => a.appraiser_name === securityForm.appraiser_name && (a.license_no ?? "") === securityForm.appraiser_license_no
  )

  // Gold selected: check once appraisers and the business date are loaded
  const isGoldSecurity = Number(selectedSecurityId) === 6

  // Gold Guidelines Value per Gram (Settings → Management → Gold Guidelines Value),
  // loaded each time Gold is selected so the latest value is used
  const [goldGuidelineValue, setGoldGuidelineValue] = useState<number | null>(null)
  const [goldGuidelineStatus, setGoldGuidelineStatus] = useState<"idle" | "loading" | "loaded" | "error">("idle")
  useEffect(() => {
    if (!isGoldSecurity) return
    let cancelled = false
    setGoldGuidelineStatus("loading")
    fetch("/api/settings/gold-guideline", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok) throw new Error(data.error)
        if (cancelled) return
        setGoldGuidelineValue(data.current ? Number(data.current.value_per_gram) : null)
        setGoldGuidelineStatus("loaded")
      })
      .catch(() => {
        if (!cancelled) setGoldGuidelineStatus("error")
      })
    return () => {
      cancelled = true
    }
  }, [isGoldSecurity])

  // Net weight of the gold pledged (sum of the items added), and the cap it gives:
  // Maximum Sanction Amount = Guidelines Value per Gram × Net Weight
  const goldNetWeight =
    goldItems.length > 0
      ? Math.max(
          0,
          goldItems.reduce((s, i) => s + (parseFloat(i.gross_weight_grams) || 0), 0) -
            goldItems.reduce((s, i) => s + (parseFloat(i.stone_weight_grams) || 0), 0)
        )
      : Number(securityForm.net_weight_grams) || 0
  const goldMaxSanctionAmount = calculateMaxSanctionAmount(goldGuidelineValue, goldNetWeight)

  // Property (Land / Building): Maximum Sanction Amount = Land Area (Acres) × Guideline Value per Acre.
  // Recalculated on every change of either field; 0 (shown empty) when either is empty or invalid.
  const propertyMaxSanctionAmount = calculatePropertyMaxSanctionAmount(securityForm.land_area_acres, securityForm.guideline_value)
  useEffect(() => {
    if (isGoldSecurity && !loadingAppraisers && applicationDate && availableAppraisers.length === 0) {
      setAppraiserPopup("create")
    }
  }, [isGoldSecurity, loadingAppraisers, applicationDate, availableAppraisers.length])

  async function getLoginDate() {
    try {
      const res = await fetch("/api/fas/get-login-date", { credentials: "include" })
      const data = await res.json()
      if (data.businessDate) {
        setApplicationDate(data.businessDate)
        setSecurityForm((prev) => ({
          ...prev,
          appraisal_date: prev.appraisal_date || data.businessDate,
          gold_rate_date: prev.gold_rate_date || data.businessDate,
          valuation_date: prev.valuation_date || data.businessDate,
        }))
      }
    } catch { /* silent */ }
  }


  const handleDepositAccountSelect = (accountNumber: string) => {
    const acc = memberDepositAccounts.find((a) => a.accountNumber === accountNumber)
    if (!acc) return
    setSecurityForm((prev) => ({
      ...prev,
      deposit_account_no: acc.accountNumber,
      deposit_type: acc.depositTypeCode,
      institution_name: "Own Branch",
      deposit_amount: String(acc.depositAmount),
      deposit_date: acc.openDate ?? "",
      maturity_date: acc.maturityDate ?? "",
      maturity_amount: acc.maturityAmount != null ? String(acc.maturityAmount) : "",
      deposit_interest_rate: String(acc.interestRate),
      assessed_value: String(acc.depositAmount),
    }))
  }

  async function loadpurpose(schemeId: string) {
    try {
      const res = await fetch(`/api/loans/aplication_settings/purpose?schemeId=${schemeId}`)
      const data = await res.json()
      setPurposes(data.schemes || [])
    } catch { /* silent */ }
  }

  async function loadSecurity(schemeId: string) {
    try {
      const res = await fetch(`/api/loans/aplication_settings/security?schemeId=${schemeId}`)
      const data = await res.json()
      const list = data.security || []
      setSecurities(list)
      // Only one security type for this scheme → select it automatically
      if (list.length === 1) handleSecurityTypeChange(String(list[0].security_id))
    } catch { /* silent */ }
  }

  const handleSecurityTypeChange = (v: string) => {
    setSelectedSecurityId(v); setSecurityForm(emptySecurityForm); setGoldItems([]); setGoldItemDraft(emptyGoldItem); setSuretyError("")
    setSecurityTypeError("")
  }

  // ── Member handlers ────────────────────────────────────────────────────────

  const handleMemberSearch = async () => {
    if (!membershipNo.trim()) return
    setIsSearching(true); setMemberError(""); setMemberInfo(null)
    try {
      const res = await fetch("/api/savings/member-lookup", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membership_no: membershipNo.trim() }),
      })
      const data = await res.json()
      if (res.ok && data.found) setMemberInfo(data.member)
      else setMemberError("No active member found with this membership number.")
    } catch { setMemberError("Failed to search member. Please try again.") }
    finally { setIsSearching(false) }
  }

  // Surety must be an active member of this branch and cannot be the applicant
  const handleSuretySearch = async () => {
    const suretyNo = securityForm.surety_membership_no.trim()
    if (!suretyNo) return
    if (memberInfo && suretyNo === memberInfo.membership_no) {
      setSuretyError("Applicant cannot stand as their own surety.")
      return
    }
    setIsSuretySearching(true); setSuretyError("")
    try {
      const res = await fetch("/api/savings/member-lookup", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membership_no: suretyNo }),
      })
      const data = await res.json()
      if (res.ok && data.found) {
        setSecurityForm((prev) => ({
          ...prev,
          surety_customer_code: String(data.member.customer_code),
          surety_name: data.member.full_name || "",
          surety_mobile_no: data.member.mobile_no || "",
        }))
      } else {
        setSuretyError("No active member found with this membership number.")
      }
    } catch { setSuretyError("Failed to search surety. Please try again.") }
    finally { setIsSuretySearching(false) }
  }

  const handleSelectSurety = (member: MemberInfo) => {
    if (memberInfo && member.membership_no === memberInfo.membership_no) {
      handleSuretyNoChange(member.membership_no)
      setSuretyError("Applicant cannot stand as their own surety.")
      return
    }
    setSecurityForm((prev) => ({
      ...prev,
      surety_membership_no: member.membership_no,
      surety_customer_code: String(member.customer_code),
      surety_name: member.full_name || "",
      surety_mobile_no: member.mobile_no || "",
    }))
    setSuretyError("")
  }

  const handleSuretyNoChange = (value: string) =>
    setSecurityForm((prev) => ({
      ...prev,
      surety_membership_no: value,
      surety_customer_code: "",
      surety_name: "",
      surety_mobile_no: "",
    }))

  const handleMemberBlur = () => {
    if (membershipNo.trim() && !memberInfo && !isSearching) handleMemberSearch()
  }

  const handleSelectMember = (member: MemberInfo) => {
    setMemberInfo(member); setMembershipNo(member.membership_no)
    setMemberError("")
  }

  // ── Submit ─────────────────────────────────────────────────────────────────

  const handleSubmit = async () => {
    if (!memberInfo || !selectedSchemeId || !applicationDate || !loanAmount) return
    if (schemeAgeError) {
      popup.warning(schemeAgeError)
      return
    }
    // Several security types offered for the scheme → user must pick one (a single type is auto-selected)
    if (securities.length > 0 && !selectedSecurityId) {
      setSecurityTypeError("Please select a security type.")
      popup.warning("Please select a security type.")
      return
    }
    if (Number(selectedSecurityId) === 6 && goldItems.some(hasNegativeGoldValue)) return
    if (Number(selectedSecurityId) === 6 && goldItems.some(isDisallowedWeightInvalid)) {
      popup.warning(DISALLOWED_WEIGHT_MSG)
      return
    }
    if (isGoldSecurity && !selectedAppraiser) {
      setAppraiserPopup(availableAppraisers.length === 0 ? "create" : "select")
      return
    }
    if (isGoldSecurity && goldGuidelineStatus !== "loaded") {
      popup.warning(goldGuidelineStatus === "loading"
        ? "The gold guidelines value is still loading. Please try again in a moment."
        : "Could not load the gold guidelines value. Please reload the page and try again.")
      return
    }
    if (isGoldSecurity && !goldGuidelineValue) {
      popup.warning("The Gold Guidelines Value per Gram is not set. Please set it in Settings → Management → Gold Guidelines Value.")
      return
    }
    if (Number(selectedSecurityId) === 13) {
      const income = Number(securityForm.surety_annual_income)
      const eligible = Number(securityForm.surety_eligible_security_amount)
      let suretyMsg = ""
      if (!securityForm.surety_customer_code) suretyMsg = "Please search and select a valid surety member."
      else if (securityForm.surety_membership_no.trim() === memberInfo.membership_no) suretyMsg = "Applicant cannot stand as their own surety."
      else if (!securityForm.surety_annual_income || !(income > 0)) suretyMsg = "Please enter the surety's annual income."
      else if (!securityForm.surety_eligible_security_amount || !(eligible > 0)) suretyMsg = "Please enter the surety's eligible security amount."
      if (suretyMsg) {
        setSuretyError(suretyMsg)
        popup.warning(suretyMsg)
        return
      }
    }
    if (Number(selectedSecurityId) === 1) {
      const landMsg = getEcDateError(securityForm.ec_date_from, securityForm.ec_date_to)
        || getEcYearsError(securityForm.ec_years_obtained)
      if (landMsg) {
        setShowLandErrors(true)
        popup.warning(landMsg)
        return
      }
    }
    if (loanSecurityError) {
      popup.warning(loanSecurityError)
      return
    }
    setIsSubmitting(true)

    // Build security payload
    const typeId = Number(selectedSecurityId)
    let securityPayload: any = null
    if (typeId) {
      securityPayload = {
        security_type_id: typeId,
        is_primary_security: securityForm.is_primary_security,
        description: securityForm.description,
        assessed_value: securityForm.assessed_value ? Number(securityForm.assessed_value) : null,
        valuation_date: securityForm.valuation_date || null,
      }
      if (typeId === 6) {
        const firstItem = goldItems[0]
        const totalGross = goldItems.reduce((s, i) => s + (parseFloat(i.gross_weight_grams) || 0), 0)
        const totalStone = goldItems.reduce((s, i) => s + (parseFloat(i.stone_weight_grams) || 0), 0)
        const totalNet = Math.max(0, totalGross - totalStone)
        const totalPieces = goldItems.reduce((s, i) => s + (parseInt(i.number_of_pieces) || 1), 0)
        Object.assign(securityPayload, {
          gold_form: firstItem?.gold_form || "ORNAMENTS",
          purity_karat: Number(firstItem?.purity_karat || 22),
          number_of_items: goldItems.length > 0 ? totalPieces : null,
          gross_weight_grams: goldItems.length > 0 ? totalGross : (Number(securityForm.gross_weight_grams) || 0),
          stone_weight_grams: goldItems.length > 0 ? totalStone : (Number(securityForm.stone_weight_grams) || 0),
          net_weight_grams: goldItems.length > 0 ? totalNet : (Number(securityForm.net_weight_grams) || 0),
          packet_no: securityForm.packet_no || null,
          appraiser_name: securityForm.appraiser_name || null,
          appraiser_license_no: securityForm.appraiser_license_no || null,
          appraisal_date: securityForm.appraisal_date || null,
          gold_rate_per_gram: securityForm.gold_rate_per_gram ? Number(securityForm.gold_rate_per_gram) : null,
          gold_rate_date: securityForm.gold_rate_date || null,
          market_value: securityForm.market_value ? Number(securityForm.market_value) : null,
          storage_location: securityForm.storage_location || null,
          // Shown to the user; the server recalculates both from its own guidelines value
          guideline_value_per_gram: goldGuidelineValue,
          max_sanction_amount: goldMaxSanctionAmount,
          gold_items: goldItems.map((item, idx) => ({
            item_seq: idx + 1,
            ornament_name: item.ornament_name,
            gold_form: item.gold_form,
            purity_karat: Number(item.purity_karat),
            number_of_pieces: Number(item.number_of_pieces) || 1,
            gross_weight_grams: Number(item.gross_weight_grams) || 0,
            stone_weight_grams: Number(item.stone_weight_grams) || 0,
            net_weight_grams: Number(item.net_weight_grams) || 0,
          })),
        })
      } else if ([1, 2].includes(typeId)) {
        // Land (type 1) does not capture property type, owner, address, sqft areas or document type
        const land = typeId === 1
        Object.assign(securityPayload, {
          property_type: land ? null : securityForm.property_type || null,
          ownership_type: securityForm.ownership_type || null,
          survey_no: securityForm.survey_no || null,
          patta_no: securityForm.patta_no.trim() || null,
          owner_name: land ? null : securityForm.owner_name || null,
          address_line1: land ? null : securityForm.address_line1 || null,
          city: land ? null : securityForm.city || null,
          district: land ? null : securityForm.district || null,
          state_name: land ? null : securityForm.state_name || null,
          pincode: land ? null : securityForm.pincode || null,
          land_area_sqft: !land && securityForm.land_area_sqft ? Number(securityForm.land_area_sqft) : null,
          land_area_acres: securityForm.land_area_acres ? Number(securityForm.land_area_acres) : null,
          built_up_area_sqft: !land && securityForm.built_up_area_sqft ? Number(securityForm.built_up_area_sqft) : null,
          registration_no: securityForm.registration_no || null,
          registration_date: securityForm.registration_date || null,
          document_type: land ? null : securityForm.document_type || null,
          guideline_value: securityForm.guideline_value ? Number(securityForm.guideline_value) : null,
          // Shown to the user; the server recalculates it (Land Area (Acres) × Guideline Value per Acre)
          max_sanction_amount: propertyMaxSanctionAmount || null,
          market_value: securityForm.market_value ? Number(securityForm.market_value) : null,
          encumbrance_cert_date: land ? null : securityForm.encumbrance_cert_date || null,
          title_clear: securityForm.title_clear,
          legal_opinion_by: securityForm.legal_opinion_by || null,
          legal_opinion_date: securityForm.legal_opinion_date || null,
          ec_date_from: land ? securityForm.ec_date_from || null : null,
          ec_date_to: land ? securityForm.ec_date_to || null : null,
          vao_details: land ? securityForm.vao_details.trim() || null : null,
          revenue_village: land ? securityForm.revenue_village.trim() || null : null,
          ec_years_obtained: land && securityForm.ec_years_obtained ? Number(securityForm.ec_years_obtained) : null,
        })
      } else if (typeId === 7) {
        Object.assign(securityPayload, {
          vehicle_type: securityForm.vehicle_type,
          vehicle_registration_no: securityForm.vehicle_registration_no || null,
          chassis_no: securityForm.chassis_no || null,
          engine_no: securityForm.engine_no || null,
          manufacturer: securityForm.manufacturer || null,
          model: securityForm.model || null,
          year_of_manufacture: securityForm.year_of_manufacture ? Number(securityForm.year_of_manufacture) : null,
          vehicle_registration_date: securityForm.vehicle_registration_date || null,
          rc_book_held: securityForm.rc_book_held,
          insurance_policy_no: securityForm.insurance_policy_no || null,
          insurance_expiry: securityForm.insurance_expiry || null,
          purchase_price: securityForm.purchase_price ? Number(securityForm.purchase_price) : null,
          current_market_value: securityForm.current_market_value ? Number(securityForm.current_market_value) : null,
        })
      } else if ([8, 12].includes(typeId)) {
        Object.assign(securityPayload, {
          deposit_type: securityForm.deposit_type,
          deposit_account_no: securityForm.deposit_account_no || null,
          certificate_no: securityForm.certificate_no || null,
          institution_name: securityForm.institution_name || null,
          deposit_amount: securityForm.deposit_amount ? Number(securityForm.deposit_amount) : 0,
          deposit_date: securityForm.deposit_date || null,
          maturity_date: securityForm.maturity_date || null,
          maturity_amount: securityForm.maturity_amount ? Number(securityForm.maturity_amount) : null,
          deposit_interest_rate: securityForm.deposit_interest_rate ? Number(securityForm.deposit_interest_rate) : null,
          lien_amount: securityForm.lien_amount ? Number(securityForm.lien_amount) : null,
        })
      } else if (typeId === 10) {
        Object.assign(securityPayload, {
          policy_no: securityForm.policy_no || null,
          policy_type: securityForm.policy_type || null,
          insurer_name: securityForm.insurer_name || null,
          insured_name: securityForm.insured_name || null,
          sum_assured: securityForm.sum_assured ? Number(securityForm.sum_assured) : null,
          surrender_value: securityForm.surrender_value ? Number(securityForm.surrender_value) : null,
          surrender_value_date: securityForm.surrender_value_date || null,
          premium_amount: securityForm.premium_amount ? Number(securityForm.premium_amount) : null,
          premium_frequency: securityForm.premium_frequency || null,
          policy_start_date: securityForm.policy_start_date || null,
          policy_maturity_date: securityForm.policy_maturity_date || null,
          assignment_done: securityForm.assignment_done,
          assignee_name: securityForm.assignment_done ? securityForm.assignee_name : null,
        })
      } else if (typeId === 13) {
        Object.assign(securityPayload, {
          assessed_value: Number(securityForm.surety_eligible_security_amount),
          surety_membership_no: securityForm.surety_membership_no.trim(),
          surety_annual_income: Number(securityForm.surety_annual_income),
          surety_eligible_security_amount: Number(securityForm.surety_eligible_security_amount),
        })
      }
    }

    try {
      const res = await fetch("/api/loans/applications", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          membership_no: memberInfo.membership_no,
          scheme_id: Number(selectedSchemeId),
          application_date: applicationDate,
          loan_amount: Number(loanAmount),
          interest_rate: Number(interestRate),
          loan_purpose: selectedPurposeId,
          remarks,
          security: securityPayload,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setCreatedApplicationNo(data.loan_application_id || data.reference_no)
      // Land security (type 1) fills the security section of the printed form
      const isLand = Number(selectedSecurityId) === 1
      setPrintIsLand(isLand)
      setPrintApplicationId(data.loan_application_id ?? null)
      setPrintOpts({
        loan: {
          reference_no: data.reference_no,
          membership_no: memberInfo.membership_no,
          application_date: applicationDate,
          applied_loan_amount: Number(loanAmount),
          loan_purpose: purposes.find((p: any) => String(p.purpose_id) === selectedPurposeId)?.purpose_name,
          member_name: memberInfo.full_name,
          mobile_no: memberInfo.mobile_no,
        },
        land: isLand
          ? {
              survey_no: securityForm.survey_no,
              revenue_village: securityForm.revenue_village.trim() || null,
              city: securityForm.city,
              land_area_acres: securityForm.land_area_acres,
              guideline_value: securityForm.guideline_value,
              market_value: securityForm.market_value,
            }
          : null,
        branchName: (user as any)?.branch_name,
      })

      // Upload gold documents if any files were staged
      if (isGold && goldFiles.length > 0 && data.loan_application_id) {
        for (let i = 0; i < goldFiles.length; i++) {
          try {
            const fd = new FormData()
            fd.append("file", goldFiles[i])
            fd.append("loan_application_id", String(data.loan_application_id))
            fd.append("document_category", goldFileCategories[i] || "GOLD_PHOTO")
            await fetch("/api/loans/gold-documents", { method: "POST", body: fd, credentials: "include" })
          } catch { /* non-critical — application already saved */ }
        }
      }

      setSuccessOpen(true)
    } catch (e: any) {
      popup.error("Error: " + e.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleReset = () => {
    setMembershipNo(""); setMemberInfo(null); setMemberError("")
    setSelectedLoanType(""); setSelectedSchemeId(""); setLoanAmount(""); setInterestRate("")
    setSelectedPurposeId(""); setSelectedSecurityId(""); setSecurityTypeError(""); setSecurityForm(emptySecurityForm)
    setGoldItems([]); setGoldItemDraft(emptyGoldItem); setSuretyError("")
    setRemarks("")
  }

  // ── Security type classification ───────────────────────────────────────────

  const secTypeId = Number(selectedSecurityId)
  const isGold = secTypeId === 6
  const isProperty = [1, 2].includes(secTypeId)
  const isLand = secTypeId === 1
  // Show the order error as soon as both dates are filled; the "enter both" error only after a submit attempt
  const ecDateRaw = isLand ? getEcDateError(securityForm.ec_date_from, securityForm.ec_date_to) : ""
  const ecDateError = ecDateRaw && (showLandErrors || (securityForm.ec_date_from && securityForm.ec_date_to)) ? ecDateRaw : ""
  const ecYearsError = isLand ? getEcYearsError(securityForm.ec_years_obtained) : ""
  const isVehicle = secTypeId === 7
  const isDeposit = [8, 12].includes(secTypeId)
  const isInsurance = secTypeId === 10
  const isSurety = secTypeId === 13
  const isGeneral = secTypeId > 0 && !isGold && !isProperty && !isVehicle && !isDeposit && !isInsurance && !isSurety

  // Loan amount applied must be within the security amount (same rule as the API):
  // Land → ≤ Maximum Sanction Amount; other types → < security amount.
  // Recomputed on every render, so it revalidates whenever land area / guideline value change.
  const securityValueSource = secTypeId
    ? {
        security_type_id: secTypeId,
        market_value: securityForm.market_value,
        guideline_value: securityForm.guideline_value,
        land_area_acres: securityForm.land_area_acres,
        current_market_value: securityForm.current_market_value,
        deposit_amount: securityForm.deposit_amount,
        lien_amount: securityForm.lien_amount,
        surrender_value: securityForm.surrender_value,
        surety_eligible_security_amount: securityForm.surety_eligible_security_amount,
      }
    : null
  const securityValue = getSecurityValue(securityValueSource)
  const loanSecurityError = getLoanSecurityError(loanAmount, securityValueSource)
  // Shown live once a security amount is entered; "enter the security value" only blocks submit
  const showLoanSecurityError = !!loanSecurityError && (securityValue?.amount ?? 0) > 0

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <DashboardWrapper>
      <div className="">
        <div className="">
          <main className="flex-1 overflow-y-auto bg-background p-6">
            {/* Header */}
            <div className="mb-6 flex items-center gap-4">
              <Button variant="outline" size="icon" onClick={() => router.push("/loans")} className="h-10 w-10 bg-transparent">
                <ArrowLeft className="h-5 w-5" />
              </Button>
              <div>
                <h1 className="text-3xl font-bold tracking-tight text-foreground">New Loan Application</h1>
                <p className="text-muted-foreground">Apply for a new loan for a member</p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              {/* ── Left Column ─────────────────────────────────────────────── */}
              <div className="space-y-6 lg:col-span-2">

                {/* Step 1: Member */}
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700">1</div>
                      <div>
                        <CardTitle className="text-lg">Member Information</CardTitle>
                        <CardDescription>Search for the member by membership number</CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="membership-no">Membership Number *</Label>
                      <div className="flex gap-2">
                        <Input
                          id="membership-no"
                          placeholder="Enter membership number"
                          value={membershipNo}
                          onChange={(e) => { setMembershipNo(e.target.value); if (memberInfo) { setMemberInfo(null); setMemberError("") } }}
                          onBlur={handleMemberBlur}
                          onKeyDown={(e) => e.key === "Enter" && handleMemberSearch()}
                          className="flex-1"
                        />
                        <Button variant="outline" onClick={() => setSearchDialogOpen(true)} className="gap-2 bg-transparent">
                          <Search className="h-4 w-4" /> Search
                        </Button>
                      </div>
                      {isSearching && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />Loading member details...</div>}
                      {memberError && <p className="text-sm text-red-500">{memberError}</p>}
                    </div>
                  </CardContent>
                </Card>

                {/* Step 2: Scheme & Amount */}
                <Card className={!memberInfo ? "pointer-events-none opacity-50" : ""}>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700">2</div>
                      <div>
                        <CardTitle className="text-lg">Loan Scheme & Amount</CardTitle>
                        <CardDescription>Select a loan scheme and enter loan details</CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label>Loan Type *</Label>
                        <Select value={selectedLoanType} disabled={loadingSchemes || !loanTypes.length} onValueChange={handleLoanTypeChange}>
                          <SelectTrigger><SelectValue placeholder={loadingSchemes ? "Loading..." : loanTypes.length ? "Select loan type" : "No loan types available"} /></SelectTrigger>
                          <SelectContent>
                            {loanTypes.map((t) => <SelectItem key={t} value={t}>{t.replace(/_/g, " ")}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Loan Scheme *</Label>
                        <Select value={selectedSchemeId} disabled={loadingSchemes || !selectedLoanType}
                          onValueChange={(v) => { setSelectedSchemeId(v); loadpurpose(v); loadSecurity(v); setSelectedSecurityId(""); setSecurityTypeError(""); setSecurityForm(emptySecurityForm) }}>
                          <SelectTrigger><SelectValue placeholder={loadingSchemes ? "Loading..." : !selectedLoanType ? "Select loan type first" : "Select a loan scheme"} /></SelectTrigger>
                          <SelectContent>
                            {filteredSchemes.map((s) => <SelectItem key={s.scheme_id} value={String(s.scheme_id)}>{s.scheme_name} </SelectItem>)}
                            {/* {filteredSchemes.map((s) => <SelectItem key={s.scheme_id} value={String(s.scheme_id)}>{s.scheme_name} ({s.interest_rate}%)</SelectItem>)} */}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Application Date</Label>
                        <Input type="date" value={applicationDate} disabled />
                      </div>
                    </div>

                    {schemeAgeError && (
                      <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{schemeAgeError}</span>
                      </div>
                    )}

                    {/* {selectedScheme && (
                      <div className="rounded-lg border border-muted bg-muted/30 p-3">
                        <div className="grid grid-cols-4 gap-4 text-sm">
                          {[
                            ["Min Amount", formatCurrency(selectedScheme.min_loan_amount || 0)],
                            ["Max Amount", formatCurrency(selectedScheme.max_loan_amount || 0)],
                            ["Min Tenure", `${selectedScheme.min_tenure_months || 1} months`],
                            ["Max Tenure", `${selectedScheme.max_tenure_months || 120} months`],
                          ].map(([label, value]) => (
                            <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="font-medium">{value}</p></div>
                          ))}
                        </div>
                      </div>
                    )} */}

                    {/* Loan tenure is entered by the sanctioning officer at Loan Sanction */}
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>Loan Amount Applied *</Label>
                        <Input
                          type="amount"
                          placeholder="Enter amount"
                          value={loanAmount}
                          onChange={(e) => setLoanAmount(e.target.value)}
                          aria-invalid={showLoanSecurityError || undefined}
                        />
                        {showLoanSecurityError ? (
                          <p className="text-xs text-destructive">{loanSecurityError}</p>
                        ) : securityValue && securityValue.amount > 0 ? (
                          <p className="text-xs text-muted-foreground">
                            {securityValue.isMaxSanction
                              ? `Must not exceed the Maximum Sanction Amount (${formatCurrency(securityValue.amount)})`
                              : `Must be less than the security amount (${formatCurrency(securityValue.amount)})`}
                          </p>
                        ) : null}
                      </div>
                      <div className="space-y-2">
                        <Label>Interest Rate (% p.a.)</Label>
                        <Input type="number" step="0.01" placeholder="Rate" readOnly value={interestRate} onChange={(e) => setInterestRate(e.target.value)} />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>Loan Purpose</Label>
                      <Select value={selectedPurposeId} onValueChange={setSelectedPurposeId} disabled={!purposes.length}>
                        <SelectTrigger><SelectValue placeholder="Select a purpose" /></SelectTrigger>
                        <SelectContent>
                          {purposes.map((p: any) => <SelectItem key={p.purpose_id} value={String(p.purpose_id)}>{p.purpose_name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  </CardContent>
                </Card>

                {/* Step 3: Security Details */}
                <Card className={!memberInfo ? "pointer-events-none opacity-50" : ""}>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700">3</div>
                      <div>
                        <CardTitle className="text-lg">Security Details</CardTitle>
                        <CardDescription>Add collateral security details</CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-5">

                    {/* Security type + primary flag */}
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>Security Type{securities.length > 0 && " *"}</Label>
                        <Select value={selectedSecurityId} onValueChange={handleSecurityTypeChange} disabled={!securities.length}>
                          <SelectTrigger className={securityTypeError ? "border-red-500" : ""}><SelectValue placeholder={securities.length ? "Select security type" : "No securities for this scheme"} /></SelectTrigger>
                          <SelectContent>
                            {securities.map((s: any) => <SelectItem key={s.security_id} value={String(s.security_id)}>{s.security_name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        {securityTypeError && <p className="text-xs text-red-500">{securityTypeError}</p>}
                      </div>
                      {selectedSecurityId && (
                        <div className="space-y-2">
                          <Label>&nbsp;</Label>
                          <label className="flex items-center gap-2 pt-2 cursor-pointer">
                            <input type="checkbox" className="h-4 w-4 rounded border-gray-300"
                              checked={securityForm.is_primary_security}
                              onChange={(e) => sf("is_primary_security", e.target.checked)} />
                            <span className="text-sm font-medium">Primary Security</span>
                          </label>
                        </div>
                      )}
                    </div>

                    {/* ── Gold Security ──────────────────────────────────────── */}
                    {isGold && (
                      <div className="rounded-lg border border-yellow-200 bg-yellow-50/30 p-4 space-y-4">
                        <p className="text-sm font-semibold text-yellow-800">Gold Details</p>

                        {/* Add ornament item form */}
                        <div className="rounded-md border border-yellow-300 bg-white p-3 space-y-3">
                          <p className="text-xs font-medium text-yellow-700">Add Ornament Item</p>
                          <div className="grid grid-cols-4 gap-2">
                            <div className="col-span-2 space-y-1">
                              <Label className="text-xs">Ornament Name *</Label>
                              <Input className="h-8 text-xs" placeholder="e.g. Necklace, Bangle, Ring"
                                value={goldItemDraft.ornament_name}
                                onChange={(e) => sfDraft("ornament_name", e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && handleAddGoldItem()} />
                            </div>
                            <div className="hidden  space-y-1">
                              <Label className="text-xs">Gold Form</Label>
                              <Select value={goldItemDraft.gold_form} onValueChange={(v) => sfDraft("gold_form", v)}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  {["ORNAMENTS", "COIN", "BAR", "BISCUIT"].map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Purity (K)</Label>
                              <Select value={goldItemDraft.purity_karat} onValueChange={(v) => sfDraft("purity_karat", v)}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  {["18", "20", "22", "24"].map((k) => <SelectItem key={k} value={k}>{k}K</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                          </div>
                          <div className="grid grid-cols-4 gap-2">
                            <div className="space-y-1">
                              <Label className="text-xs">Quantity</Label>
                              <Input className="h-8 text-xs" type="number" min="0" step="1" placeholder="1"
                                value={goldItemDraft.number_of_pieces}
                                onKeyDown={blockNonNumericKeys(true)}
                                onChange={(e) => sfDraft("number_of_pieces", toNonNegative(e.target.value, true))} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Gross Weight (g) *</Label>
                              <Input className="h-8 text-xs" type="number" min="0" step="0.001" placeholder="0.000"
                                value={goldItemDraft.gross_weight_grams}
                                onKeyDown={blockNonNumericKeys(false)}
                                onChange={(e) => sfDraft("gross_weight_grams", toNonNegative(e.target.value))} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Disallowed Weight (g)</Label>
                              <Input className={`h-8 text-xs ${isDisallowedWeightInvalid(goldItemDraft) ? "border-red-500 focus-visible:ring-red-500" : ""}`}
                                type="number" min="0" step="0.001" placeholder="0.000"
                                value={goldItemDraft.stone_weight_grams}
                                onKeyDown={blockNonNumericKeys(false)}
                                onChange={(e) => sfDraft("stone_weight_grams", toNonNegative(e.target.value))} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Net Weight (g)</Label>
                              <Input className="h-8 text-xs bg-muted" readOnly placeholder="Auto"
                                value={(() => {
                                  const g = parseFloat(goldItemDraft.gross_weight_grams) || 0
                                  const s = parseFloat(goldItemDraft.stone_weight_grams) || 0
                                  return g > 0 ? Math.max(0, g - s).toFixed(3) : ""
                                })()} />
                            </div>
                          </div>
                          {isDisallowedWeightInvalid(goldItemDraft) && (
                            <p className="text-xs text-red-500">{DISALLOWED_WEIGHT_MSG}</p>
                          )}
                          <div className="flex justify-end">
                            <Button size="sm"
                              disabled={!goldItemDraft.ornament_name.trim() || !goldItemDraft.gross_weight_grams || hasNegativeGoldValue(goldItemDraft) || isDisallowedWeightInvalid(goldItemDraft)}
                              onClick={handleAddGoldItem}
                              className="h-7 text-xs bg-yellow-600 hover:bg-yellow-700 text-white">
                              + Add Item
                            </Button>
                          </div>
                        </div>

                        {/* Items table */}
                        {goldItems.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-xs font-medium text-yellow-700">Items Added ({goldItems.length})</p>
                            <div className="rounded-md border overflow-hidden">
                              <Table>
                                <TableHeader>
                                  <TableRow className="bg-yellow-50 h-7">
                                    <TableHead className="text-xs py-1 w-8">#</TableHead>
                                    <TableHead className="text-xs py-1">Ornament</TableHead>
                                    {/* <TableHead className="text-xs py-1">Form</TableHead> */}
                                    <TableHead className="text-xs py-1">Karat</TableHead>
                                    <TableHead className="text-xs py-1 text-right">Quantity</TableHead>
                                    <TableHead className="text-xs py-1 text-right">Gross (g)</TableHead>
                                    <TableHead className="text-xs py-1 text-right">Disallowed (g)</TableHead>
                                    <TableHead className="text-xs py-1 text-right">Net (g)</TableHead>
                                    <TableHead className="w-6"></TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {goldItems.map((item, idx) => (
                                    <TableRow key={idx} className="h-7">
                                      <TableCell className="text-xs py-1">{idx + 1}</TableCell>
                                      <TableCell className="text-xs py-1 font-medium">{item.ornament_name}</TableCell>
                                      {/* <TableCell className="text-xs py-1">{item.gold_form}</TableCell> */}
                                      <TableCell className="text-xs py-1">{item.purity_karat}K</TableCell>
                                      <TableCell className="text-xs py-1 text-right">{item.number_of_pieces}</TableCell>
                                      <TableCell className="text-xs py-1 text-right">{parseFloat(item.gross_weight_grams).toFixed(3)}</TableCell>
                                      <TableCell className="text-xs py-1 text-right">{parseFloat(item.stone_weight_grams).toFixed(3)}</TableCell>
                                      <TableCell className="text-xs py-1 text-right">{item.net_weight_grams}</TableCell>
                                      <TableCell className="py-1 text-center">
                                        <button onClick={() => handleRemoveGoldItem(idx)}
                                          className="text-red-400 hover:text-red-600 font-bold text-base leading-none px-1">×</button>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                  <TableRow className="bg-yellow-50/80 font-semibold h-7">
                                    <TableCell className="text-xs py-1" colSpan={3}>Totals</TableCell>
                                    <TableCell className="text-xs py-1 text-right">
                                      {goldItems.reduce((s, i) => s + (parseInt(i.number_of_pieces) || 1), 0)}
                                    </TableCell>
                                    <TableCell className="text-xs py-1 text-right">
                                      {goldItems.reduce((s, i) => s + (parseFloat(i.gross_weight_grams) || 0), 0).toFixed(3)}
                                    </TableCell>
                                    <TableCell className="text-xs py-1 text-right">
                                      {goldItems.reduce((s, i) => s + (parseFloat(i.stone_weight_grams) || 0), 0).toFixed(3)}
                                    </TableCell>
                                    <TableCell className="text-xs py-1 text-right">
                                      {goldItems.reduce((s, i) => s + (parseFloat(i.net_weight_grams) || 0), 0).toFixed(3)}
                                    </TableCell>
                                    <TableCell></TableCell>
                                  </TableRow>
                                </TableBody>
                              </Table>
                            </div>
                          </div>
                        )}

                        {/* Rate & appraisal details */}
                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Gold Rate / Gram (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" step="0.01" placeholder="0.00" value={securityForm.gold_rate_per_gram} onChange={(e) => sf("gold_rate_per_gram", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Rate Date</Label>
                            <Input className="h-8 text-xs" type="date" value={applicationDate} disabled onChange={(e) => sf("gold_rate_date", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Market Value (₹)</Label>
                            <Input className="h-8 text-xs bg-muted" type="amount" readOnly value={securityForm.market_value} placeholder="Auto-calculated" />
                          </div>
                        </div>

                        {/* Guidelines value (from Settings) and the maximum sanction it allows — not editable */}
                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Guidelines Value per Gram (₹)</Label>
                            <Input className="h-8 text-xs bg-muted" readOnly tabIndex={-1}
                              type="amount"
                              value={goldGuidelineValue ? goldGuidelineValue.toFixed(2) : ""}
                              placeholder={goldGuidelineStatus === "loading" ? "Loading…" : "Not configured"} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Net Weight (g)</Label>
                            <Input className="h-8 text-xs bg-muted" readOnly tabIndex={-1}
                              value={goldNetWeight > 0 ? goldNetWeight.toFixed(3) : ""} placeholder="Add items" />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Maximum Sanction Amount (₹)</Label>
                            <Input className="h-8 text-xs bg-muted font-semibold" readOnly tabIndex={-1}
                              type="amount"
                              value={goldMaxSanctionAmount > 0 ? goldMaxSanctionAmount.toFixed(2) : ""}
                              placeholder="Auto-calculated" />
                          </div>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Maximum Sanction Amount = Guidelines Value per Gram × Net Weight. The sanctioned loan cannot exceed it.
                        </p>
                        {goldGuidelineStatus === "loaded" && !goldGuidelineValue && (
                          <p className="text-xs text-red-500">
                            Gold Guidelines Value per Gram is not set. Set it in Settings → Management → Gold Guidelines Value before submitting.
                          </p>
                        )}
                        {goldGuidelineStatus === "error" && (
                          <p className="text-xs text-red-500">Could not load the gold guidelines value. Please reload the page.</p>
                        )}

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Packet No</Label>
                            <Input className="h-8 text-xs" placeholder="Packet / seal no" value={securityForm.packet_no} onChange={(e) => sf("packet_no", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Appraiser Name</Label>
                            <Select
                              value={selectedAppraiser ? String(selectedAppraiser.appraiser_id) : ""}
                              onValueChange={(v) => {
                                const a = availableAppraisers.find((x) => String(x.appraiser_id) === v)
                                setSecurityForm((prev) => ({
                                  ...prev,
                                  appraiser_name: a?.appraiser_name ?? "",
                                  appraiser_license_no: a?.license_no ?? "",
                                }))
                              }}
                              disabled={loadingAppraisers || !availableAppraisers.length}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder={loadingAppraisers ? "Loading..." : availableAppraisers.length ? "Select appraiser" : "No active appraisers"} />
                              </SelectTrigger>
                              <SelectContent>
                                {availableAppraisers.map((a) => (
                                  <SelectItem key={a.appraiser_id} value={String(a.appraiser_id)}>
                                    {a.appraiser_name} ({a.appraiser_code})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Appraiser License No</Label>
                            <Input className="h-8 text-xs bg-muted" readOnly placeholder="Auto-filled" value={securityForm.appraiser_license_no} />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          {/* <div className="space-y-1">
                            <Label className="text-xs">Appraisal Date</Label>
                            <Input className="h-8 text-xs" type="date" value={applicationDate} disabled onChange={(e) => sf("appraisal_date", e.target.value)} />
                          </div> */}
                          <div className="space-y-1">
                            <Label className="text-xs">Storage Location</Label>
                            <Input className="h-8 text-xs" placeholder="Vault / locker reference" value={securityForm.storage_location} onChange={(e) => sf("storage_location", e.target.value)} />
                          </div>
                        </div>

                        {/* ── Gold Document Upload ──────────────────────────── */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <Label className="text-xs font-semibold text-yellow-800">Gold Documents / Photos</Label>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => openCamera()}
                                className="flex items-center gap-1 text-xs text-yellow-700 border border-yellow-300 bg-yellow-50 hover:bg-yellow-100 rounded px-2 py-1"
                              >
                                <Camera className="h-3 w-3" />
                                Capture
                              </button>
                              <button
                                type="button"
                                onClick={() => goldFileInputRef.current?.click()}
                                className="flex items-center gap-1 text-xs text-yellow-700 border border-yellow-300 bg-yellow-50 hover:bg-yellow-100 rounded px-2 py-1"
                              >
                                <Upload className="h-3 w-3" />
                                Upload
                              </button>
                            </div>
                          </div>

                          <input
                            ref={goldFileInputRef}
                            type="file"
                            accept="image/*,.pdf"
                            multiple
                            className="hidden"
                            onChange={handleGoldFilesSelected}
                          />
                          <canvas ref={canvasRef} className="hidden" />

                          {goldFileError && (
                            <p className="text-xs text-red-500">{goldFileError}</p>
                          )}

                          {goldFiles.length === 0 ? (
                            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-yellow-300 bg-yellow-50/50 py-6 text-yellow-600">
                              <ImageIcon className="h-8 w-8 mb-1 opacity-50" />
                              <p className="text-xs">No files added. Capture with camera or upload files.</p>
                              <p className="text-xs opacity-70 mt-0.5">JPEG, PNG, WebP or PDF · Max 5 MB each</p>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              {goldFiles.map((file, idx) => (
                                <div key={idx} className="relative rounded-lg border border-yellow-200 bg-white p-2 flex gap-2 items-start">
                                  <div className="flex-shrink-0 h-14 w-14 rounded overflow-hidden bg-yellow-50 flex items-center justify-center border border-yellow-100">
                                    {goldFilePreviews[idx] ? (
                                      <img src={goldFilePreviews[idx]} alt={file.name} className="h-full w-full object-cover" />
                                    ) : (
                                      <FileText className="h-6 w-6 text-yellow-400" />
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0 space-y-1">
                                    <p className="text-xs font-medium truncate">{file.name}</p>
                                    <p className="text-[10px] text-muted-foreground">{(file.size / 1024).toFixed(0)} KB</p>
                                    <Select
                                      value={goldFileCategories[idx] || "GOLD_PHOTO"}
                                      onValueChange={(v) => setGoldFileCategories((prev) => ({ ...prev, [idx]: v }))}
                                    >
                                      <SelectTrigger className="h-6 text-[10px] px-2">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="GOLD_PHOTO">Gold Photo</SelectItem>
                                        <SelectItem value="WEIGHT_CERTIFICATE">Weight Certificate</SelectItem>
                                        <SelectItem value="APPRAISAL_REPORT">Appraisal Report</SelectItem>
                                        <SelectItem value="OTHER">Other</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => removeGoldFile(idx)}
                                    className="absolute top-1 right-1 text-red-400 hover:text-red-600"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* ── Camera Overlay ───────────────────────────────────── */}
                        {cameraOpen && (
                          <div className="fixed inset-0 z-50 flex flex-col bg-black">
                            {/* Top bar */}
                            <div className="flex items-center justify-between px-4 py-3 bg-black/80">
                              <span className="text-white text-sm font-medium">Capture Gold Photo</span>
                              <div className="flex gap-3">
                                <button
                                  type="button"
                                  onClick={flipCamera}
                                  className="text-white/80 hover:text-white"
                                  title="Flip camera"
                                >
                                  <RefreshCw className="h-5 w-5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={closeCamera}
                                  className="text-white/80 hover:text-white"
                                >
                                  <X className="h-5 w-5" />
                                </button>
                              </div>
                            </div>

                            {/* Video feed */}
                            <div className="flex-1 flex items-center justify-center overflow-hidden">
                              <video
                                ref={videoRef}
                                autoPlay
                                playsInline
                                muted
                                className="max-h-full max-w-full object-contain"
                              />
                            </div>

                            {/* Bottom bar */}
                            <div className="flex items-center justify-center py-6 bg-black/80">
                              <button
                                type="button"
                                onClick={capturePhoto}
                                className="h-16 w-16 rounded-full border-4 border-white bg-white/20 hover:bg-white/30 flex items-center justify-center"
                                title="Take photo"
                              >
                                <Camera className="h-7 w-7 text-white" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* ── Property Security ──────────────────────────────────── */}
                    {isProperty && (
                      <div className="rounded-lg border border-green-200 bg-green-50/30 p-4 space-y-4">
                        <p className="text-sm font-semibold text-green-800">Property Details</p>

                        {/* All fields in one 3-column grid: every row holds 3 fields */}
                        <div className="grid grid-cols-3 gap-3">
                          {!isLand && (
                            <div className="space-y-1">
                              <Label className="text-xs">Property Type *</Label>
                              <Select value={securityForm.property_type} onValueChange={(v) => sf("property_type", v)}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select type" /></SelectTrigger>
                                <SelectContent>
                                  {["RESIDENTIAL", "COMMERCIAL", "AGRICULTURAL", "INDUSTRIAL", "PLOT"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                          )}
                          <div className="space-y-1">
                            <Label className="text-xs">Ownership Type</Label>
                            <Select value={securityForm.ownership_type} onValueChange={(v) => sf("ownership_type", v)}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {["OWNED", "CO_OWNED", "LEASEHOLD"].map((t) => <SelectItem key={t} value={t}>{t.replace("_", " ")}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Survey No</Label>
                            <Input className="h-8 text-xs" placeholder="Survey / plot number" value={securityForm.survey_no} onChange={(e) => sf("survey_no", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Patta No</Label>
                            <Input className="h-8 text-xs" maxLength={PATTA_NO_MAX_LENGTH} placeholder="Patta number" value={securityForm.patta_no} onChange={(e) => sf("patta_no", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Land Area (Acres)</Label>
                            <Input className="h-8 text-xs" type="number" step="0.0001" value={securityForm.land_area_acres} onChange={(e) => sf("land_area_acres", e.target.value)} />
                          </div>
                        {!isLand && (<>
                          <div className="space-y-1">
                            <Label className="text-xs">Owner Name</Label>
                            <Input className="h-8 text-xs" placeholder="Property owner name" value={securityForm.owner_name} onChange={(e) => sf("owner_name", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Address</Label>
                            <Input className="h-8 text-xs" placeholder="Street / door no" value={securityForm.address_line1} onChange={(e) => sf("address_line1", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">City</Label>
                            <Input className="h-8 text-xs" value={securityForm.city} onChange={(e) => sf("city", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">District</Label>
                            <Input className="h-8 text-xs" value={securityForm.district} onChange={(e) => sf("district", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">State</Label>
                            <Input className="h-8 text-xs" value={securityForm.state_name} onChange={(e) => sf("state_name", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Pincode</Label>
                            <Input className="h-8 text-xs" maxLength={6} value={securityForm.pincode} onChange={(e) => sf("pincode", e.target.value)} />
                          </div>
                        </>)}
                          {!isLand && (
                            <div className="space-y-1">
                              <Label className="text-xs">Land Area (Sqft)</Label>
                              <Input className="h-8 text-xs" type="number" value={securityForm.land_area_sqft} onChange={(e) => sf("land_area_sqft", e.target.value)} />
                            </div>
                          )}
                          {!isLand && (
                            <div className="space-y-1">
                              <Label className="text-xs">Built-up Area (Sqft)</Label>
                              <Input className="h-8 text-xs" type="number" value={securityForm.built_up_area_sqft} onChange={(e) => sf("built_up_area_sqft", e.target.value)} />
                            </div>
                          )}
                          <div className="space-y-1">
                            <Label className="text-xs">Registration No</Label>
                            <Input className="h-8 text-xs" placeholder="Deed / doc number" value={securityForm.registration_no} onChange={(e) => sf("registration_no", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Registration Date</Label>
                            <Input className="h-8 text-xs" type="date" value={securityForm.registration_date} onChange={(e) => sf("registration_date", e.target.value)} />
                          </div>
                          {!isLand && (
                            <div className="space-y-1">
                              <Label className="text-xs">Document Type</Label>
                              <Select value={securityForm.document_type} onValueChange={(v) => sf("document_type", v)}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select" /></SelectTrigger>
                                <SelectContent>
                                  {["SALE_DEED", "GIFT_DEED", "PARTITION_DEED", "LEASE_DEED"].map((t) => <SelectItem key={t} value={t}>{t.replace(/_/g, " ")}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                          )}
                          <div className="space-y-1">
                            <Label className="text-xs">Guideline Value per Acre (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" value={securityForm.guideline_value} onChange={(e) => sf("guideline_value", e.target.value)} />
                          </div>
                          {/* Land Area (Acres) × Guideline Value per Acre — calculated, not editable */}
                          <div className="space-y-1">
                            <Label className="text-xs">Maximum Sanction Amount (₹)</Label>
                            <Input
                              className="h-8 text-xs bg-muted font-semibold"
                              readOnly
                              tabIndex={-1}
                              placeholder="Auto-calculated"
                              title="Land Area (Acres) × Guideline Value per Acre"
                              value={propertyMaxSanctionAmount > 0 ? formatCurrency(propertyMaxSanctionAmount) : ""}
                              aria-invalid={(isLand && showLoanSecurityError) || undefined}
                            />
                            {isLand && showLoanSecurityError && (
                              <p className="text-xs text-destructive">{loanSecurityError}</p>
                            )}
                          </div>
                          {!isLand && (
                            <div className="space-y-1">
                              <Label className="text-xs">EC Date</Label>
                              <Input className="h-8 text-xs" type="date" value={securityForm.encumbrance_cert_date} onChange={(e) => sf("encumbrance_cert_date", e.target.value)} />
                            </div>
                          )}
                        {isLand && (<>
                            <div className="space-y-1">
                              <Label className="text-xs">EC Date From</Label>
                              <Input className="h-8 text-xs" type="date" aria-invalid={!!ecDateError || undefined} value={securityForm.ec_date_from} onChange={(e) => sf("ec_date_from", e.target.value)} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">EC Date To</Label>
                              <Input className="h-8 text-xs" type="date" aria-invalid={!!ecDateError || undefined} value={securityForm.ec_date_to} onChange={(e) => sf("ec_date_to", e.target.value)} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">No. of Years EC Obtained</Label>
                              <Input
                                className="h-8 text-xs bg-muted/50"
                                readOnly
                                tabIndex={-1}
                                placeholder="Auto from EC dates"
                                title="Calculated from EC Date From and EC Date To"
                                aria-invalid={!!ecYearsError || undefined}
                                value={securityForm.ec_years_obtained}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">VAO Details</Label>
                              <Input className="h-8 text-xs" maxLength={255} placeholder="VAO name / office" value={securityForm.vao_details} onChange={(e) => sf("vao_details", e.target.value)} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Revenue Village</Label>
                              <Input className="h-8 text-xs" maxLength={150} placeholder="Revenue village" value={securityForm.revenue_village} onChange={(e) => sf("revenue_village", e.target.value)} />
                            </div>
                        </>)}
                        
                          <div className="space-y-1">
                            <Label className="text-xs">Legal Opinion By</Label>
                            <Input className="h-8 text-xs" placeholder="Advocate name" value={securityForm.legal_opinion_by} onChange={(e) => sf("legal_opinion_by", e.target.value)} />
                          </div>
                        </div>

                        {isLand && ecDateError && <p className="text-xs text-destructive">{ecDateError}</p>}
                        {isLand && ecYearsError && <p className="text-xs text-destructive">{ecYearsError}</p>}

                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" className="h-4 w-4 rounded border-gray-300"
                            checked={securityForm.title_clear} onChange={(e) => sf("title_clear", e.target.checked)} />
                          <span className="text-xs font-medium">Title Clear (verified by legal team)</span>
                        </label>
                      </div>
                    )}

                    {/* ── Vehicle Security ───────────────────────────────────── */}
                    {isVehicle && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/30 p-4 space-y-4">
                        <p className="text-sm font-semibold text-blue-800">Vehicle Details</p>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Vehicle Type *</Label>
                            <Select value={securityForm.vehicle_type} onValueChange={(v) => sf("vehicle_type", v)}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {["TWO_WHEELER", "FOUR_WHEELER", "COMMERCIAL", "TRACTOR", "OTHER"].map((t) => <SelectItem key={t} value={t}>{t.replace("_", " ")}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Registration No *</Label>
                            <Input className="h-8 text-xs" placeholder="TN XX XX XXXX" value={securityForm.vehicle_registration_no} onChange={(e) => sf("vehicle_registration_no", e.target.value.toUpperCase())} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Year of Manufacture</Label>
                            <Input className="h-8 text-xs" type="number" placeholder="YYYY" maxLength={4} value={securityForm.year_of_manufacture} onChange={(e) => sf("year_of_manufacture", e.target.value)} />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Chassis No</Label>
                            <Input className="h-8 text-xs" placeholder="VIN / Chassis number" value={securityForm.chassis_no} onChange={(e) => sf("chassis_no", e.target.value.toUpperCase())} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Engine No</Label>
                            <Input className="h-8 text-xs" placeholder="Engine number" value={securityForm.engine_no} onChange={(e) => sf("engine_no", e.target.value.toUpperCase())} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Registration Date</Label>
                            <Input className="h-8 text-xs" type="date" value={securityForm.vehicle_registration_date} onChange={(e) => sf("vehicle_registration_date", e.target.value)} />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Manufacturer</Label>
                            <Input className="h-8 text-xs" placeholder="e.g. Maruti, Honda" value={securityForm.manufacturer} onChange={(e) => sf("manufacturer", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Model</Label>
                            <Input className="h-8 text-xs" placeholder="e.g. Swift, Activa" value={securityForm.model} onChange={(e) => sf("model", e.target.value)} />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Insurance Policy No</Label>
                            <Input className="h-8 text-xs" value={securityForm.insurance_policy_no} onChange={(e) => sf("insurance_policy_no", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Insurance Expiry</Label>
                            <Input className="h-8 text-xs" type="date" value={securityForm.insurance_expiry} onChange={(e) => sf("insurance_expiry", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Purchase Price (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" value={securityForm.purchase_price} onChange={(e) => sf("purchase_price", e.target.value)} />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Current Market Value (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" value={securityForm.current_market_value} onChange={(e) => { sf("current_market_value", e.target.value); sf("assessed_value", e.target.value) }} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">&nbsp;</Label>
                            <label className="flex items-center gap-2 pt-2 cursor-pointer">
                              <input type="checkbox" className="h-4 w-4 rounded border-gray-300"
                                checked={securityForm.rc_book_held} onChange={(e) => sf("rc_book_held", e.target.checked)} />
                              <span className="text-xs font-medium">RC Book Held by Branch</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* ── Deposit Security ───────────────────────────────────── */}
                    {isDeposit && (
                      <div className="rounded-lg border border-purple-200 bg-purple-50/30 p-4 space-y-4">
                        <p className="text-sm font-semibold text-purple-800">Deposit / Certificate Details</p>

                        {/* Row 1: deposit type + account */}
                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Deposit Type *</Label>
                            <Select value={securityForm.deposit_type} onValueChange={(v) => sf("deposit_type", v)}
                              disabled={secTypeId === 8 && !!securityForm.deposit_account_no}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {["FD", "RD", "NSC", "KVP", "POST_OFFICE_SAVINGS", "OTHER"].map((t) => (
                                  <SelectItem key={t} value={t}>{t.replace(/_/g, " ")}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-1 col-span-2">
                            <Label className="text-xs">
                              {secTypeId === 8 ? "Deposit Account" : "Deposit / Account No"}
                              {secTypeId === 8 && memberDepositAccounts.length > 0 && (
                                <span className="ml-1 font-normal text-purple-600">— member&apos;s active accounts</span>
                              )}
                            </Label>
                            {secTypeId === 8 ? (
                              loadingDepositAccounts ? (
                                <div className="flex h-8 items-center gap-2 text-xs text-muted-foreground">
                                  <Loader2 className="h-3 w-3 animate-spin" /> Loading accounts…
                                </div>
                              ) : memberDepositAccounts.length > 0 ? (
                                <Select value={securityForm.deposit_account_no} onValueChange={handleDepositAccountSelect}>
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue placeholder="Select deposit account" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {memberDepositAccounts.map((acc) => (
                                      <SelectItem key={acc.accountNumber} value={acc.accountNumber}>
                                        <span className="font-mono">{acc.accountNumber}</span>
                                        <span className="ml-2 text-muted-foreground">
                                          {acc.depositTypeLabel} · {acc.schemeName} · {formatCurrency(acc.depositAmount)}
                                          {acc.maturityDate ? ` · Matures ${formatDate(acc.maturityDate)}` : ""}
                                        </span>
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              ) : !loadingDepositAccounts && memberInfo ? (
                                <div className="flex h-8 items-center rounded-md border border-dashed px-3 text-xs text-muted-foreground">
                                  No active deposit accounts found for this member
                                </div>
                              ) : null
                            ) : (
                              <Input className="h-8 text-xs" placeholder="Account or folio number"
                                value={securityForm.deposit_account_no}
                                onChange={(e) => sf("deposit_account_no", e.target.value)} />
                            )}
                          </div>
                        </div>

                        {/* Certificate No — relevant for NSC / KVP / external certificates */}
                        {secTypeId === 12 && (
                          <div className="space-y-1">
                            <Label className="text-xs">Certificate No</Label>
                            <Input className="h-8 text-xs" placeholder="Certificate number"
                              value={securityForm.certificate_no}
                              onChange={(e) => sf("certificate_no", e.target.value)} />
                          </div>
                        )}

                        <div className="space-y-1">
                          <Label className="text-xs">Institution Name *</Label>
                          <Input className="h-8 text-xs"
                            placeholder={secTypeId === 8 ? "Auto-filled from account selection" : "Bank or post office name"}
                            value={securityForm.institution_name}
                            onChange={(e) => sf("institution_name", e.target.value)} />
                        </div>

                        {/* Auto-filled badge when account is pre-populated from dropdown */}
                        {secTypeId === 8 && securityForm.deposit_account_no && (
                          <div className="flex items-center gap-2 rounded-md bg-purple-100 px-3 py-1.5 text-xs text-purple-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            Fields below are auto-filled from the selected account. Adjust lien amount as needed.
                          </div>
                        )}

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Deposit Amount (₹) *</Label>
                            <Input className={`h-8 text-xs ${secTypeId === 8 && securityForm.deposit_account_no ? "bg-muted" : ""}`}
                              type="amount" value={securityForm.deposit_amount}
                              readOnly={secTypeId === 8 && !!securityForm.deposit_account_no}
                              onChange={(e) => { sf("deposit_amount", e.target.value); sf("assessed_value", e.target.value) }} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Deposit Date *</Label>
                            <Input className={`h-8 text-xs ${secTypeId === 8 && securityForm.deposit_account_no ? "bg-muted" : ""}`}
                              type="date" value={securityForm.deposit_date}
                              readOnly={secTypeId === 8 && !!securityForm.deposit_account_no}
                              onChange={(e) => sf("deposit_date", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Interest Rate (%)</Label>
                            <Input className={`h-8 text-xs ${secTypeId === 8 && securityForm.deposit_account_no ? "bg-muted" : ""}`}
                              type="number" step="0.01" value={securityForm.deposit_interest_rate}
                              readOnly={secTypeId === 8 && !!securityForm.deposit_account_no}
                              onChange={(e) => sf("deposit_interest_rate", e.target.value)} />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Maturity Date</Label>
                            <Input className={`h-8 text-xs ${secTypeId === 8 && securityForm.deposit_account_no ? "bg-muted" : ""}`}
                              type="date" value={securityForm.maturity_date}
                              readOnly={secTypeId === 8 && !!securityForm.deposit_account_no}
                              onChange={(e) => sf("maturity_date", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Maturity Amount (₹)</Label>
                            <Input className={`h-8 text-xs ${secTypeId === 8 && securityForm.deposit_account_no ? "bg-muted" : ""}`}
                              type="amount" value={securityForm.maturity_amount}
                              readOnly={secTypeId === 8 && !!securityForm.deposit_account_no}
                              onChange={(e) => sf("maturity_amount", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Lien Amount (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" placeholder="Amount under lien"
                              value={securityForm.lien_amount}
                              onChange={(e) => sf("lien_amount", e.target.value)} />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* ── Insurance Security ─────────────────────────────────── */}
                    {isInsurance && (
                      <div className="rounded-lg border border-orange-200 bg-orange-50/30 p-4 space-y-4">
                        <p className="text-sm font-semibold text-orange-800">Insurance Policy Details</p>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Policy No *</Label>
                            <Input className="h-8 text-xs" placeholder="Policy number" value={securityForm.policy_no} onChange={(e) => sf("policy_no", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Policy Type *</Label>
                            <Select value={securityForm.policy_type} onValueChange={(v) => sf("policy_type", v)}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {["LIFE", "ENDOWMENT", "MONEY_BACK", "ULIP", "GENERAL"].map((t) => <SelectItem key={t} value={t}>{t.replace("_", " ")}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Premium Frequency</Label>
                            <Select value={securityForm.premium_frequency} onValueChange={(v) => sf("premium_frequency", v)}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {["MONTHLY", "QUARTERLY", "HALF_YEARLY", "ANNUAL", "SINGLE"].map((f) => <SelectItem key={f} value={f}>{f.replace("_", " ")}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Insurer Name *</Label>
                            <Input className="h-8 text-xs" placeholder="Insurance company name" value={securityForm.insurer_name} onChange={(e) => sf("insurer_name", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Insured Name</Label>
                            <Input className="h-8 text-xs" placeholder="Name of insured person" value={securityForm.insured_name} onChange={(e) => sf("insured_name", e.target.value)} />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Sum Assured (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" value={securityForm.sum_assured} onChange={(e) => sf("sum_assured", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Surrender Value (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" value={securityForm.surrender_value} onChange={(e) => { sf("surrender_value", e.target.value); sf("assessed_value", e.target.value) }} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Surrender Value Date</Label>
                            <Input className="h-8 text-xs" type="date" value={securityForm.surrender_value_date} onChange={(e) => sf("surrender_value_date", e.target.value)} />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Policy Start Date</Label>
                            <Input className="h-8 text-xs" type="date" value={securityForm.policy_start_date} onChange={(e) => sf("policy_start_date", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Policy Maturity Date</Label>
                            <Input className="h-8 text-xs" type="date" value={securityForm.policy_maturity_date} onChange={(e) => sf("policy_maturity_date", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Premium Amount (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" value={securityForm.premium_amount} onChange={(e) => sf("premium_amount", e.target.value)} />
                          </div>
                        </div>

                        <div className="space-y-2">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" className="h-4 w-4 rounded border-gray-300"
                              checked={securityForm.assignment_done} onChange={(e) => sf("assignment_done", e.target.checked)} />
                            <span className="text-xs font-medium">Assignment of Policy Done</span>
                          </label>
                          {securityForm.assignment_done && (
                            <div className="space-y-1">
                              <Label className="text-xs">Assignee Name</Label>
                              <Input className="h-8 text-xs" placeholder="Assignee / bank name" value={securityForm.assignee_name} onChange={(e) => sf("assignee_name", e.target.value)} />
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ── Personal Surety ────────────────────────────────────── */}
                    {isSurety && (
                      <div className="rounded-lg border border-teal-200 bg-teal-50/30 p-4 space-y-4">
                        <p className="text-sm font-semibold text-teal-800">Personal Surety Details</p>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Surety Membership No *</Label>
                            <div className="flex gap-2">
                              <Input className="h-8 text-xs" placeholder="Enter membership no"
                                value={securityForm.surety_membership_no}
                                onChange={(e) => {
                                  handleSuretyNoChange(e.target.value)
                                  setSuretyError(memberInfo && e.target.value.trim() === memberInfo.membership_no
                                    ? "Applicant cannot stand as their own surety." : "")
                                }}
                                onBlur={() => { if (securityForm.surety_membership_no.trim() && !securityForm.surety_customer_code && !isSuretySearching) handleSuretySearch() }}
                                onKeyDown={(e) => { if (e.key === "Enter") handleSuretySearch() }} />
                              <Button type="button" variant="outline" size="sm" className="h-8 gap-1 bg-transparent text-xs"
                                onClick={() => setSuretySearchOpen(true)} title="Search member">
                                <Search className="h-3 w-3" /> Search
                              </Button>
                            </div>
                            {isSuretySearching && (
                              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                <Loader2 className="h-3 w-3 animate-spin" />Loading member details...
                              </div>
                            )}
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Surety Name</Label>
                            <Input className="h-8 text-xs bg-muted" readOnly placeholder="Auto-filled" value={securityForm.surety_name} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Mobile No</Label>
                            <Input className="h-8 text-xs bg-muted" readOnly placeholder="Auto-filled" value={securityForm.surety_mobile_no} />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Annual Income (₹) *</Label>
                            <Input className="h-8 text-xs" type="amount" min={0} placeholder="Surety's annual income"
                              value={securityForm.surety_annual_income}
                              onChange={(e) => sf("surety_annual_income", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Eligible Security Amount (₹) *</Label>
                            <Input className="h-8 text-xs" type="amount" min={0} placeholder="Amount the surety can guarantee"
                              value={securityForm.surety_eligible_security_amount}
                              onChange={(e) => { sf("surety_eligible_security_amount", e.target.value); sf("assessed_value", e.target.value) }} />
                          </div>
                        </div>

                        {suretyError && <p className="text-xs text-destructive">{suretyError}</p>}
                      </div>
                    )}

                    {/* ── General Security (Machinery / Inventory / Shares etc.) ── */}
                    {isGeneral && (
                      <div className="rounded-lg border border-gray-200 bg-gray-50/30 p-4 space-y-3">
                        <p className="text-sm font-semibold text-gray-700">Security Details</p>
                        <div className="space-y-1">
                          <Label className="text-xs">Description</Label>
                          <Textarea className="text-xs" rows={3} placeholder="Describe the security (e.g. machinery model, inventory list, share certificate details)" value={securityForm.description} onChange={(e) => sf("description", e.target.value)} />
                        </div>
                      </div>
                    )}

                    {/* ── Common fields shown for all security types ──────────── */}
                    {selectedSecurityId && (
                      <>
                        {/* <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1 col-span-2">
                            <Label className="text-xs">Assessed Value (₹)</Label>
                            <Input className="h-8 text-xs" type="amount" placeholder="Current assessed value" value={securityForm.assessed_value} onChange={(e) => sf("assessed_value", e.target.value)} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Valuation Date</Label>
                            <Input className="h-8 text-xs" type="date" value={applicationDate} disabled onChange={(e) => sf("valuation_date", e.target.value)} />
                          </div>
                        </div> */}

                        {!isGeneral && (
                          <div className="space-y-1">
                            <Label className="text-xs">Additional Remarks on Security</Label>
                            <Textarea className="text-xs" rows={2} placeholder="Any additional remarks about this security" value={securityForm.description} onChange={(e) => sf("description", e.target.value)} />
                          </div>
                        )}
                      </>
                    )}

                    <div className="border-t pt-4 space-y-3">
                      <div className="space-y-1">
                        <Label className="text-xs">Remarks</Label>
                        <Textarea className="text-xs" rows={2} placeholder="Any additional remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Action Buttons */}
                <div className="flex justify-end gap-3">
                  <Button variant="outline" onClick={handleReset} className="bg-transparent">Reset</Button>
                  <Button variant="outline" onClick={() => router.push("/loans")} className="bg-transparent">Cancel</Button>
                  <Button
                    onClick={handleSubmit}
                    disabled={!memberInfo || !selectedSchemeId || !applicationDate || !loanAmount || !!schemeAgeError || isSubmitting}
                    className="bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Submitting...</> : "Submit Application"}
                  </Button>
                </div>
              </div>

              {/* ── Right Column ─────────────────────────────────────────────── */}
              <div className="space-y-6">
                {/* Member Summary */}
                <MemberSummaryCard memberInfo={memberInfo} />

                {/* Scheme Details */}
                <LoanSchemeDetailsCard scheme={selectedScheme as LoanSchemeDetails | undefined} />

                {/* EMI Calculator */}
                {/* <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Calculator className="h-5 w-5 text-blue-600" />EMI Calculator
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {isCalculating ? (
                      <div className="flex items-center justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-blue-600" /></div>
                    ) : emiAmount ? (
                      <>
                        <div className="rounded-lg bg-blue-50 p-4 text-center">
                          <p className="text-sm text-muted-foreground">Monthly EMI</p>
                          <p className="text-3xl font-bold text-blue-700">{formatCurrency(emiAmount)}</p>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-lg border p-3 text-center">
                            <p className="text-xs text-muted-foreground">Principal</p>
                            <p className="font-semibold">{formatCurrency(Number(loanAmount))}</p>
                          </div>
                          <div className="rounded-lg border p-3 text-center">
                            <p className="text-xs text-muted-foreground">Total Interest</p>
                            <p className="font-semibold text-amber-600">{formatCurrency(totalInterest || 0)}</p>
                          </div>
                        </div>
                        <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-center">
                          <p className="text-xs text-muted-foreground">Total Payment</p>
                          <p className="text-xl font-bold text-blue-700">{formatCurrency(totalPayment || 0)}</p>
                        </div>
                      </>
                    ) : (
                      <div className="py-8 text-center text-muted-foreground">
                        <Calculator className="mx-auto mb-2 h-10 w-10 opacity-30" />
                        <p className="text-sm">Enter loan amount, tenure, and interest rate to calculate EMI</p>
                      </div>
                    )}
                  </CardContent>
                </Card> */}

                {/* Application Summary for future use*/}
                {/* <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <FileText className="h-5 w-5 text-blue-600" />Application Summary
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {[
                      ["Member", memberInfo?.full_name || "---"],
                      ["Scheme", selectedScheme?.scheme_name || "---"],
                      ["Loan Amount", loanAmount ? formatCurrency(Number(loanAmount)) : "---"],
                      ["Interest Rate", interestRate ? `${interestRate}% p.a.` : "---"],
                      ["Security", selectedSecurityId ? securities.find((s: any) => String(s.security_id) === selectedSecurityId)?.security_name || "---" : "None"],
                    ].map(([label, value], i, arr) => (
                      <div key={label} className={`flex items-center justify-between ${i < arr.length - 1 ? "border-b pb-2" : ""}`}>
                        <span className="text-sm text-muted-foreground">{label}</span>
                        <span className="text-sm font-medium">{value}</span>
                      </div>
                    ))}
                  </CardContent>
                </Card> */}

              </div>
            </div>
          </main>
        </div>
      </div>

      {/* Member Search Dialog */}
      <MemberSearchDialog<MemberInfo>
        open={searchDialogOpen}
        onOpenChange={setSearchDialogOpen}
        onSelect={handleSelectMember}
      />

      {/* Surety Member Search Dialog (Personal Surety) */}
      <MemberSearchDialog<MemberInfo>
        open={suretySearchOpen}
        onOpenChange={setSuretySearchOpen}
        onSelect={handleSelectSurety}
        excludeMembershipNo={memberInfo?.membership_no}
      />

      {/* Success Dialog */}
      <AlertDialog open={successOpen} onOpenChange={setSuccessOpen}>
        <AlertDialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <AlertDialogHeader className="items-center text-center sm:text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100">
              <CheckCircle2 className="h-7 w-7 text-green-600" />
            </div>
            <AlertDialogTitle className="text-xl text-green-700">
              Application Submitted Successfully!
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="w-full space-y-3 text-center">
                <p>Loan application has been created successfully.</p>
                <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3">
                  <p className="text-sm text-muted-foreground">Application Number</p>
                  <p className="break-all text-2xl font-bold text-green-700">{createdApplicationNo}</p>
                </div>
                <p className="text-sm">The application is now pending for sanction approval.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:justify-stretch">
            {/* Plain Button (not AlertDialogAction) so the popup stays open while printing */}
            <Button variant="outline" className="w-full sm:col-span-2" onClick={handlePrintApplicationForm} disabled={isPrinting || !printOpts}>
              {isPrinting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
              Print Application Form
            </Button>
            <AlertDialogAction onClick={() => { setSuccessOpen(false); router.push("/loans") }} className="w-full bg-muted text-foreground hover:bg-muted/80">
              Go to Loans
            </AlertDialogAction>
            <AlertDialogAction onClick={() => { setSuccessOpen(false); router.push(`/loans/sanction?appId=${createdApplicationNo}`) }} className="w-full bg-blue-600 text-white hover:bg-blue-700">
              Proceed to Sanction <ChevronRight className="ml-1 h-4 w-4" />
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Appraiser validation popup (gold security) */}
      <AlertDialog open={!!appraiserPopup} onOpenChange={(open) => !open && setAppraiserPopup(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-amber-700">
              <AlertCircle className="h-5 w-5" />
              {appraiserPopup === "create" ? "No Appraiser Available" : "Appraiser Required"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {appraiserPopup === "create" ? "Please create appraiser." : "Please select appraiser"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {appraiserPopup === "create" ? (
              <>
                <AlertDialogCancel>Close</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => router.push("/settings/management/appraisers")}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Go to Manage Appraisers <ChevronRight className="ml-1 h-4 w-4" />
                </AlertDialogAction>
              </>
            ) : (
              <AlertDialogAction>OK</AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardWrapper>
  )
}
