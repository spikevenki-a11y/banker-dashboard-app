"use client"

import { formatDate } from "@/lib/date-format"
import { useState, useEffect, useCallback } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ArrowLeft, Loader2, CheckCircle2, Wallet, CreditCard, Search, Calendar, IndianRupee, Banknote, Building2, RefreshCw, ChevronRight, AlertCircle, Receipt, FileText, Home } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { APPRAISER_ACCOUNT_TYPES } from "@/lib/appraiser-history"
import { APPRAISER_SHARE_PERCENT, INCOME_SHARE_PERCENT, splitAppraiserCharge } from "@/lib/appraiser-account"
import { APPRAISER_CHARGE_GOLD_ONLY_MESSAGE, appraiserChargeApplies } from "@/lib/appraiser-charge-eligibility"
import { MemberSummaryCard, useMemberSummary } from "@/components/member-summary-card"
import { MemberSearchDialog } from "@/components/member-search-dialog"
import { formatCurrency } from "@/lib/number-format"

type LoanAppraiser = {
  appraiser_id: number
  appraiser_code: string
  appraiser_name: string
  account_number: string | null
  account_type: string | null
  income_account_code: string | null
  income_account_name: string | null
}

// Returns the reason the appraiser cannot receive the charge, or "" when the account is usable
function getAppraiserAccountError(appraiser: LoanAppraiser | undefined) {
  if (!appraiser) return "Select the appraiser to receive the appraiser charge"
  if (!appraiser.account_number || !appraiser.account_type) {
    return `No account is configured for appraiser ${appraiser.appraiser_name}. Update it in Settings > Management > Manage Appraiser Details.`
  }
  if (!APPRAISER_ACCOUNT_TYPES.some((t) => t.value === appraiser.account_type)) {
    return `Account type ${appraiser.account_type} is not supported for appraiser ${appraiser.appraiser_name}. Update it in Settings > Management > Manage Appraiser Details.`
  }
  if (!appraiser.income_account_code) {
    return `No income account is configured for appraiser ${appraiser.appraiser_name}. Update it in Settings > Management > Manage Appraiser Details.`
  }
  return ""
}

type SanctionedLoan = {
  id: string
  loan_application_id: number
  reference_no: string
  membership_no: string
  member_name: string
  mobile_no: string
  aadhaar_no: string
  scheme_name: string
  scheme_id: number
  loan_type: string
  applied_loan_amount: number
  sanctioned_amount: number
  interest_rate: number
  tenure_months: number
  emi_amount: number
  sanction_date: string
  application_status: string
  appraiser_charge_allowed: boolean
  is_gold_security: boolean
  appraiser_charge_code: string | null
  scheme_appraiser_name: string | null
  appraiser_amount_receive_account_number: string | null
}

type PaymentMode = "CASH" | "TRANSFER" | "DEFAULT_TRANSFER"

type MemberSavingsAccount = {
  account_number: string
  available_balance: number
  account_status: string
  scheme_name: string
}

const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  CASH: "CASH",
  TRANSFER: "TRANSFER",
  DEFAULT_TRANSFER: "DEFAULT TRANSFER",
}

