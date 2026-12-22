"use client"

import { formatDate as formatDisplayDate } from "@/lib/date-format"
import { useState, useEffect, useRef, Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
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
import {
  ArrowLeft,
  Search,
  Loader2,
  CheckCircle2,
  User,
  CreditCard,
  Banknote,
  History,
  X,
  CalendarClock,
} from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Progress } from "@/components/ui/progress"
import { MemberSearchDialog } from "@/components/member-search-dialog"
import { MemberSummaryCard, type MemberSummaryInfo } from "@/components/member-summary-card"
import { formatCurrency } from "@/lib/number-format"
import { sum, toPaise, toRupees } from "@/lib/money"
import { voucherVerification, VOUCHER_VERIFICATION_LABEL, type VoucherVerification } from "@/lib/voucher-verification"
import {
  allocateCollection,
  collectionBasis,
  collectionSummary,
  defaultCollection,
  isYmd,
  splitCollection,
  type CollectionSplit,
  type InstallmentDues,
  type InstallmentStatus,
  type LoanDues,
} from "@/lib/loan-collection-dues"
import { InstallmentStatusBadge } from "@/components/installment-status-badge"
import { GenerateRepaymentDialog, type GenerateRepaymentResult } from "./_components/generate-repayment-dialog"

type LoanAccountInfo = {
  loan_account_no: string
  reference_no: string
  membership_no: string
  member_name: string
  mobile_no: string
  loan_type: string
  scheme_name: string
  sanctioned_amount: number
  interest_rate: number
  emi_amount: number
  outstanding_balance: number
  paid_installments: number
  total_installments: number
  overdue_installments: number
  application_status: string
}

type MemberInfo = {
  membership_no: string | number
  full_name: string
  father_name?: string
  mobile_no?: string
  aadhaar_no?: string
  member_type?: string
  status?: string
  membership_class?: string
  ledger_folio_number?: string
  religion?: string | null
  // Loads the member's photo & signature on the Member Summary card
  customer_code?: string
}

type EMISchedule = {
  schedule_id: number
  installment_no: number
  due_date: string
  total_installment: number
  principal_amount: number
  interest_amount: number
  balance_principal: number
  payment_status: string
  /** status on the business date (GET /api/loans/repayment) */
  installment_status?: InstallmentStatus
  /** principal + interest + penal paid by verified collections */
  paid_amount?: number
  /** principal + interest + penal still due as on the business date */
  balance_due?: number
}

type Transaction = {
  id: string
  transaction_date: string
  voucher_no: number
  transaction_type: string
  debit_amount: number
  credit_principal_amount: number
  credit_interest_amount: number
  credit_penal_interest_amount?: number
  balance_after_transaction: number
  remarks: string
  /** gl_batches.status of the transaction's voucher (null when no voucher was found) */
  voucher_status?: string | null
}

// Verification status badge, and the highlight for rows not yet verified
const VERIFICATION_BADGE: Record<VoucherVerification, string> = {
  VERIFIED: "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300",
  NOT_VERIFIED: "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
  REJECTED: "border-red-300 bg-red-100 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300",
  NO_VOUCHER: "border-muted-foreground/30 text-muted-foreground",
}
const VERIFICATION_ROW: Partial<Record<VoucherVerification, string>> = {
  NOT_VERIFIED: "bg-amber-50 hover:bg-amber-100/70 dark:bg-amber-950/20 dark:hover:bg-amber-950/30",
  REJECTED: "bg-red-50 hover:bg-red-100/70 dark:bg-red-950/20 dark:hover:bg-red-950/30",
}

// Number inputs on this screen: no spinner buttons, and no stepping with the
// arrow keys or mouse wheel — values are typed in only
const NO_SPINNER_CLASS =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
const noStepProps = {
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault()
  },
  onWheel: (e: React.WheelEvent<HTMLInputElement>) => e.currentTarget.blur(),
}

function formatDate(d: string) {
  if (!d) return "---"
  return formatDisplayDate(d)
}

// Rupee total to 2 decimals without float noise (0.1 + 0.2 → "0.30")
const roundTotal = (n: number) => (Math.round(n * 100) / 100).toFixed(2)

function LoanCollectionContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const applicationId = searchParams.get("applicationId")

  // Member lookup → member's loan accounts → selected account
  const [membershipNo, setMembershipNo] = useState("")
  const [memberInfo, setMemberInfo] = useState<MemberInfo | null>(null)
  const [memberLoans, setMemberLoans] = useState<any[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)
  const [accountInfo, setAccountInfo] = useState<LoanAccountInfo | null>(null)
  const [searchError, setSearchError] = useState("")

  // EMI Schedule & History
  const [emiSchedule, setEmiSchedule] = useState<EMISchedule[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loanSummary, setLoanSummary] = useState<any>(null)
  const [isLoadingDetails, setIsLoadingDetails] = useState(false)

  // Collection form
  const [amount, setAmount] = useState("")
  const [principalAmount, setPrincipalAmount] = useState("")
  const [interestAmount, setInterestAmount] = useState("")
  const [penalAmount, setPenalAmount] = useState("")
  const [paymentMode, setPaymentMode] = useState<"CASH" | "TRANSFER">("CASH")
  const [narration, setNarration] = useState("")
  const [selectedInstallments, setSelectedInstallments] = useState<number[]>([])

  // Interest / penal interest due, worked out by the server from the repayment
  // schedule as on the collection date (lib/loan-collection-dues)
  const [dues, setDues] = useState<LoanDues | null>(null)
  const [businessDate, setBusinessDate] = useState("")
  const [collectionDate, setCollectionDate] = useState("")
  const [penalGlConfigured, setPenalGlConfigured] = useState(true)
  // A collection saved but awaiting voucher verification (not yet applied to the loan)
  const [pendingCollection, setPendingCollection] = useState<{ voucher_no: number | null; transaction_date: string; posting_error?: string } | null>(null)
  // principal outstanding on the loan account (latest posted balance)
  const [accountBalance, setAccountBalance] = useState<number | null>(null)

  // Submit state
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successOpen, setSuccessOpen] = useState(false)
  const [successMessage, setSuccessMessage] = useState("")
  const [successTitle, setSuccessTitle] = useState("Payment Recorded")
  const [formError, setFormError] = useState("")

  // Generate Repayment Schedule popup
  const [generateOpen, setGenerateOpen] = useState(false)

  const applyAccountData = (acc: any, fallbackAccNo: string) => {
    const resolvedAccNo = acc.loan_account_no || fallbackAccNo
    setAccountInfo({
      loan_account_no: resolvedAccNo,
      reference_no: acc.reference_no,
      membership_no: acc.membership_no,
      member_name: acc.member_name,
      mobile_no: acc.mobile_no,
      loan_type: acc.loan_type,
      scheme_name: acc.scheme_name,
      sanctioned_amount: parseFloat(acc.sanctioned_amount) || 0,
      // loan application's rate (the one collections are calculated on), else the sanction's
      interest_rate: parseFloat(acc.application_interest_rate) || parseFloat(acc.interest_rate) || 0,
      emi_amount: parseFloat(acc.emi_amount) || 0,
      outstanding_balance: parseFloat(acc.outstanding_balance) || 0,
      paid_installments: parseInt(acc.paid_installments) || 0,
      total_installments: parseInt(acc.total_installments) || 0,
      overdue_installments: parseInt(acc.overdue_installments) || 0,
      application_status: acc.application_status,
    })
    setAmount(acc.emi_amount?.toString() || "")
    return resolvedAccNo
  }

  // Auto-load when navigated from loans list with applicationId
  useEffect(() => {
    if (!applicationId) return
    ;(async () => {
      setIsSearching(true)
      setSearchError("")
      setAccountInfo(null)
      setEmiSchedule([])
      setTransactions([])
      try {
        const accRes = await fetch(
          `/api/loans/accounts?applicationId=${encodeURIComponent(applicationId)}`,
          { credentials: "include" }
        )
        const accData = await accRes.json()
        if (accData.error) throw new Error(accData.error)
        if (accData.accounts?.length > 0) {
          const acc = accData.accounts[0]
          const resolvedAccNo = applyAccountData(acc, "")
          if (acc.membership_no) {
            setMembershipNo(String(acc.membership_no))
            await loadMember(String(acc.membership_no))
          }
          if (resolvedAccNo) {
            await fetchLoanDetails(resolvedAccNo)
          } else {
            setSearchError("Loan account number not available. The loan may not have been fully disbursed.")
          }
        } else {
          setSearchError("Loan account not found. The loan may not have been disbursed yet.")
        }
      } catch (e: any) {
        setSearchError(e.message || "Failed to load loan account")
      } finally {
        setIsSearching(false)
      }
    })()
  }, [applicationId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch the member's loan accounts (one row per loan application)
  const loadMemberLoans = async (memNo: string): Promise<any[]> => {
    const res = await fetch(`/api/loans/accounts?membershipNo=${encodeURIComponent(memNo)}`, {
      credentials: "include",
    })
    const data = await res.json()
    if (data.error) throw new Error(data.error)
    const seen = new Set<string>()
    const loans = (data.accounts || []).filter((a: any) => {
      const key = String(a.loan_application_id)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    setMemberLoans(loans)
    return loans
  }

  // Fetch member details and their loan accounts
  const loadMember = async (memNo: string) => {
    const [memberRes, loans] = await Promise.all([
      fetch("/api/savings/member-lookup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membership_no: memNo }),
      }).then(async (r) => (r.ok ? r.json() : null)).catch(() => null),
      loadMemberLoans(memNo),
    ])

    if (memberRes?.found) {
      setMemberInfo(memberRes.member)
    } else if (loans.length > 0) {
      // Member is no longer active but still has loans to collect on
      setMemberInfo({
        membership_no: memNo,
        full_name: loans[0].member_name,
        mobile_no: loans[0].mobile_no,
        status: "INACTIVE",
        customer_code: loans[0].customer_code,
      })
    } else {
      setMemberInfo(null)
    }
    return { found: !!memberRes?.found, loans }
  }

  const resetCollectionForm = () => {
    setPrincipalAmount("")
    setInterestAmount("")
    setPenalAmount("")
    setDues(null)
    setNarration("")
    setSelectedInstallments([])
    setPaymentMode("CASH")
    setFormError("")
  }

  // Search member by membership number
  const searchMember = async (memberNoOverride?: string) => {
    const memNo = (memberNoOverride ?? membershipNo).trim()
    if (!memNo) {
      setSearchError("Please enter membership number")
      return
    }

    setIsSearching(true)
    setSearchError("")
    setMemberInfo(null)
    setMemberLoans([])
    setAccountInfo(null)
    setEmiSchedule([])
    setTransactions([])
    resetCollectionForm()

    try {
      const { found, loans } = await loadMember(memNo)
      if (!found && loans.length === 0) {
        setSearchError("No member found with this membership number")
      } else if (loans.length === 0) {
        setSearchError("No loan accounts found for this member")
      }
    } catch (error: any) {
      setSearchError(error.message || "Failed to search member")
    } finally {
      setIsSearching(false)
    }
  }

  // Load the member when the user leaves the Membership Number field
  // (skipped when empty, already loading, or that member is already shown)
  const handleMembershipBlur = () => {
    const memNo = membershipNo.trim()
    if (!memNo || isSearching) return
    if (memberInfo && String(memberInfo.membership_no) === memNo) return
    searchMember(memNo)
  }

  // Member Summary card details, from the member already loaded above
  const memberSummary: MemberSummaryInfo | null = memberInfo
    ? {
        membership_no: String(memberInfo.membership_no),
        full_name: memberInfo.full_name || "",
        father_name: memberInfo.father_name || "",
        mobile_no: memberInfo.mobile_no || "",
        aadhaar_no: memberInfo.aadhaar_no || "",
        member_type: memberInfo.member_type || "---",
        membership_class: memberInfo.membership_class || "",
        status: memberInfo.status || "",
        ledger_folio_number: memberInfo.ledger_folio_number,
        religion: memberInfo.religion,
        // Without it the card cannot load the member's photo & signature
        customer_code: memberInfo.customer_code,
      }
    : null

  // Select one of the member's loan accounts for collection
  const selectLoanAccount = async (acc: any) => {
    if (!acc.loan_account_no) {
      setSearchError("Loan account number not available. The loan may not have been fully disbursed.")
      return
    }
    setSearchError("")
    setEmiSchedule([])
    setTransactions([])
    resetCollectionForm()
    applyAccountData(acc, "")
    await fetchLoanDetails(String(acc.loan_account_no))
  }

  const loanDetailsSeq = useRef(0)

  const isCollectible = (status?: string) => ["ACTIVE", "OVERDUE"].includes(String(status || "").toUpperCase())

  // Loads the schedule, history and the dues as on the collection date (blank = the
  // business date). Called on account selection, date change and after each collection,
  // so the figures always come from the latest repayment and collection records.
  const fetchLoanDetails = async (accNo: string, asOf: string = collectionDate) => {
    // Only the latest request may update the screen, so switching accounts
    // quickly never shows an earlier account's schedule or history
    const seq = ++loanDetailsSeq.current
    setIsLoadingDetails(true)
    try {
      const params = new URLSearchParams({ loanAccountNo: accNo })
      if (asOf) params.set("asOf", asOf)
      const res = await fetch(`/api/loans/repayment?${params}`)
      const data = await res.json()
      if (seq !== loanDetailsSeq.current) return

      if (!data.error) {
        setEmiSchedule(data.schedule || [])
        setTransactions(data.transactions || [])
        setLoanSummary(data.summary || {})
        setDues(data.dues || null)
        setPenalGlConfigured(data.penal_gl_configured !== false)
        setPendingCollection(data.pending_collection ?? null)
        setAccountBalance(typeof data.account_balance === "number" ? data.account_balance : null)
        if (data.business_date) setBusinessDate(data.business_date)
        if (!asOf && data.dues?.as_of) setCollectionDate(data.dues.as_of)
      } else {
        setFormError(data.error)
      }
    } catch (error) {
      console.error("Failed to fetch loan details:", error)
    } finally {
      if (seq === loanDetailsSeq.current) setIsLoadingDetails(false)
    }
  }

  // Process collection
  const processCollection = async () => {
    if (!accountInfo || !amount) {
      setFormError("Please enter collection amount")
      return
    }

    const collectionAmount = parseFloat(amount)
    if (collectionAmount <= 0) {
      setFormError("Amount must be greater than zero")
      return
    }

    if (breakupError) {
      setFormError(breakupError)
      return
    }

    if (!isCollectible(accountInfo.application_status)) {
      setFormError(`Collection is not allowed on a ${String(accountInfo.application_status).toLowerCase()} loan`)
      return
    }

    if (!isBusinessDate) {
      setFormError(`Collections are posted on the business date (${formatDate(businessDate)}). Change the Collection Date to post.`)
      return
    }

    setIsSubmitting(true)
    setFormError("")

    try {
      const res = await fetch("/api/loans/repayment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loan_account_no: accountInfo.loan_account_no,
          payment_amount: collectionAmount,
          payment_mode: paymentMode,
          installment_numbers: selectedInstallments.length > 0 ? selectedInstallments : undefined,
          narration: narration,
          principal_amount: hasBreakup ? pNum : undefined,
          interest_amount: hasBreakup ? iNum : undefined,
          penal_interest_amount: hasBreakup ? penNum : undefined,
          collection_date: collectionDate || undefined,
        })
      })

      const data = await res.json()

      if (data.error) throw new Error(data.error)

      setSuccessTitle("Collection Saved — Pending Verification")
      setSuccessMessage(
        `Collection of ${formatCurrency(collectionAmount)} saved under voucher ${data.voucher_no}.\n` +
        `Penal Interest: ${formatCurrency(data.penal_interest_paid || 0)}, Interest: ${formatCurrency(data.interest_paid)}` +
        `, Principal: ${formatCurrency(data.principal_paid)}\n` +
        (data.penal_interest_waived > 0 ? `Penal interest to be waived: ${formatCurrency(data.penal_interest_waived)}\n` : "") +
        `The repayment schedule and loan outstanding are updated when the voucher is verified ` +
        `(outstanding then ${formatCurrency(data.outstanding_after_verification)}).`
      )
      setSuccessOpen(true)

      // Reset form — the refreshed dues repopulate the amounts
      setNarration("")
      setSelectedInstallments([])
      await fetchLoanDetails(accountInfo.loan_account_no)

      // Update account info
      setAccountInfo(prev => prev ? {
        ...prev,
        outstanding_balance: data.outstanding_balance,
        application_status: data.loan_status
      } : null)

      // Refresh the member's loan list (outstanding / status)
      if (accountInfo.membership_no) {
        loadMemberLoans(String(accountInfo.membership_no)).catch(() => {/* silent */})
      }

    } catch (error: any) {
      setFormError(error.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  // After Generate Repayment: reload the schedule and dues, refresh the account's
  // instalment counts / due amount, and show the result
  const handleScheduleGenerated = async (result: GenerateRepaymentResult) => {
    if (!accountInfo) return
    const accNo = accountInfo.loan_account_no
    setSelectedInstallments([])
    await fetchLoanDetails(accNo)
    if (accountInfo.membership_no) {
      try {
        const loans = await loadMemberLoans(String(accountInfo.membership_no))
        const acc = loans.find((l) => String(l.loan_account_no) === String(accNo))
        if (acc) {
          setAccountInfo((prev) => prev && String(prev.loan_account_no) === String(accNo) ? {
            ...prev,
            emi_amount: parseFloat(acc.emi_amount) || 0,
            paid_installments: parseInt(acc.paid_installments) || 0,
            total_installments: parseInt(acc.total_installments) || 0,
            overdue_installments: parseInt(acc.overdue_installments) || 0,
          } : prev)
        }
      } catch {/* silent: the schedule itself is already refreshed */}
    }
    setSuccessTitle(result.status === "UNCHANGED" ? "No Changes Required" : "Repayment Schedule Generated")
    setSuccessMessage(result.message)
    setSuccessOpen(true)
  }

  // Fills Principal / Interest / Penal Interest and the total from a split
  const fillSplit = (split: CollectionSplit) => {
    setPrincipalAmount(split.principal.toFixed(2))
    setInterestAmount(split.interest.toFixed(2))
    setPenalAmount(split.penal.toFixed(2))
    setAmount(roundTotal(split.principal + split.interest + split.penal))
  }

  // When the dues are (re)loaded — account selected, collection date changed, or after
  // a collection — or the instalment selection changes, fill in the amounts due
  useEffect(() => {
    if (!dues) return
    fillSplit(defaultCollection(dues, selectedInstallments))
  }, [dues, selectedInstallments]) // eslint-disable-line react-hooks/exhaustive-deps

  // When user types in the total amount field: penal interest → all interest (overdue,
  // then accrued) → principal (overdue, then later) — same split as the server
  const handleAmountChange = (val: string) => {
    setAmount(val)
    const amt = parseFloat(val) || 0
    if (amt > 0 && dues) {
      const split = splitCollection(dues, amt, selectedInstallments)
      setPrincipalAmount(split.principal.toFixed(2))
      setInterestAmount(split.interest.toFixed(2))
      setPenalAmount(split.penal.toFixed(2))
    } else {
      setPrincipalAmount("")
      setInterestAmount("")
      setPenalAmount("")
    }
  }

  // When user edits a component → recalculate total
  const handleComponentChange = (key: "principal" | "interest" | "penal", val: string) => {
    const values = { principal: principalAmount, interest: interestAmount, penal: penalAmount, [key]: val }
    if (key === "principal") setPrincipalAmount(val)
    else if (key === "interest") setInterestAmount(val)
    else setPenalAmount(val)
    setAmount(roundTotal((parseFloat(values.principal) || 0) + (parseFloat(values.interest) || 0) + (parseFloat(values.penal) || 0)))
  }

  // Recalculate the dues as on another collection date
  const handleCollectionDateChange = (val: string) => {
    setCollectionDate(val)
    if (accountInfo && isYmd(val)) fetchLoanDetails(accountInfo.loan_account_no, val)
  }

  // Derived breakup validation (no extra state needed). The server repeats these checks
  // against its own calculation before posting.
  const pNum = parseFloat(principalAmount) || 0
  const iNum = parseFloat(interestAmount) || 0
  const penNum = parseFloat(penalAmount) || 0
  const aNum = parseFloat(amount) || 0
  const hasBreakup = principalAmount !== "" || interestAmount !== "" || penalAmount !== ""
  const isBusinessDate = !collectionDate || !businessDate || collectionDate === businessDate
  // Outstanding principal + interest + penal = total outstanding, and what remains
  // after this collection (same dues the server validates against)
  const summary = dues ? collectionSummary(dues, { principal: pNum, interest: iNum, penal: penNum }) : null
  // overdue rows (due before the collection date) / due today / neither
  const basis = dues ? collectionBasis(dues) : null
  const typedExcess = summary ? Math.max(0, aNum - summary.total_outstanding) : 0
  // loan outstanding vs the principal still unpaid on the repayment schedule
  const balanceMismatch =
    dues !== null && accountBalance !== null && Math.abs(accountBalance - dues.totals.principal_outstanding) > 0.005
  const breakupError = (() => {
    if (summary && typedExcess > 0.005) {
      return `Collection Amount ${formatCurrency(aNum)} exceeds the total outstanding ${formatCurrency(summary.total_outstanding)}`
    }
    if (!hasBreakup) return ""
    if (pNum < 0 || iNum < 0 || penNum < 0) return "Principal, Interest and Penal Interest cannot be negative"
    if (Math.abs(aNum - (pNum + iNum + penNum)) > 0.005) {
      return `Total mismatch: ${formatCurrency(pNum + iNum + penNum)} ≠ Collection Amount ${formatCurrency(aNum)}`
    }
    if (dues) {
      const { error } = allocateCollection(dues, { principal: pNum, interest: iNum, penal: penNum }, selectedInstallments)
      if (error) return error
    }
    if (penNum > 0 && !penalGlConfigured) return "Penal interest GL account is not configured for this loan scheme"
    return ""
  })()

  const duesByNo = new Map<number, InstallmentDues>((dues?.installments || []).map((x) => [x.installment_no, x]))
  const calcRows = (dues?.installments || []).filter(
    (x) => x.stage !== "PAID" && (x.interest_due > 0 || x.penal_due > 0 || x.overdue_days > 0)
  )
  // Totals of the rows shown in the interest / penal table (summed in paise to avoid float drift)
  const sumRupees = (pick: (x: InstallmentDues) => number) =>
    toRupees(sum(calcRows.map((x) => toPaise(pick(x)))))
  const calcTotals = {
    interest_days: calcRows.reduce((n, x) => n + (x.interest_days || 0), 0),
    overdue_days: calcRows.reduce((n, x) => n + (x.overdue_days || 0), 0),
    penal_days: calcRows.reduce((n, x) => n + (x.penal_days || 0), 0),
    interest_due: sumRupees((x) => x.interest_due),
    principal_unpaid: sumRupees((x) => (x.overdue_days > 0 ? x.principal_unpaid : 0)),
    penal_due: sumRupees((x) => x.penal_due),
  }

  return (
    <DashboardWrapper>
      <div className="min-h-screen bg-background p-6">
        {/* Header — same Back button as Loan Sanction */}
        <div className="mb-6 flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push("/loans")} aria-label="Back to Loans" title="Back to Loans">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Loan Collection</h1>
            <p className="text-sm text-muted-foreground">Record loan repayments</p>
            {/* <p className="text-muted-foreground">Record EMI payments and loan repayments</p> */}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Left: Membership search & loan accounts (same layout as New Loan Application) */}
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
                    />
                    <Button
                      variant="outline"
                      onClick={() => setSearchDialogOpen(true)}
                      disabled={isSearching}
                      className="gap-2 bg-transparent"
                    >
                      <Search className="h-4 w-4" /> Search
                    </Button>
                  </div>
                  {isSearching && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Loading member details...
                    </div>
                  )}
                  {searchError && <p className="text-sm text-red-500">{searchError}</p>}
                </div>
              </CardContent>
            </Card>

            {/* Member's Loan Accounts */}
            {memberInfo && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CreditCard className="h-5 w-5" />
                    Loan Accounts
                  </CardTitle>
                  <CardDescription>Select a loan account for collection</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {memberLoans.length === 0 ? (
                    <p className="py-4 text-center text-sm text-muted-foreground">No loan accounts found for this member</p>
                  ) : (
                    <>
                      <Label htmlFor="loan-account-select">
                        Loan Account ({memberLoans.length} found)
                      </Label>
                      <Select
                        value={accountInfo?.loan_account_no ? String(accountInfo.loan_account_no) : ""}
                        onValueChange={(accNo) => {
                          const loan = memberLoans.find((l) => String(l.loan_account_no) === accNo)
                          if (loan && accNo !== String(accountInfo?.loan_account_no ?? "")) selectLoanAccount(loan)
                        }}
                      >
                        <SelectTrigger id="loan-account-select" className="h-auto min-h-10 w-full py-2 text-left">
                          <SelectValue placeholder="Select a loan account" />
                        </SelectTrigger>
                        <SelectContent>
                          {memberLoans.map((loan) => {
                            const accNo = loan.loan_account_no ? String(loan.loan_account_no) : ""
                            const status = String(loan.application_status || "")
                            return (
                              <SelectItem
                                key={loan.loan_application_id}
                                // Loans without an account number (not disbursed) are listed but can't be picked
                                value={accNo || `not-disbursed-${loan.loan_application_id}`}
                                disabled={!accNo}
                              >
                                <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-sm font-medium">{accNo || "Not disbursed"}</span>
                                    <Badge className={
                                      status === "ACTIVE" ? "bg-teal-100 text-teal-700" :
                                      status === "OVERDUE" ? "bg-red-100 text-red-700" :
                                      "bg-gray-100 text-gray-700"
                                    }>
                                      {status}
                                    </Badge>
                                  </div>
                                  <span className="truncate text-xs text-muted-foreground">
                                    {loan.scheme_name} · Ref {loan.reference_no} · O/S {formatCurrency(loan.outstanding_balance || 0)}
                                  </span>
                                </div>
                              </SelectItem>
                            )
                          })}
                        </SelectContent>
                      </Select>
                      {isLoadingDetails && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Loading loan details...
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          {/* Right: Member Summary (shared with New Loan Application) */}
          <div className="space-y-6 lg:row-span-2">
            <MemberSummaryCard memberInfo={memberSummary} />

            {/* Loan Details — below Member Summary */}
            {accountInfo && (
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2">
                      <User className="h-5 w-5" />
                      Loan Details
                    </CardTitle>
                    <Badge className={
                      accountInfo.application_status === "ACTIVE" ? "bg-teal-100 text-teal-700" :
                      accountInfo.application_status === "OVERDUE" ? "bg-red-100 text-red-700" :
                      "bg-gray-100 text-gray-700"
                    }>
                      {accountInfo.application_status}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <span className="text-muted-foreground">Loan Account</span>
                      <p className="font-mono font-medium">{accountInfo.loan_account_no}</p>
                    </div>
                    {/* <div>
                      <span className="text-muted-foreground">Membership</span>
                      <p className="font-medium">{accountInfo.membership_no}</p>
                    </div> */}
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <span className="text-muted-foreground">Loan Type</span>
                      <p className="font-medium">{accountInfo.loan_type || "—"}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Loan Scheme</span>
                      <p className="font-medium">{accountInfo.scheme_name || "—"}</p>
                    </div>
                  </div>

                  {/* <div>
                    <span className="text-sm text-muted-foreground">Member Name</span>
                    <p className="font-medium">{accountInfo.member_name}</p>
                    <p className="text-sm text-muted-foreground">{accountInfo.mobile_no}</p>
                  </div> */}

                  <div className="border-t pt-4">
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <span className="text-muted-foreground">Sanction Amount</span>
                        <p className="font-semibold">{formatCurrency(accountInfo.sanctioned_amount)}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Interest Rate</span>
                        <p className="font-semibold">{accountInfo.interest_rate}% p.a.</p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-sm">
                    {/* <div>
                      <span className="text-muted-foreground">Due Amount</span>
                      <p className="text-lg font-bold text-blue-600">{formatCurrency(accountInfo.emi_amount)}</p>
                    </div> */}
                    <div>
                      <span className="text-muted-foreground">Outstanding</span>
                      <p className="text-lg font-bold text-orange-600">{formatCurrency(accountInfo.outstanding_balance)}</p>
                    </div>
                  </div>

                  {/* Progress */}
                  {/* <div className="border-t pt-4">
                    <div className="flex justify-between text-sm mb-2">
                      <span className="text-muted-foreground">Repayment Progress</span>
                      <span className="font-medium">
                        {accountInfo.paid_installments}/{accountInfo.total_installments} EMIs
                      </span>
                    </div>
                    <Progress 
                      value={(accountInfo.paid_installments / accountInfo.total_installments) * 100} 
                      className="h-2" 
                    />
                    {accountInfo.overdue_installments > 0 && (
                      <p className="text-sm text-red-600 mt-2">
                        {accountInfo.overdue_installments} overdue installment(s)
                      </p>
                    )}
                  </div> */}
                </CardContent>
              </Card>
            )}

            {/* Transaction History — below Loan Details */}
            {accountInfo && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <History className="h-5 w-5" />
                    Transaction History
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {isLoadingDetails ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="h-6 w-6 animate-spin" />
                    </div>
                  ) : transactions.length === 0 ? (
                    <p className="text-center py-8 text-muted-foreground">No transactions found</p>
                  ) : (
                    <div className="max-h-[300px] overflow-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Voucher</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead>Debit</TableHead>
                            <TableHead>Principal</TableHead>
                            <TableHead>Interest</TableHead>
                            <TableHead>Penal</TableHead>
                            <TableHead>Balance</TableHead>
                            <TableHead>Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {transactions.map((txn) => {
                            const verification = voucherVerification(txn.voucher_status)
                            return (
                            <TableRow key={txn.id} className={VERIFICATION_ROW[verification]}>
                              <TableCell>{formatDate(txn.transaction_date)}</TableCell>
                              <TableCell className="font-mono">{txn.voucher_no}</TableCell>
                              <TableCell>
                                <Badge variant="outline">{txn.transaction_type}</Badge>
                              </TableCell>
                              <TableCell className="text-red-600">
                                {parseFloat(txn.debit_amount?.toString()) > 0 ? formatCurrency(txn.debit_amount) : '---'}
                              </TableCell>
                              <TableCell className="text-teal-600">
                                {parseFloat(txn.credit_principal_amount?.toString()) > 0 ? formatCurrency(txn.credit_principal_amount) : '---'}
                              </TableCell>
                              <TableCell className="text-teal-600">
                                {parseFloat(txn.credit_interest_amount?.toString()) > 0 ? formatCurrency(txn.credit_interest_amount) : '---'}
                              </TableCell>
                              <TableCell className="text-teal-600">
                                {parseFloat(txn.credit_penal_interest_amount?.toString() || "0") > 0 ? formatCurrency(txn.credit_penal_interest_amount || 0) : '---'}
                              </TableCell>
                              <TableCell className="font-mono">{formatCurrency(txn.balance_after_transaction)}</TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={`whitespace-nowrap ${VERIFICATION_BADGE[verification]}`}
                                  title={txn.voucher_status ? `Voucher status: ${txn.voucher_status}` : "No GL voucher found for this transaction"}
                                >
                                  {VOUCHER_VERIFICATION_LABEL[verification]}
                                </Badge>
                              </TableCell>
                            </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          {/* Collection Form & Schedule */}
          <div className="lg:col-span-2 space-y-6">
            {accountInfo ? (
              <>
                {/* Collection Form */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Banknote className="h-5 w-5" />
                      Record Collection
                    </CardTitle>
                    <CardDescription>Enter loan collection details</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <div className="space-y-2">
                        <Label htmlFor="collection-date">Collection Date *</Label>
                        <Input
                          id="collection-date"
                          type="date"
                          value={collectionDate}
                          onChange={(e) => handleCollectionDateChange(e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Collection Amount *</Label>
                        <Input
                          type="amount"
                          min="0"
                          step="1"
                          placeholder="Enter amount"
                          value={amount}
                          onChange={(e) => handleAmountChange(e.target.value)}
                          className={NO_SPINNER_CLASS}
                          {...noStepProps}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Voucher Type *</Label>
                        <Select value={paymentMode} onValueChange={(v) => setPaymentMode(v as "CASH" | "TRANSFER")}>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="CASH">Cash</SelectItem>
                            <SelectItem value="TRANSFER">Bank Transfer</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {!isBusinessDate && (
                      <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                        Dues shown as on {formatDate(collectionDate)}. Collections are posted on the business date ({formatDate(businessDate)}).
                      </p>
                    )}

                    {/* Outstanding-based calculation: principal + interest + charges = total */}
                    {/* {summary && dues && (
                      <div className="rounded-lg border p-3 space-y-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Collection Calculation
                        </p>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                          <div>
                            <span className="text-xs text-muted-foreground">Outstanding Principal</span>
                            <p className="font-medium">{formatCurrency(summary.outstanding_principal)}</p>
                            {basis && basis.overdue_principal > 0 && (
                              <span className="text-xs text-muted-foreground">
                                {formatCurrency(basis.overdue_principal)} overdue
                              </span>
                            )}
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Interest Rate</span>
                            <p className="font-medium">{summary.interest_rate}% p.a.</p>
                            <span className="text-xs text-muted-foreground">
                              {String(summary.interest_method).toUpperCase() === "FLAT" ? "Flat" : "Reducing balance"} · days/{dues.days_in_year}
                            </span>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Interest From Date</span>
                            <p className="font-medium">{summary.interest_from ? formatDate(summary.interest_from) : "---"}</p>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Collection Date</span>
                            <p className="font-medium">{formatDate(summary.collection_date)}</p>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Applicable Interest</span>
                            <p className="font-medium">{formatCurrency(summary.applicable_interest)}</p>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Other Charges (Penal)</span>
                            <p className="font-medium text-red-600">{formatCurrency(summary.other_charges)}</p>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Total Outstanding</span>
                            <p className="font-semibold">{formatCurrency(summary.total_outstanding)}</p>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Collection Amount</span>
                            <p className="font-medium text-green-600">{formatCurrency(summary.total_outstanding)}</p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-2 text-sm">
                          <span className="text-muted-foreground">Remaining Outstanding</span>
                          <span className="font-semibold">
                            {formatCurrency(summary.remaining.total)}
                            <span className="ml-2 text-xs font-normal text-muted-foreground">
                              Principal {formatCurrency(summary.remaining.principal)} · Interest {formatCurrency(summary.remaining.interest)} · Penal {formatCurrency(summary.remaining.penal)}
                            </span>
                          </span>
                        </div>
                        {basis && selectedInstallments.length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            {basis.basis === "OVERDUE"
                              ? `Overdue instalment${basis.overdue_installments.length > 1 ? "s" : ""} ${basis.overdue_installments.join(", ")}: collection = overdue principal + interest + penal interest.`
                              : basis.basis === "DUE_TODAY"
                              ? `Instalment ${basis.due_today_installments.join(", ")} is due today and nothing is overdue: collection = interest only (its principal isn't included).`
                              : "Nothing is overdue or due today: collection = interest only."}
                          </p>
                        )}
                        {dues.interest_on === "ACCOUNT" ? (
                          <p className="text-xs text-muted-foreground">
                            Interest is worked out on the loan outstanding of {formatCurrency(summary.outstanding_principal)}, from the interest-from date to the collection date.
                          </p>
                        ) : (
                          <p className="text-xs text-amber-700 dark:text-amber-300">
                            The loan outstanding isn&apos;t recorded for this loan, so interest is worked out on the repayment schedule&apos;s balance. It is recorded from the next collection.
                          </p>
                        )}
                        {balanceMismatch && accountBalance !== null && (
                          <p className="text-xs text-amber-700 dark:text-amber-300">
                            Loan outstanding is {formatCurrency(accountBalance)} but the repayment schedule shows {formatCurrency(dues.totals.principal_outstanding)} unpaid principal. Principal collected is allocated to the schedule&apos;s instalments — regenerate the repayment schedule to bring them in line.
                          </p>
                        )}
                      </div>
                    )} */}

                    {/* Breakup in collection order: Penal Interest → Interest → Principal */}
                    {hasBreakup && (
                      <div className="rounded-lg border bg-muted/40 p-3 space-y-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Amount Breakup
                        </p>
                        <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label htmlFor="penal-amt" className="text-xs">Total Calculated Penal Interest</Label>
                            <Input
                              id="penal-amt"
                              type="amount"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={penalAmount}
                              onChange={(e) => handleComponentChange("penal", e.target.value)}
                              className={NO_SPINNER_CLASS}
                              {...noStepProps}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="interest-amt" className="text-xs">Total Calculated Interest</Label>
                            <Input
                              id="interest-amt"
                              type="amount"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={interestAmount}
                              onChange={(e) => handleComponentChange("interest", e.target.value)}
                              className={NO_SPINNER_CLASS}
                              {...noStepProps}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="principal-amt" className="text-xs">Principal</Label>
                            <Input
                              id="principal-amt"
                              type="amount"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={principalAmount}
                              onChange={(e) => handleComponentChange("principal", e.target.value)}
                              className={NO_SPINNER_CLASS}
                              {...noStepProps}
                            />
                          </div>
                        </div>
                        {breakupError ? (
                          <p className="text-xs text-destructive">{breakupError}</p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Penal Interest + Interest + Principal = {formatCurrency(penNum + iNum + pNum)}
                          </p>
                        )}
                      </div>
                    )}

                    {/* How interest and penal interest were worked out */}
                    {dues && (
                      <div className="rounded-lg border p-3 space-y-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Interest &amp; Penal Interest as on {formatDate(dues.as_of)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Interest {dues.interest_rate}% p.a. · Penal {dues.penal_rate}% p.a.
                            {dues.penalty_grace_days > 0 ? ` after ${dues.penalty_grace_days} grace day(s)` : ""}
                            {/* {" "}· days/{dues.days_in_year} */}
                          </p>
                        </div>
                        {calcRows.length === 0 ? (
                          <p className="text-sm text-muted-foreground">No interest or penal interest due as on this date.</p>
                        ) : (
                          <div className="max-h-[260px] overflow-auto">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead>S.no #</TableHead>
                                  <TableHead>Due Date</TableHead>
                                  <TableHead>Interest Period</TableHead>
                                  <TableHead className="text-right">Days</TableHead>
                                  <TableHead className="text-right">Interest</TableHead>
                                  <TableHead className="text-right">Overdue Days</TableHead>
                                  <TableHead className="text-right">Penal Days</TableHead>
                                  <TableHead className="text-right">Overdue Principal</TableHead>
                                  <TableHead className="text-right">Penal Interest</TableHead>
                                  <TableHead className="text-right">Total</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {calcRows.map((x) => (
                                  <TableRow key={x.installment_no}>
                                    <TableCell className="font-medium">{x.installment_no}</TableCell>
                                    <TableCell>{formatDate(x.due_date)}</TableCell>
                                    <TableCell className="text-xs">
                                      {x.interest_from && x.interest_to
                                        ? `${formatDate(x.interest_from)} – ${formatDate(x.interest_to)}`
                                        : "---"}
                                      <span className="block text-muted-foreground">
                                        {x.interest_basis === "SCHEDULED"
                                          ? "Scheduled interest"
                                          : x.interest_basis === "ACCRUED"
                                          ? `Accrued on ${formatCurrency(x.interest_base)}`
                                          : ""}
                                        {x.interest_paid > 0 ? ` · ${formatCurrency(x.interest_paid)} collected` : ""}
                                      </span>
                                    </TableCell>
                                    <TableCell className="text-right">{x.interest_days || "---"}</TableCell>
                                    <TableCell className="text-right">{formatCurrency(x.interest_due)}</TableCell>
                                    <TableCell className="text-right">{x.overdue_days || "---"}</TableCell>
                                    <TableCell className="text-right">{x.penal_days || "---"}</TableCell>
                                    <TableCell className="text-right">{x.overdue_days > 0 ? formatCurrency(x.principal_unpaid) : "---"}</TableCell>
                                    <TableCell className="text-right">
                                      {formatCurrency(x.penal_due)}
                                      {x.penal_carried > 0 && (
                                        <span className="block text-xs text-muted-foreground">
                                          incl. {formatCurrency(x.penal_carried)} carried
                                        </span>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right">
                                      {formatCurrency(x.interest_due + x.penal_due + x.principal_unpaid)}
                                    </TableCell>
                                  </TableRow>
                                  
                                ))}
                                <TableRow className="border-t font-semibold">
                                  <TableCell colSpan={3} className="text-right">Total</TableCell>
                                  <TableCell className="text-right">{calcTotals.interest_days || "---"}</TableCell>
                                  <TableCell className="text-right">{formatCurrency(calcTotals.interest_due)}</TableCell>
                                  <TableCell className="text-right">{calcTotals.overdue_days || "---"}</TableCell>
                                  <TableCell className="text-right">{calcTotals.penal_days || "---"}</TableCell>
                                  <TableCell className="text-right">{formatCurrency(calcTotals.principal_unpaid)}</TableCell>
                                  <TableCell className="text-right">{formatCurrency(calcTotals.penal_due)}</TableCell>
                                  <TableCell className="text-right">
                                    {formatCurrency(calcTotals.interest_due + calcTotals.penal_due + calcTotals.principal_unpaid)}
                                  </TableCell>
                                </TableRow>
                              </TableBody>
                            </Table>
                          </div>
                        )}
                        {dues.totals.penal_due > 0 && !penalGlConfigured && (
                          <p className="text-xs text-destructive">
                            Penal interest GL account is not configured for this loan scheme — penal interest cannot be collected.
                          </p>
                        )}
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label>Narration</Label>
                      <Textarea
                        placeholder="Optional narration for this payment"
                        value={narration}
                        onChange={(e) => setNarration(e.target.value)}
                      />
                    </div>

                    {!isCollectible(accountInfo.application_status) && (
                      <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                        This loan is {String(accountInfo.application_status).toLowerCase()}. Collection is only allowed on active or overdue loans.
                      </p>
                    )}

                    {pendingCollection?.posting_error && (
                      <p className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300">
                        Voucher {pendingCollection.voucher_no ?? "-"} of {formatDate(pendingCollection.transaction_date)} is verified but could not be
                        applied to the repayment schedule: {pendingCollection.posting_error}
                      </p>
                    )}
                    {pendingCollection && !pendingCollection.posting_error && (
                      <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                        Voucher {pendingCollection.voucher_no ?? "-"} of {formatDate(pendingCollection.transaction_date)} is awaiting verification.
                        The schedule and dues shown don&apos;t include it yet — verify or reject it before recording another collection.
                      </p>
                    )}

                    {formError && (
                      <p className="text-sm text-destructive">{formError}</p>
                    )}

                    <div className="flex justify-end gap-2">
                      <Button
                        variant="outline"
                        onClick={() => {
                          setNarration("")
                          setSelectedInstallments([])
                          setFormError("")
                          if (dues) fillSplit(defaultCollection(dues, []))
                        }}
                      >
                        Reset
                      </Button>
                      <Button
                        onClick={processCollection}
                        disabled={isSubmitting || isLoadingDetails || !isBusinessDate || !!pendingCollection || !isCollectible(accountInfo.application_status)}
                      >
                        {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        <CreditCard className="mr-2 h-4 w-4" />
                        save
                      </Button>
                    </div>
                  </CardContent>
                </Card>

                {/* EMI Schedule */}
                <Card>
                  <CardHeader>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1.5">
                        <CardTitle>Repayment Schedule</CardTitle>
                        <CardDescription>Click on pending repayments to select for payment</CardDescription>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-2"
                        onClick={() => setGenerateOpen(true)}
                        disabled={isLoadingDetails || isSubmitting || !isCollectible(accountInfo.application_status)}
                        title={
                          isCollectible(accountInfo.application_status)
                            ? "Generate the repayment schedule for this loan"
                            : `Not available for a ${String(accountInfo.application_status).toLowerCase()} loan`
                        }
                      >
                        <CalendarClock className="h-4 w-4" />
                        Generate Repayment
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {isLoadingDetails ? (
                      <div className="flex items-center justify-center py-8">
                        <Loader2 className="h-6 w-6 animate-spin" />
                      </div>
                    ) : emiSchedule.length === 0 ? (
                      <p className="text-center py-8 text-muted-foreground">No EMI schedule available</p>
                    ) : (
                      <div className="max-h-[400px] overflow-y-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>S.no #</TableHead>
                              <TableHead>Due Date</TableHead>
                              <TableHead>Due Amount</TableHead>
                              <TableHead>Principal</TableHead>
                              <TableHead>Interest</TableHead>
                              <TableHead>Principal Collected</TableHead>
                              <TableHead>Principal Balance Due</TableHead>
                              <TableHead>Status</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {emiSchedule.map((emi) => (
                              <TableRow 
                                key={emi.schedule_id}
                                className={emi.payment_status === "PAID" ? "opacity-50" : ""}
                              >
                                <TableCell className="font-medium">{emi.installment_no}</TableCell>
                                <TableCell>{formatDate(emi.due_date)}</TableCell>
                                <TableCell className="font-semibold">{formatCurrency(emi.total_installment)}</TableCell>
                                <TableCell>{formatCurrency(emi.principal_amount)}</TableCell>
                                <TableCell>{formatCurrency(emi.interest_amount)}</TableCell>
                                <TableCell className="text-xs">
                                  {(() => {
                                    // verified collections only (pending / rejected never reach the schedule)
                                    const got = Number(emi.paid_amount ?? 0)
                                    const d = duesByNo.get(Number(emi.installment_no))
                                    return got > 0 ? (
                                      <span title={d ? `Principal ${formatCurrency(d.principal_paid)} · Interest ${formatCurrency(d.interest_paid)} · Penal ${formatCurrency(d.penal_paid)}` : undefined}>
                                        {formatCurrency(got)}
                                      </span>
                                    ) : "---"
                                  })()}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {emi.installment_status === "PAID" || emi.installment_status === "UPCOMING" || !emi.balance_due
                                    ? "---"
                                    : formatCurrency(emi.balance_due)}
                                </TableCell>
                                <TableCell>
                                  <InstallmentStatusBadge status={emi.installment_status} />
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </>
            ) : isSearching ? (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-16">
                  <Loader2 className="h-12 w-12 animate-spin text-muted-foreground mb-4" />
                  <h3 className="text-lg font-semibold text-muted-foreground">Loading loan account...</h3>
                  <p className="text-sm text-muted-foreground">Fetching loan details, please wait</p>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-16">
                  <CreditCard className="h-16 w-16 text-muted-foreground mb-4" />
                  <h3 className="text-lg font-semibold text-muted-foreground">
                    {memberInfo ? "Select a Loan Account" : "Search for a Member"}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {memberInfo
                      ? "Choose one of the member's loan accounts to view details and record payments"
                      : "Enter a membership number to view the member's loan accounts"}
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>

        {/* Success Dialog */}
        {/* Member Search Dialog (shared with Loan Apply / Savings) */}
        <MemberSearchDialog
          open={searchDialogOpen}
          onOpenChange={setSearchDialogOpen}
          onSelect={(member) => {
            setSearchDialogOpen(false)
            setMembershipNo(String(member.membership_no))
            searchMember(String(member.membership_no))
          }}
        />

        {accountInfo && (
          <GenerateRepaymentDialog
            open={generateOpen}
            onOpenChange={setGenerateOpen}
            loanAccountNo={String(accountInfo.loan_account_no)}
            onGenerated={handleScheduleGenerated}
          />
        )}

        <AlertDialog open={successOpen} onOpenChange={setSuccessOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-teal-600" />
                {successTitle}
              </AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-line">
                {successMessage}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction onClick={() => setSuccessOpen(false)}>OK</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </DashboardWrapper>
  )
}

export default function LoanCollectionPage() {
  return (
    <Suspense fallback={
      <DashboardWrapper>
        <div className="flex min-h-screen items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </DashboardWrapper>
    }>
      <LoanCollectionContent />
    </Suspense>
  )
}