export default function LoanDisbursementPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user } = useAuth()

  // URL parameter for pre-selected loan
  // Loan Sanction links with ?loanId=, the Loan Applications list with ?applicationId=
  const preSelectedLoanId = searchParams.get("loanId") || searchParams.get("applicationId")

  // Identity for business date
  const [identity, setIdentity] = useState<{ businessDate?: string } | null>(null)

  // State
  const [sanctionedLoans, setSanctionedLoans] = useState<SanctionedLoan[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [selectedLoan, setSelectedLoan] = useState<SanctionedLoan | null>(null)

  // Member first, then the member's sanctioned loan — same flow as Loan Collection
  const [membershipNo, setMembershipNo] = useState("")
  const [loadedMemberNo, setLoadedMemberNo] = useState("") // member whose loans are listed
  const [isSearchingMember, setIsSearchingMember] = useState(false)
  const [memberError, setMemberError] = useState("")
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)
  const memberLoans = loadedMemberNo
    ? sanctionedLoans.filter((l) => String(l.membership_no ?? "").trim() === loadedMemberNo)
    : []

  // Member Summary card (shared with other modules); the loan's member details show until loaded
  const summaryFallback = selectedLoan ?? memberLoans[0] ?? null
  const summaryMember = useMemberSummary(loadedMemberNo || selectedLoan?.membership_no, summaryFallback ? {
    full_name: summaryFallback.member_name,
    mobile_no: summaryFallback.mobile_no,
    aadhaar_no: summaryFallback.aadhaar_no,
  } : undefined)

  // Disbursement form
  const [disbursementAmount, setDisbursementAmount] = useState("")
  const [disbursementMode, setDisbursementMode] = useState<PaymentMode>("CASH")
  const [narration, setNarration] = useState("")

  // Batch selection for Transfer mode
  const [selectedBatch, setSelectedBatch] = useState<number>(0)
  const [isBatchPopupOpen, setIsBatchPopupOpen] = useState(false)
  const [incompleteBatches, setIncompleteBatches] = useState<any[]>([])

  // Member savings accounts for Default Transfer mode
  const [savingsAccounts, setSavingsAccounts] = useState<MemberSavingsAccount[]>([])
  const [selectedSavingsAccount, setSelectedSavingsAccount] = useState("")
  const [isLoadingSavings, setIsLoadingSavings] = useState(false)
  const [savingsError, setSavingsError] = useState("")

  // Appraiser charge
  const [appraiserCharge, setAppraiserCharge] = useState({
    appraiser_id: "", appraiser_name: "", charge_amount: "", charge_date: "", invoice_no: "", charge_remarks: "", payment_mode: "CASH",
  })
  const [appraisers, setAppraisers] = useState<LoanAppraiser[]>([])
  const ac = (key: string, value: string) => setAppraiserCharge((prev) => ({ ...prev, [key]: value }))

  // Submit state
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showConfirmDialog, setShowConfirmDialog] = useState(false)
  const [successOpen, setSuccessOpen] = useState(false)
  const [successMessage, setSuccessMessage] = useState("")
  const [formError, setFormError] = useState("")

  // Fetch identity
  useEffect(() => {
    fetch("/api/auth/identity", { credentials: "include" })
      .then((r) => r.json())
      .then(setIdentity)
  }, [])

  // Fetch active appraisers (Settings → Management → Manage Appraiser Details)
  useEffect(() => {
    fetch("/api/settings/appraisers?status=ACTIVE", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setAppraisers(data.appraisers || []))
      .catch(() => {/* silent */})
  }, [])

  const selectedAppraiser = appraisers.find((a) => String(a.appraiser_id) === appraiserCharge.appraiser_id)
  // Appraiser charge applies only when the scheme allows it and the loan is secured by Gold
  const appraiserChargeApplicable = !!selectedLoan && appraiserChargeApplies(selectedLoan.appraiser_charge_allowed, selectedLoan.is_gold_security)
  const hasAppraiserCharge = appraiserChargeApplicable && Number(appraiserCharge.charge_amount) > 0
  const appraiserAccountError = hasAppraiserCharge ? getAppraiserAccountError(selectedAppraiser) : ""
  const chargeSplit = hasAppraiserCharge ? splitAppraiserCharge(Number(appraiserCharge.charge_amount)) : null

  // Fetch sanctioned loans
  const fetchSanctionedLoans = useCallback(async () => {
    try {
      setIsLoading(true)
      const res = await fetch("/api/loans/applications?status=SANCTIONED")
      const data = await res.json()

      if (data.error) throw new Error(data.error)

      const formatted = (data.applications || []).map((app: any) => ({
        id: app.loan_application_id?.toString(),
        loan_application_id: app.loan_application_id,
        reference_no: app.reference_no,
        membership_no: app.membership_no,
        member_name: app.member_name || 'N/A',
        mobile_no: app.mobile_no || '',
        aadhaar_no: app.aadhaar_no || '',
        scheme_name: app.scheme_name,
        scheme_id: app.scheme_id,
        loan_type: app.loan_type || 'Term Loan',
        applied_loan_amount: parseFloat(app.applied_loan_amount) || 0,
        sanctioned_amount: parseFloat(app.sanctioned_amount) || 0,
        interest_rate: parseFloat(app.sanctioned_interest_rate) || 0,
        tenure_months: parseInt(app.sanctioned_tenure) || 0,
        emi_amount: parseFloat(app.emi_amount) || 0,
        sanction_date: app.sanction_date,
        application_status: app.application_status,
        appraiser_charge_allowed: app.appraiser_charge_allowed || false,
        is_gold_security: app.is_gold_security === true,
        appraiser_charge_code: app.appraiser_charge_code || null,
        scheme_appraiser_name: app.scheme_appraiser_name || null,
        appraiser_amount_receive_account_number: app.appraiser_amount_receive_account_number || null,
      }))

      setSanctionedLoans(formatted)

      // If pre-selected loan ID, select it
      if (preSelectedLoanId) {
        const loan = formatted.find((l: SanctionedLoan) => l.loan_application_id === parseInt(preSelectedLoanId))
        if (loan) {
          const no = String(loan.membership_no ?? "").trim()
          setMembershipNo(no)
          setLoadedMemberNo(no)
          setMemberError("")
          selectLoanForDisbursement(loan)
        }
      }
    } catch (error: any) {
      console.error("Failed to fetch sanctioned loans:", error)
    } finally {
      setIsLoading(false)
      setRefreshing(false)
    }
  }, [preSelectedLoanId])

  useEffect(() => {
    fetchSanctionedLoans()
  }, [fetchSanctionedLoans])

  // Auto-calculate appraiser charge from slab when disbursement amount changes
  useEffect(() => {
    if (!selectedLoan || !appraiserChargeApplies(selectedLoan.appraiser_charge_allowed, selectedLoan.is_gold_security)) return
    if (!selectedLoan.appraiser_charge_code || !disbursementAmount) return
    const amount = Number(disbursementAmount)
    if (!amount || amount <= 0) return
    fetch(
      `/api/loans/appraiser-charge?loan_amount=${amount}&appraisal_master_id=${selectedLoan.appraiser_charge_code}`,
      { credentials: "include" }
    )
      .then((r) => r.json())
      .then((data) => {
        if (data.charge_amount !== null && data.charge_amount !== undefined) {
          setAppraiserCharge((prev) => ({ ...prev, charge_amount: String(data.charge_amount) }))
        }
      })
      .catch(() => {/* silent */})
  }, [disbursementAmount, selectedLoan])

  // Load member's active savings accounts when Default Transfer is selected
  useEffect(() => {
    setSavingsAccounts([])
    setSelectedSavingsAccount("")
    setSavingsError("")
    if (disbursementMode !== "DEFAULT_TRANSFER" || !selectedLoan?.membership_no) return

    let cancelled = false
    setIsLoadingSavings(true)
    fetch(`/api/savings/by-member?membership_no=${encodeURIComponent(selectedLoan.membership_no)}`, {
      credentials: "include",
    })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return
        if (data.error) throw new Error(data.error)
        const active: MemberSavingsAccount[] = (data.accounts || [])
          .filter((a: any) => String(a.account_status).toUpperCase() === "ACTIVE")
          .map((a: any) => ({
            account_number: String(a.account_number),
            available_balance: Number(a.available_balance) || 0,
            account_status: a.account_status,
            scheme_name: a.scheme_name,
          }))
        setSavingsAccounts(active)
        if (active.length === 1) setSelectedSavingsAccount(active[0].account_number)
        if (active.length === 0) setSavingsError("No active savings account found for this member")
      })
      .catch((err: any) => {
        if (!cancelled) setSavingsError(err.message || "Failed to load savings accounts")
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSavings(false)
      })

    return () => {
      cancelled = true
    }
  }, [disbursementMode, selectedLoan])

  // Select loan for disbursement
  const selectLoanForDisbursement = (loan: SanctionedLoan) => {
    setSelectedLoan(loan)
    setDisbursementAmount(loan.sanctioned_amount.toString())
    setDisbursementMode("CASH")
    setNarration("")
    setSelectedBatch(0)
    setFormError("")
    setAppraiserCharge({
      appraiser_id: "", appraiser_name: loan.scheme_appraiser_name || "",
      charge_amount: "", charge_date: "", invoice_no: "", charge_remarks: "", payment_mode: "CASH",
    })

    // Preselect the appraiser recorded on the loan's gold security (gold loans only)
    if (appraiserChargeApplies(loan.appraiser_charge_allowed, loan.is_gold_security)) {
      fetch(`/api/loans/disbursement?loan_application_id=${loan.loan_application_id}`, { credentials: "include" })
        .then((r) => r.json())
        .then((data) => {
          if (data.appraiser_id) setAppraiserCharge((prev) => ({ ...prev, appraiser_id: String(data.appraiser_id) }))
        })
        .catch(() => {/* silent */})
    }
  }

  // Load incomplete batches for transfer mode
  const loadIncompleteBatches = async () => {
    setIsBatchPopupOpen(true)
    try {
      const res = await fetch("/api/fas/incomplete-batches", {
        method: "GET",
        credentials: "include",
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to load batches")
      setIncompleteBatches(data.data || [])
    } catch (err: any) {
      console.error("Load incomplete batches error:", err)
      setIncompleteBatches([])
    }
  }

  // Inline validation for the Disbursement Amount field
  const getAmountError = (): string => {
    if (!selectedLoan || disbursementAmount.trim() === "") return ""
    const amount = parseFloat(disbursementAmount)
    if (isNaN(amount)) return "Please enter a valid disbursement amount"
    if (amount < 0) return "Disbursement amount cannot be negative"
    if (amount === 0) return "Disbursement amount must be greater than zero"
    if (amount > selectedLoan.sanctioned_amount) {
      return `Disbursement amount cannot exceed sanctioned amount (${formatCurrency(selectedLoan.sanctioned_amount)})`
    }
    return ""
  }
  const amountError = getAmountError()

  // Validate form
  const validateForm = (): boolean => {
    setFormError("")

    if (!selectedLoan) {
      setFormError("Please select a loan to disburse")
      return false
    }

    const amount = parseFloat(disbursementAmount)
    if (isNaN(amount) || amount <= 0) {
      setFormError("Please enter a valid disbursement amount")
      return false
    }

    if (amount > selectedLoan.sanctioned_amount) {
      setFormError("Disbursement amount cannot exceed sanctioned amount")
      return false
    }

    if (!disbursementMode) {
      setFormError("Please select a payment mode")
      return false
    }

    if (disbursementMode === "DEFAULT_TRANSFER" && !selectedSavingsAccount) {
      setFormError(savingsError || "Please select a savings account for Default Transfer")
      return false
    }

    if (appraiserAccountError) {
      setFormError(appraiserAccountError)
      return false
    }

    return true
  }

  // Process disbursement
  const processDisbursement = async () => {
    if (!validateForm()) return

    setIsSubmitting(true)
    setFormError("")

    try {
      const res = await fetch("/api/loans/disbursement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loan_application_id: selectedLoan!.loan_application_id,
          disbursement_amount: parseFloat(disbursementAmount),
          disbursement_mode: disbursementMode,
          narration: narration || "Loan Disbursement",
          selectedBatch: selectedBatch,
          savings_account_no: disbursementMode === "DEFAULT_TRANSFER" ? selectedSavingsAccount : null,
          appraiser_charge: hasAppraiserCharge ? {
            appraiser_id: Number(appraiserCharge.appraiser_id),
            appraiser_name: selectedAppraiser?.appraiser_name || null,
            charge_amount: Number(appraiserCharge.charge_amount),
            charge_date: appraiserCharge.charge_date || null,
            invoice_no: appraiserCharge.invoice_no || null,
            charge_remarks: appraiserCharge.charge_remarks || null,
            payment_mode: appraiserCharge.payment_mode,
          } : null,
        })
      })

      const data = await res.json()

      if (data.error) throw new Error(data.error)

      setSuccessMessage(
        `Loan disbursed successfully!\n\n` +
        `Account No : ${data.loan_account_no}\n` +
        `Amount: ${formatCurrency(parseFloat(disbursementAmount))}\n` +
        (data.savings_account_no
          ? `Credited to Savings A/c: ${data.savings_account_no}\nBatch ID: ${data.batch_id}\n`
          : "") +
        (data.batch_open
          ? `Posted to GL Batch ${data.batch_id}. Post the credit entry to complete this batch.\n`
          : "") +
        (data.appraiser_charge_split
          ? `Appraiser charge ${formatCurrency(data.appraiser_charge_split.total)}:\n` +
            `  ${APPRAISER_SHARE_PERCENT}% ${formatCurrency(data.appraiser_charge_split.appraiser_share)} → Appraiser A/c ${data.appraiser_account_no}\n` +
            `  ${INCOME_SHARE_PERCENT}% ${formatCurrency(data.appraiser_charge_split.income_share)} → Income A/c ${data.appraiser_charge_split.income_account_code}\n`
          : "") +
        // `Monthly EMI: ${formatCurrency(data.emi_amount)}\n` +
        // `Total EMIs: ${data.total_installments}\n` +
        `Voucher No: ${data.voucher_no}`
      )
      setSuccessOpen(true)
      setShowConfirmDialog(false)
      setSelectedLoan(null)
      fetchSanctionedLoans()

    } catch (error: any) {
      setFormError(error.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  // Load a member: check the membership number, then list their sanctioned loans
  // (one loan → selected straight away)
  const searchMember = async (memberNoOverride?: string) => {
    const no = (memberNoOverride ?? membershipNo).trim()
    if (!no) {
      setMemberError("Please enter membership number")
      return
    }
    setIsSearchingMember(true)
    setMemberError("")
    setLoadedMemberNo("")
    handleReset()
    try {
      const res = await fetch("/api/savings/member-lookup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membership_no: no }),
      })
      if (res.status === 401) {
        router.push("/login")
        return
      }
      const data = res.ok ? await res.json().catch(() => null) : null
      const loans = sanctionedLoans.filter((l) => String(l.membership_no ?? "").trim() === no)
      if (!data?.found && loans.length === 0) {
        setMemberError("No member found with this membership number")
        return
      }
      setLoadedMemberNo(no)
      if (loans.length === 1) selectLoanForDisbursement(loans[0])
      else if (loans.length === 0 && !isLoading) setMemberError("No sanctioned loans pending disbursement for this member")
    } catch {
      setMemberError("Failed to load member details. Please try again.")
    } finally {
      setIsSearchingMember(false)
    }
  }

  // Load the member when the user leaves the Membership Number field
  // (skipped when empty, already loading, or that member is already shown)
  const handleMembershipBlur = () => {
    const no = membershipNo.trim()
    if (!no || isSearchingMember || no === loadedMemberNo) return
    searchMember(no)
  }

  // Refresh
  const handleRefresh = () => {
    setRefreshing(true)
    fetchSanctionedLoans()
  }

  // Reset form
  const handleReset = () => {
    setSelectedLoan(null)
    setDisbursementAmount("")
    setDisbursementMode("CASH")
    setNarration("")
    setSelectedBatch(0)
    setFormError("")
    setAppraiserCharge({ appraiser_id: "", appraiser_name: "", charge_amount: "", charge_date: "", invoice_no: "", charge_remarks: "", payment_mode: "CASH" })
  }

  return (
    <DashboardWrapper>
      <div className="flex flex-col gap-6 p-4 md:p-6">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push("/loans")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Loan Disbursement</h1>
            <p className="text-sm text-muted-foreground">Enter the membership number, select the sanctioned loan and disburse it</p>
          </div>
          <Button variant="outline" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {formError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Left: membership number → sanctioned loan → disbursement (same layout as Loan Collection) */}
          <div className="space-y-6 lg:col-span-2">
            {/* Member Information */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Member Information</CardTitle>
                <CardDescription>Search for the member by membership number</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="membership-no">Membership Number *</Label>
                  <div className="flex gap-2">
                    <Input
                      id="membership-no"
                      placeholder="Enter membership number"
                      value={membershipNo}
                      onChange={(e) => setMembershipNo(e.target.value)}
                      onBlur={handleMembershipBlur}
                      onKeyDown={(e) => e.key === "Enter" && searchMember()}
                      className="flex-1"
                      autoFocus={!preSelectedLoanId}
                    />
                    <Button
                      variant="outline"
                      onClick={() => setSearchDialogOpen(true)}
                      disabled={isSearchingMember}
                      className="gap-2 bg-transparent"
                    >
                      <Search className="h-4 w-4" /> Search
                    </Button>
                  </div>
                  {isSearchingMember && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Loading member details...
                    </div>
                  )}
                  {memberError && <p className="text-sm text-red-500">{memberError}</p>}
                </div>
              </CardContent>
            </Card>

            {/* Member's sanctioned loans */}
            {loadedMemberNo && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CreditCard className="h-5 w-5" />
                    Sanctioned Loans
                  </CardTitle>
                  <CardDescription>Select the sanctioned loan to disburse</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {isLoading ? (
                    <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading sanctioned loans...
                    </div>
                  ) : memberLoans.length === 0 ? (
                    <div className="flex flex-col items-center py-6 text-center">
                      <Wallet className="h-10 w-10 text-muted-foreground/40" />
                      <p className="mt-2 text-sm text-muted-foreground">No sanctioned loans pending disbursement for this member</p>
                    </div>
                  ) : (
                    <>
                      <Label htmlFor="sanctioned-loan-select">Sanctioned Loan ({memberLoans.length} found)</Label>
                      <Select
                        value={selectedLoan?.id ?? ""}
                        onValueChange={(id) => {
                          const loan = memberLoans.find((l) => l.id === id)
                          if (loan && id !== selectedLoan?.id) selectLoanForDisbursement(loan)
                        }}
                      >
                        <SelectTrigger id="sanctioned-loan-select" className="h-auto min-h-10 w-full py-2 text-left">
                          <SelectValue placeholder="Select a sanctioned loan" />
                        </SelectTrigger>
                        <SelectContent>
                          {memberLoans.map((loan) => (
                            <SelectItem key={loan.id} value={loan.id}>
                              <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-sm font-medium">Ref {loan.reference_no}</span>
                                  <Badge className="bg-amber-100 text-amber-700">{loan.application_status || "SANCTIONED"}</Badge>
                                </div>
                                <span className="truncate text-xs text-muted-foreground">
                                  {loan.scheme_name} · Sanctioned {formatCurrency(loan.sanctioned_amount)}
                                  {loan.sanction_date ? ` · ${formatDate(loan.sanction_date)}` : ""}
                                </span>
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Disbursement — once a loan is selected */}
            {!selectedLoan ? (
              loadedMemberNo && memberLoans.length > 1 ? (
                <Card>
                  <CardContent className="flex h-48 flex-col items-center justify-center text-center">
                    <Banknote className="h-12 w-12 text-muted-foreground/30" />
                    <h3 className="mt-3 text-base font-medium text-foreground">Select a Loan</h3>
                    <p className="mt-1 text-sm text-muted-foreground">Choose one of the member&apos;s sanctioned loans to proceed with disbursement</p>
                  </CardContent>
                </Card>
              ) : null
            ) : (
              <div className="space-y-4">

                {/* Loan Details Card */}
                <Card>
                  <CardHeader className="pb-3">
                    {/* Member name, photo & signature are in the Member Summary card above */}
                    <CardTitle className="flex items-center gap-2 text-xl">
                      <FileText className="h-5 w-5 text-primary" />
                      Loan Details
                    </CardTitle>
                    <CardDescription className="mt-1">
                      Reference: {selectedLoan.reference_no} | Membership: {selectedLoan.membership_no}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {/* Loan scheme (member details are in the Member Summary card) */}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="rounded-lg border p-3 bg-muted/30">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Building2 className="h-3 w-3" />
                          Scheme
                        </div>
                        <p className="mt-1 font-medium">{selectedLoan.scheme_name}</p>
                      </div>
                      <div className="rounded-lg border p-3 bg-muted/30">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <FileText className="h-3 w-3" />
                          Loan Type
                        </div>
                        <p className="mt-1 font-medium">{selectedLoan.loan_type}</p>
                      </div>
                    </div>

                    {/* Loan Details */}
                    <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-lg border-2 border-teal-200 p-3 bg-teal-50 dark:border-teal-900 dark:bg-teal-950/20">
                        <p className="text-xs text-muted-foreground">Sanctioned Amount</p>
                        <p className="mt-1 text-xl font-bold text-teal-700 dark:text-teal-400">{formatCurrency(selectedLoan.sanctioned_amount)}</p>
                      </div>
                      <div className="rounded-lg border p-3 bg-muted/30">
                        <p className="text-xs text-muted-foreground">Interest Rate</p>
                        <p className="mt-1 text-lg font-semibold">{selectedLoan.interest_rate}% p.a.</p>
                      </div>
                      <div className="rounded-lg border p-3 bg-muted/30">
                        <p className="text-xs text-muted-foreground">Tenure</p>
                        <p className="mt-1 text-lg font-semibold">{selectedLoan.tenure_months} months</p>
                      </div>
                      {/* <div className="rounded-lg border-2 border-primary/20 p-3 bg-primary/5">
                        <p className="text-xs text-muted-foreground">Monthly EMI</p>
                        <p className="mt-1 text-xl font-bold text-primary">{formatCurrency(selectedLoan.emi_amount)}</p>
                      </div> */}
                    </div>

                    {/* Applied vs Sanctioned */}
                    {selectedLoan.applied_loan_amount !== selectedLoan.sanctioned_amount && (
                      <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20 p-3">
                        <p className="text-xs text-amber-700 dark:text-amber-400">
                          Applied Amount: {formatCurrency(selectedLoan.applied_loan_amount)} | 
                          Sanctioned: {formatCurrency(selectedLoan.sanctioned_amount)}
                        </p>
                      </div>
                    )}

                    {selectedLoan.sanction_date && (
                      <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
                        <Calendar className="h-4 w-4" />
                        Sanctioned on: {formatDate(selectedLoan.sanction_date)}
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Disbursement Form Card */}
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Receipt className="h-4 w-4 text-primary" />
                      Disbursement Details
                    </CardTitle>
                    <CardDescription>Enter the disbursement information</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid gap-4">
                      {/* Row 1: Transaction Date */}
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label>Transaction Type</Label>
                          <div className="rounded-md border border-input bg-muted/50 px-3 py-2 text-sm">
                            Loan Disbursement
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label>Transaction Date</Label>
                          <div className="rounded-md border border-input bg-muted/50 px-3 py-2 text-sm">
                            {formatDate(identity?.businessDate, "Loading...")}
                          </div>
                        </div>
                      </div>

                      {/* Row 2: Amount and Mode */}
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="disbursement-amount">Disbursement Amount *</Label>
                          <div className="relative">
                            <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              id="disbursement-amount"
                              type="amount"
                              placeholder="Enter amount"
                              min="0"
                              max={selectedLoan.sanctioned_amount}
                              value={disbursementAmount}
                              onChange={(e) => setDisbursementAmount(e.target.value)}
                              aria-invalid={!!amountError}
                              className={`pl-9 ${amountError ? "border-red-500 focus-visible:ring-red-500" : ""}`}
                            />
                          </div>
                          {amountError ? (
                            <p className="text-xs text-red-500">{amountError}</p>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              Max: {formatCurrency(selectedLoan.sanctioned_amount)}
                            </p>
                          )}
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="payment-mode">Payment Mode *</Label>
                          <Select 
                            value={disbursementMode} 
                            onValueChange={(v) => setDisbursementMode(v as PaymentMode)}
                          >
                            <SelectTrigger id="payment-mode">
                              <SelectValue placeholder="Select mode" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="CASH">
                                <div className="flex items-center gap-2">
                                  <Banknote className="h-4 w-4" />
                                  Cash
                                </div>
                              </SelectItem>
                              <SelectItem value="TRANSFER">
                                <div className="flex items-center gap-2">
                                  <Building2 className="h-4 w-4" />
                                  Bank Transfer
                                </div>
                              </SelectItem>
                              <SelectItem value="DEFAULT_TRANSFER">
                                <div className="flex items-center gap-2">
                                  <Wallet className="h-4 w-4" />
                                  Default Transfer
                                </div>
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {/* Conditional: GL Batch for Transfer */}
                      {disbursementMode === "TRANSFER" && (
                        <div className="space-y-2">
                          <Label>GL Batch ID</Label>
                          <div className="flex gap-2">
                            <Input
                              value={selectedBatch && selectedBatch !== 0 ? String(selectedBatch) : "New Batch"}
                              readOnly
                              placeholder="Select or create batch"
                              className="flex-1"
                            />
                            <Button type="button" variant="outline" onClick={loadIncompleteBatches}>
                              Select Batch
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* Conditional: Destination savings account for Default Transfer */}
                      {disbursementMode === "DEFAULT_TRANSFER" && (
                        <div className="space-y-2">
                          <Label htmlFor="savings-account">Credit to Savings Account *</Label>
                          {isLoadingSavings ? (
                            <div className="flex items-center gap-2 rounded-md border border-input bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Loading savings accounts...
                            </div>
                          ) : savingsAccounts.length > 1 ? (
                            <Select value={selectedSavingsAccount} onValueChange={setSelectedSavingsAccount}>
                              <SelectTrigger id="savings-account">
                                <SelectValue placeholder="Select savings account" />
                              </SelectTrigger>
                              <SelectContent>
                                {savingsAccounts.map((a) => (
                                  <SelectItem key={a.account_number} value={a.account_number}>
                                    {a.account_number} - {a.scheme_name} ({formatCurrency(a.available_balance)})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : savingsAccounts.length === 1 ? (
                            <div className="rounded-md border border-input bg-muted/50 px-3 py-2 text-sm">
                              {savingsAccounts[0].account_number} - {savingsAccounts[0].scheme_name} ({formatCurrency(savingsAccounts[0].available_balance)})
                            </div>
                          ) : null}
                          {savingsError ? (
                            <p className="text-xs text-red-500">{savingsError}</p>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              Amount will be credited to the member&apos;s savings account under a new GL batch.
                            </p>
                          )}
                        </div>
                      )}

                      {/* Narration */}
                      <div className="space-y-2">
                        <Label htmlFor="narration">Narration</Label>
                        <Textarea
                          id="narration"
                          placeholder="Enter narration or remarks"
                          value={narration}
                          onChange={(e) => setNarration(e.target.value)}
                          rows={2}
                        />
                      </div>

                      {/* Summary */}
                      <div className="rounded-lg border-2 border-teal-200 bg-teal-50 dark:border-teal-900 dark:bg-teal-950/20 p-4">
                        <h4 className="text-sm font-medium mb-3 text-teal-700 dark:text-teal-400">
                          Disbursement Summary
                        </h4>
                        <div className="grid gap-2 sm:grid-cols-3">
                          <div>
                            <p className="text-xs text-muted-foreground">Disbursement Amount</p>
                            <p className="text-lg font-bold text-teal-700 dark:text-teal-400">
                              {formatCurrency(parseFloat(disbursementAmount) || 0)}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Payment Mode</p>
                            <p className="text-lg font-semibold">{PAYMENT_MODE_LABELS[disbursementMode]}</p>
                          </div>
                          {/* <div>
                            <p className="text-xs text-muted-foreground">Monthly EMI</p>
                            <p className="text-lg font-semibold">{formatCurrency(selectedLoan.emi_amount)}</p>
                          </div> */}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Appraiser Charge Details — Gold security loans only */}
                {selectedLoan.appraiser_charge_allowed && !selectedLoan.is_gold_security && (
                  <Alert>
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                      {APPRAISER_CHARGE_GOLD_ONLY_MESSAGE}. This loan has no Gold security, so no appraiser charge is collected.
                    </AlertDescription>
                  </Alert>
                )}
                {appraiserChargeApplicable && (
                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Receipt className="h-4 w-4 text-orange-500" />
                        Appraiser Charge Details
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {selectedAppraiser?.account_number && !getAppraiserAccountError(selectedAppraiser) && (
                        <div className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                          Charge credited to appraiser account:{" "}
                          <span className="font-semibold text-foreground">
                            {selectedAppraiser.account_number}
                          </span>{" "}
                          ({APPRAISER_ACCOUNT_TYPES.find((t) => t.value === selectedAppraiser.account_type)?.label})
                          {selectedAppraiser.income_account_code && (
                            <>
                              {" · "}Income account:{" "}
                              <span className="font-semibold text-foreground">
                                {selectedAppraiser.income_account_code}
                              </span>
                              {selectedAppraiser.income_account_name && ` (${selectedAppraiser.income_account_name})`}
                            </>
                          )}
                        </div>
                      )}
                      {chargeSplit && !appraiserAccountError && chargeSplit.total > 0 && (
                        <div className="rounded-md border text-sm">
                          <div className="grid grid-cols-3 gap-2 border-b bg-muted/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                            <span>Account</span>
                            <span className="text-right">Share</span>
                            <span className="text-right">Amount</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 px-3 py-1.5">
                            <span>Appraiser Account</span>
                            <span className="text-right">{APPRAISER_SHARE_PERCENT}%</span>
                            <span className="text-right font-mono">{formatCurrency(chargeSplit.appraiserShare)}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 px-3 py-1.5">
                            <span>Income Account</span>
                            <span className="text-right">{INCOME_SHARE_PERCENT}%</span>
                            <span className="text-right font-mono">{formatCurrency(chargeSplit.incomeShare)}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 border-t px-3 py-1.5 font-medium">
                            <span>Total Charge</span>
                            <span className="text-right">100%</span>
                            <span className="text-right font-mono">{formatCurrency(chargeSplit.total)}</span>
                          </div>
                        </div>
                      )}
                      {appraiserAccountError && (
                        <Alert variant="destructive">
                          <AlertCircle className="h-4 w-4" />
                          <AlertDescription>{appraiserAccountError}</AlertDescription>
                        </Alert>
                      )}

                      {/* Payment Mode */}
                      <div className="space-y-2">
                        <Label>Payment Mode</Label>
                        <Select value={appraiserCharge.payment_mode} onValueChange={(v) => ac("payment_mode", v)}>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="CASH">
                              <div className="flex items-center gap-2"><Banknote className="h-4 w-4" />Cash</div>
                            </SelectItem>
                            <SelectItem value="ADJUST_WITH_LOAN">
                              <div className="flex items-center gap-2"><CreditCard className="h-4 w-4" />Adjust with Loan</div>
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">
                          {appraiserCharge.payment_mode === "CASH"
                            ? "A separate cash voucher will be created for this charge."
                            : "Charge is deducted from disbursement; member receives net amount."}
                        </p>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label>Appraiser</Label>
                          <Select value={appraiserCharge.appraiser_id} onValueChange={(v) => ac("appraiser_id", v)}>
                            <SelectTrigger>
                              <SelectValue placeholder={appraisers.length ? "Select appraiser" : "No active appraisers"} />
                            </SelectTrigger>
                            <SelectContent>
                              {appraisers.map((a) => (
                                <SelectItem key={a.appraiser_id} value={String(a.appraiser_id)}>
                                  {a.appraiser_code} - {a.appraiser_name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label className="flex items-center gap-1">
                            Charge Amount (₹)
                            {appraiserCharge.charge_amount && (
                              <span className="text-[10px] font-normal text-teal-600">(slab auto-calculated)</span>
                            )}
                          </Label>
                          <Input
                            type="amount"
                            placeholder="0.00"
                            value={appraiserCharge.charge_amount}
                            onChange={(e) => ac("charge_amount", e.target.value)}
                          />
                        </div>
                        {/* <div className="space-y-2">
                          <Label>Invoice / Receipt No</Label>
                          <Input
                            placeholder="Enter invoice or receipt number"
                            value={appraiserCharge.invoice_no}
                            onChange={(e) => ac("invoice_no", e.target.value)}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Remarks</Label>
                          <Input
                            placeholder="Optional remarks"
                            value={appraiserCharge.charge_remarks}
                            onChange={(e) => ac("charge_remarks", e.target.value)}
                          />
                        </div> */}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Footer Actions */}
                <div className="flex items-center justify-end gap-3 pb-6">
                  <Button variant="outline" onClick={handleReset}>
                    Cancel
                  </Button>
                  <Button 
                    className="bg-teal-600 hover:bg-teal-700"
                    onClick={() => {
                      if (validateForm()) {
                        setShowConfirmDialog(true)
                      }
                    }}
                    disabled={
                      !disbursementAmount ||
                      parseFloat(disbursementAmount) <= 0 ||
                      !!amountError ||
                      (disbursementMode === "DEFAULT_TRANSFER" && (isLoadingSavings || !selectedSavingsAccount)) ||
                      !!appraiserAccountError
                    }
                  >
                    <Wallet className="mr-2 h-4 w-4" />
                    Disburse Loan
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Member Summary (shared with Loan Collection / New Loan Application) */}
          <div className="space-y-6">
            <MemberSummaryCard memberInfo={summaryMember} />
          </div>
        </div>

        {/* Member Search Dialog (shared with Loan Collection / Loan Apply / Savings) */}
        <MemberSearchDialog
          open={searchDialogOpen}
          onOpenChange={setSearchDialogOpen}
          onSelect={(member) => {
            setSearchDialogOpen(false)
            setMembershipNo(String(member.membership_no))
            searchMember(String(member.membership_no))
          }}
        />

        {/* Batch Selection Dialog */}
        <Dialog open={isBatchPopupOpen} onOpenChange={setIsBatchPopupOpen}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>Select GL Batch</DialogTitle>
              <DialogDescription>Choose an incomplete batch or create a new one</DialogDescription>
            </DialogHeader>
            <div className="flex justify-between pt-4">
              <Button
                variant="secondary"
                onClick={() => {
                  setSelectedBatch(0)
                  setIsBatchPopupOpen(false)
                }}
              >
                + Create New Batch
              </Button>
              <Button variant="outline" onClick={() => setIsBatchPopupOpen(false)}>
                Cancel
              </Button>
            </div>
            {incompleteBatches.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Batch ID</TableHead>
                    <TableHead>Debit</TableHead>
                    <TableHead>Credit</TableHead>
                    <TableHead>Difference</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {incompleteBatches.map((b) => (
                    <TableRow key={b.batch_id}>
                      <TableCell>{b.batch_id}</TableCell>
                      <TableCell>{b.total_debit}</TableCell>
                      <TableCell>{b.total_credit}</TableCell>
                      <TableCell className="text-red-600">{b.difference}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedBatch(b.batch_id)
                            setIsBatchPopupOpen(false)
                          }}
                        >
                          Select
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <div className="flex h-32 items-center justify-center text-muted-foreground">
                No incomplete batches found
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Confirm Disbursement Dialog */}
        <Dialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog} className="">
          <DialogContent className="w-[calc(100%-2rem)] !max-w-[600px]">
            <DialogHeader>
              <DialogTitle>Confirm Loan Disbursement</DialogTitle>
              <DialogDescription>
                Please review the disbursement details before confirming.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-4">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Member:</span>
                <span className="font-medium">{selectedLoan?.member_name}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Reference:</span>
                <span className="font-mono">{selectedLoan?.reference_no}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Sanctioned Amount:</span>
                <span>{formatCurrency(selectedLoan?.sanctioned_amount || 0)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Disbursement Amount:</span>
                <span className="font-bold text-teal-600">{formatCurrency(parseFloat(disbursementAmount) || 0)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Payment Mode:</span>
                <span>{PAYMENT_MODE_LABELS[disbursementMode]}</span>
              </div>
              {disbursementMode === "DEFAULT_TRANSFER" && selectedSavingsAccount && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Credit to Savings A/c:</span>
                  <span className="font-mono">{selectedSavingsAccount}</span>
                </div>
              )}
              {/* <div className="flex justify-between text-sm border-t pt-2">
                <span className="font-semibold">Monthly EMI:</span>
                <span className="font-bold text-primary">{formatCurrency(selectedLoan?.emi_amount || 0)}</span>
              </div> */}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowConfirmDialog(false)}>
                Cancel
              </Button>
              <Button 
                className="bg-teal-600 hover:bg-teal-700"
                onClick={processDisbursement}
                disabled={isSubmitting || !!amountError}
              >
                {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Confirm Disbursement
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Success Dialog */}
        <AlertDialog open={successOpen} onOpenChange={setSuccessOpen}>
          <AlertDialogContent>
            <button
              type="button"
              onClick={() => {
                setSuccessOpen(false)
                router.push("/dashboard")
              }}
              className="ring-offset-background focus:ring-ring absolute top-4 right-4 inline-flex items-center gap-1.5 rounded-md border border-input bg-transparent px-2.5 py-1.5 text-xs font-medium text-foreground opacity-80 transition-opacity hover:bg-accent hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden"
            >
              <Home className="h-3.5 w-3.5" />
              Home
            </button>
            <AlertDialogHeader className="pr-24">
              <AlertDialogTitle className="flex items-center gap-2 text-teal-600">
                <CheckCircle2 className="h-5 w-5" />
                Disbursement Successful
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div>
                  <span className="whitespace-pre-line block">{successMessage}</span>
                  <span className="block mt-3 text-muted-foreground">
                    The loan has been successfully disbursed.
                  </span>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex-col gap-2 sm:flex-row">
              <AlertDialogAction 
                onClick={() => setSuccessOpen(false)}
                className="bg-muted text-foreground hover:bg-muted/80"
              >
                Disburse More
              </AlertDialogAction>
              <AlertDialogAction
                onClick={() => {
                  setSuccessOpen(false)
                  router.push("/loans")
                }}
                className="bg-teal-600 hover:bg-teal-700 text-white"
              >
                Go to Loans Dashboard
                <ChevronRight className="ml-1 h-4 w-4" />
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </DashboardWrapper>
  )
}
