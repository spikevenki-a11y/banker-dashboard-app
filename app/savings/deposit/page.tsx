"use client"

import { formatDate as formatDisplayDate } from "@/lib/date-format"
import { useState, useEffect, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
  Loader2,
  CheckCircle2,
  History,
  ShieldCheck,
} from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { MemberSummaryCard, useMemberSummary } from "@/components/member-summary-card"
import { LensInput } from "@/components/lens-input"
import { SavingsAccountLookupDialog, type SavingsAccountSearchResult } from "@/components/lookups/savings-account-lookup"
import { formatCurrency } from "@/lib/number-format"
import { popup } from "@/lib/popup"
import { cn } from "@/lib/utils"
import { toPaise, toRupees, ZERO_PAISE, type Paise } from "@/lib/money"
import {
  checkDepositAmount,
  depositAmountInWords,
  depositLimitsOf,
  depositPanError,
  isPanRequiredForDeposit,
  maskPanNo,
  normalizePan,
  type DepositLimits,
} from "@/lib/savings-deposit-rules"
import { StickyActionBar } from "@/components/sticky-action-bar"
import { SavingsTransactionsTable, type SavingsTxnRow } from "@/components/savings-transactions-table"

type AccountInfo = {
  account_number: string
  membership_no: string
  scheme_name: string
  interest_rate: number
  available_balance: number
  clear_balance: number
  account_status: string
  opening_date: string
  full_name: string
  father_name: string
  mobile_no: string
  member_type: string
  customer_code: string
  min_balance: number
  minimum_deposit: number
  maximum_deposit: number
}

type Transaction = SavingsTxnRow

// GET /api/savings/deposit-precheck: scheme limits, the member's cash deposits today, PAN on file
type DepositPrecheck = {
  holderName: string
  limits: DepositLimits
  cashToday: Paise
  panOnFile: boolean
  panMasked: string
}

// Safe paise from a pg NUMERIC string / number (display only)
function paiseOf(v: unknown): Paise {
  try {
    return toPaise(v as string | number | null | undefined)
  } catch {
    return ZERO_PAISE
  }
}

function formatDate(d: string) {
  if (!d) return "---"
  return formatDisplayDate(d)
}

// "4" / "4.00" → "4.00% p.a." (display only)
function formatRate(rate: unknown): string {
  const n = Number(rate)
  return rate == null || rate === "" || !Number.isFinite(n) ? "---" : `${n.toFixed(2)}% p.a.`
}

// Label and value side by side, as in the summary cards on the right
const SUMMARY_ROWS = "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm"
const OUTLINE_BUTTON = "h-11 border-slate-300 bg-card px-4 text-base font-semibold dark:border-input"

export default function DepositPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const accountFromParams = searchParams.get("account")

  // Account lookup
  const [accountNumber, setAccountNumber] = useState(accountFromParams || "")
  const [isSearching, setIsSearching] = useState(false)
  const [accountInfo, setAccountInfo] = useState<AccountInfo | null>(null)
  // Member Summary card details for the account holder (shared with Loans → New Loan Application)
  const summaryMember = useMemberSummary(accountInfo?.membership_no, accountInfo ? {
    full_name: accountInfo.full_name,
    father_name: accountInfo.father_name,
    mobile_no: accountInfo.mobile_no,
    member_type: accountInfo.member_type || "---",
    status: accountInfo.account_status,
  } : undefined)
  const [searchError, setSearchError] = useState("")

  // Membership number lookup
  type MemberAccount = {
    account_number: string
    available_balance: number
    account_status: string
    opening_date: string
    scheme_name: string
    interest_rate: number
  }
  const [membershipNo, setMembershipNo] = useState("")
  const [isMemberSearching, setIsMemberSearching] = useState(false)
  const [memberAccounts, setMemberAccounts] = useState<MemberAccount[]>([])
  const [selectedMemberAccount, setSelectedMemberAccount] = useState("")
  const [memberSearchError, setMemberSearchError] = useState("")

  // Transaction form
  const [amount, setAmount] = useState("")
  const [narration, setNarration] = useState("")
  const [voucherType, setVoucherType] = useState<"CASH" | "TRANSFER" | "">("")
  const [selectedBatch, setSelectedBatch] = useState<number>(0)
  const [isBatchPopupOpen, setIsBatchPopupOpen] = useState(false)
  const [incompleteBatches, setIncompleteBatches] = useState<any[]>([])

  // Transaction history
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [isLoadingTxns, setIsLoadingTxns] = useState(false)

  // Submit
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successOpen, setSuccessOpen] = useState(false)
  const [successMessage, setSuccessMessage] = useState("")
  const [formError, setFormError] = useState("")
  // Amount / PAN messages show once the user has typed or tried to save
  const [amountTouched, setAmountTouched] = useState(false)
  const [submitAttempted, setSubmitAttempted] = useState(false)
  // Blocks a second save while one is being confirmed or sent (double click)
  const inFlightRef = useRef(false)
  // Account the latest precheck was asked for: a late answer for another account is ignored
  const precheckForRef = useRef("")

  // Deposit checks (limits, cash deposited today, PAN)
  const [precheck, setPrecheck] = useState<DepositPrecheck | null>(null)
  const [isLoadingPrecheck, setIsLoadingPrecheck] = useState(false)
  const [precheckError, setPrecheckError] = useState("")
  const [pan, setPan] = useState("")
  const [panServerError, setPanServerError] = useState("")
  const [amountServerError, setAmountServerError] = useState("")

  // Account search popup (shared Search Savings Account lookup)
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)

  const fetchTransactions = async (accNo: string) => {
    setIsLoadingTxns(true)
    try {
      const res = await fetch(`/api/savings/transactions?account=${encodeURIComponent(accNo)}&limit=10`, {
        credentials: "include",
      })
      const data = await res.json()
      if (res.ok) setTransactions(data.transactions || [])
    } catch {
      // silent
    } finally {
      setIsLoadingTxns(false)
    }
  }

  const fetchIncompleteBatches = async () => {
    try {
      const res = await fetch("/api/fas/incomplete-batches", { credentials: "include" })
      const data = await res.json()
      if (res.ok && data.data) {
        setIncompleteBatches(data.data)
      }
    } catch {
      // silent
    }
  }

  const fetchPrecheck = async (accNo: string) => {
    precheckForRef.current = accNo
    setIsLoadingPrecheck(true)
    setPrecheckError("")
    try {
      const res = await fetch(`/api/savings/deposit-precheck?account=${encodeURIComponent(accNo)}`, {
        credentials: "include",
      })
      if (res.status === 401) {
        router.push("/login")
        return
      }
      const data = await res.json()
      if (precheckForRef.current !== accNo) return
      if (!res.ok || !data.success) {
        setPrecheck(null)
        setPrecheckError(data.error || "Could not load the deposit limits. Please try again.")
        return
      }
      setPrecheck({
        holderName: data.holder_name || "",
        limits: depositLimitsOf({
          minimum_deposit: data.limits?.minimum,
          maximum_deposit: data.limits?.maximum,
          max_cash_deposit_per_txn: data.limits?.max_cash_per_txn,
        }),
        cashToday: paiseOf(data.cash_deposited_today),
        panOnFile: !!data.pan_on_file,
        panMasked: data.pan_masked || "",
      })
    } catch {
      if (precheckForRef.current !== accNo) return
      setPrecheck(null)
      setPrecheckError("Could not load the deposit limits. Please try again.")
    } finally {
      if (precheckForRef.current === accNo) setIsLoadingPrecheck(false)
    }
  }

  // Clears the deposit being entered (amount, PAN, messages) — not the account
  const clearDepositEntry = () => {
    setAmount("")
    setNarration("")
    setVoucherType("")
    setSelectedBatch(0)
    setPan("")
    setFormError("")
    setPanServerError("")
    setAmountServerError("")
    setAmountTouched(false)
    setSubmitAttempted(false)
  }

  const loadAccount = async (accNo: string) => {
    setIsSearching(true)
    setSearchError("")
    setAccountInfo(null)
    setTransactions([])
    precheckForRef.current = ""
    setPrecheck(null)
    setPrecheckError("")
    setPan("")
    setPanServerError("")
    setAmountServerError("")
    try {
      const res = await fetch(`/api/savings/account-details?account_number=${encodeURIComponent(accNo)}`, {
        credentials: "include",
      })
      const data = await res.json()
      if (res.ok && data.account) {
        setAccountInfo(data.account)
        fetchTransactions(data.account.account_number)
        fetchPrecheck(data.account.account_number)
      } else {
        setSearchError(data.error || "Account not found.")
      }
    } catch {
      setSearchError("Failed to search account. Please try again.")
    } finally {
      setIsSearching(false)
    }
  }

  // Auto-load account when arriving with ?account= (e.g. from the account-opened success dialog)
  useEffect(() => {
    if (accountFromParams) {
      loadAccount(accountFromParams)
    }
  }, [accountFromParams])

  const handleAccountSearch = async () => {
    if (!accountNumber.trim()) return
    await loadAccount(accountNumber.trim())
  }

  // Auto-load account on blur
  const handleAccountBlur = () => {
    if (accountNumber.trim() && !accountInfo && !isSearching) {
      handleAccountSearch()
    }
  }

  const handleMemberLookup = async () => {
    if (!membershipNo.trim()) return
    setIsMemberSearching(true)
    setMemberSearchError("")
    setMemberAccounts([])
    setSelectedMemberAccount("")
    setAccountInfo(null)
    setAccountNumber("")
    setSearchError("")
    setTransactions([])
    try {
      const res = await fetch(`/api/savings/by-member?membership_no=${encodeURIComponent(membershipNo.trim())}`, {
        credentials: "include",
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setMemberSearchError(data.error || "Lookup failed.")
        return
      }
      const accounts: MemberAccount[] = data.accounts || []
      if (accounts.length === 0) {
        setMemberSearchError("No savings accounts found for this membership number.")
      } else if (accounts.length === 1) {
        setAccountNumber(accounts[0].account_number)
        loadAccount(accounts[0].account_number)
      } else {
        setMemberAccounts(accounts)
      }
    } catch {
      setMemberSearchError("Failed to lookup membership number. Please try again.")
    } finally {
      setIsMemberSearching(false)
    }
  }

  const handleMemberAccountSelect = (accNo: string) => {
    setSelectedMemberAccount(accNo)
    setAccountNumber(accNo)
    loadAccount(accNo)
  }

  // Select in the popup = same as looking the account up by number
  const handleSelectAccount = (result: SavingsAccountSearchResult) => {
    const accNo = String(result.account_number)
    setAccountNumber(accNo)
    setMemberAccounts([])
    setSelectedMemberAccount("")
    setMemberSearchError("")
    // Show the selected account's membership number in the Account Information card
    setMembershipNo(result.membership_no != null ? String(result.membership_no) : "")
    loadAccount(accNo)
  }

  const handleSubmit = async () => {
    if (!accountInfo || inFlightRef.current) return
    setSubmitAttempted(true)
    setFormError("")

    if (!voucherType) {
      setFormError("Please select a voucher type.")
      return
    }
    if (!precheck) {
      setFormError(precheckError || "Deposit limits are still loading. Please wait a moment.")
      return
    }
    if (!amountCheck.ok) return // message shown beside the amount
    if (panNeeded && panError) return // message shown beside the PAN

    const depositAmount = amountCheck.amount
    const panToSend = panNeeded && !precheck.panOnFile ? normalizePan(pan) : ""

    inFlightRef.current = true
    try {
      // Confirm first: nothing is saved unless the user confirms. Going back keeps the details.
      const confirmed = await popup.confirm({
        title: "Confirm Deposit",
        message: "Please check the details below before saving.",
        confirmText: "Confirm Deposit",
        cancelText: "Go Back",
        content: (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border bg-muted/40 p-4 text-sm">
            <dt className="text-muted-foreground">Member Name</dt>
            <dd className="font-semibold">{accountInfo.full_name || "---"}</dd>
            <dt className="text-muted-foreground">Account Number</dt>
            <dd className="font-mono font-semibold">{accountInfo.account_number}</dd>
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="text-base font-bold tabular-nums text-teal-600">{formatCurrency(toRupees(depositAmount))}</dd>
            <dt className="sr-only">Amount in words</dt>
            <dd className="col-span-2 text-xs italic text-muted-foreground">{depositAmountInWords(depositAmount)}</dd>
            <dt className="text-muted-foreground">Voucher Type</dt>
            <dd className="font-medium">
              {voucherType === "CASH" ? "Cash" : "Transfer"}
              {voucherType === "TRANSFER" ? ` · Batch: ${selectedBatch ? selectedBatch : "New Batch"}` : ""}
            </dd>
            {panNeeded && (
              <>
                <dt className="text-muted-foreground">PAN</dt>
                <dd className="font-mono font-medium">
                  {maskPanNo(panToSend || precheck.panMasked)}
                  {panToSend ? <span className="ml-2 font-sans text-xs text-muted-foreground">(will be saved to the member&apos;s KYC)</span> : null}
                </dd>
              </>
            )}
          </dl>
        ),
      })
      if (!confirmed) return

      setIsSubmitting(true)
      const res = await fetch("/api/savings/transactions", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountNumber: accountInfo.account_number,
          transactionType: "DEPOSIT",
          amount: toRupees(depositAmount),
          narration: narration || "Savings Deposit",
          voucherType,
          selectedBatch,
          ...(panToSend ? { pan: panToSend } : {}),
        }),
      })

      if (res.status === 401) {
        router.push("/login")
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const message = data.error || "Deposit failed. Please try again."
        if (data.code === "AMOUNT_INVALID") setAmountServerError(message)
        else if (data.code === "PAN_REQUIRED" || data.code === "PAN_INVALID" || data.code === "PAN_IN_USE") {
          setPanServerError(message)
          // The server found PAN is needed (e.g. another deposit was made meanwhile): reload the day's total
          fetchPrecheck(accountInfo.account_number)
        } else setFormError(message)
        return
      }

      // Update local balance
      setAccountInfo({
        ...accountInfo,
        available_balance: data.newBalance,
        clear_balance: data.newBalance,
      })

      setSuccessMessage(data.message)
      setSuccessOpen(true)

      clearDepositEntry()

      // Refresh transactions, and the day's cash total / PAN on file
      fetchTransactions(accountInfo.account_number)
      fetchPrecheck(accountInfo.account_number)
    } catch {
      setFormError("Deposit failed. Please try again.")
    } finally {
      setIsSubmitting(false)
      inFlightRef.current = false
    }
  }

  const handleReset = () => {
    setAccountNumber("")
    setAccountInfo(null)
    setSearchError("")
    setMembershipNo("")
    setMemberAccounts([])
    setSelectedMemberAccount("")
    setMemberSearchError("")
    clearDepositEntry()
    setTransactions([])
    precheckForRef.current = ""
    setPrecheck(null)
    setPrecheckError("")
  }

  const isActive = accountInfo?.account_status?.toUpperCase() === "ACTIVE"

  // Amount check, the same rules the server applies. Until the precheck loads, the
  // account's own scheme minimum / maximum are used.
  const limits: DepositLimits = precheck?.limits ?? depositLimitsOf({
    minimum_deposit: accountInfo?.minimum_deposit,
    maximum_deposit: accountInfo?.maximum_deposit,
  })
  const amountCheck = checkDepositAmount(amount, voucherType, limits)
  const showAmountError = (amountTouched || submitAttempted) && !amountCheck.ok
  const depositPaise: Paise = amountCheck.ok ? amountCheck.amount : ZERO_PAISE

  // PAN: cash deposits today (savings + FD/RD, this branch) incl. this one above ₹10 lakh
  const panNeeded = !!precheck && amountCheck.ok && isPanRequiredForDeposit(voucherType, precheck.cashToday, amountCheck.amount)
  const panError = panNeeded && !precheck?.panOnFile ? depositPanError(pan, precheck?.holderName) : null
  const showPanError = !!panError && (submitAttempted || pan.trim().length > 0)

  return (
    <DashboardWrapper>
      <div className="">
        <div className="">
          <main className="flex-1 bg-background p-6">
            {/* Header */}
            <div className="mb-6">
              <h1 className="text-3xl font-bold tracking-tight text-foreground">Savings Deposit</h1>
              <p className="text-muted-foreground">Deposit funds into a savings account</p>
            </div>

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21.25rem] xl:grid-cols-[minmax(0,1fr)_23.75rem]">
              {/* Left Column - Form */}
              <div className="min-w-0 space-y-4">
                {/* Step 1: Account Lookup */}
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-700">
                        1
                      </div>
                      <div>
                        <CardTitle className="text-lg">Account Information</CardTitle>
                        <CardDescription>Search by membership number or enter the account number directly</CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {/* Membership number lookup */}
                    <div className="space-y-2">
                      <Label htmlFor="membership-no">Membership Number</Label>
                      <LensInput
                        id="membership-no"
                        placeholder="Enter membership number"
                        value={membershipNo}
                        onChange={(e) => {
                          setMembershipNo(e.target.value)
                          if (memberAccounts.length > 0) {
                            setMemberAccounts([])
                            setSelectedMemberAccount("")
                          }
                          setMemberSearchError("")
                        }}
                        onBlur={() => {
                          // Skip when it's still the loaded account's own number (e.g. filled from Search),
                          // so leaving the field doesn't reset the selected account
                          if (accountInfo && String(accountInfo.membership_no) === membershipNo.trim()) return
                          if (membershipNo.trim() && !isMemberSearching) handleMemberLookup()
                        }}
                        onKeyDown={(e) => e.key === "Enter" && handleMemberLookup()}
                        autoComplete="off"
                        busy={isMemberSearching || isSearching}
                        onLensClick={() => setSearchDialogOpen(true)}
                        lensLabel="Search savings account"
                      />
                      {isMemberSearching && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Looking up accounts...
                        </div>
                      )}
                      {memberSearchError && <p className="text-sm text-red-500">{memberSearchError}</p>}
                      {memberAccounts.length > 1 && (
                        <div className="space-y-1.5">
                          <Label htmlFor="member-account-select" className="text-xs text-muted-foreground">
                            {memberAccounts.length} accounts found — select one to continue
                          </Label>
                          <Select value={selectedMemberAccount} onValueChange={handleMemberAccountSelect}>
                            <SelectTrigger id="member-account-select">
                              <SelectValue placeholder="Choose a savings account..." />
                            </SelectTrigger>
                            <SelectContent>
                              {memberAccounts.map((acc) => (
                                <SelectItem key={acc.account_number} value={acc.account_number}>
                                  <span className="font-mono">{acc.account_number}</span>
                                  <span className="ml-2 text-muted-foreground">— {acc.scheme_name}</span>
                                  <span className="ml-2 text-teal-600">{formatCurrency(acc.available_balance)}</span>
                                  <span className="ml-2 text-xs text-muted-foreground">({acc.account_status})</span>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>

                    {/* <div className="flex items-center gap-3">
                      <div className="flex-1 border-t" />
                      <span className="text-xs text-muted-foreground">or</span>
                      <div className="flex-1 border-t" />
                    </div> */}

                    {/* <div className="space-y-2">
                      <Label htmlFor="account-no">Account Number</Label>
                      <div className="flex gap-2">
                        <Input
                          id="account-no"
                          placeholder="Enter savings account number"
                          value={accountNumber}
                          onChange={(e) => {
                            setAccountNumber(e.target.value)
                            if (accountInfo) {
                              setAccountInfo(null)
                              setSearchError("")
                            }
                            if (memberAccounts.length > 0) {
                              setMemberAccounts([])
                              setSelectedMemberAccount("")
                              setMemberSearchError("")
                            }
                          }}
                          onBlur={handleAccountBlur}
                          onKeyDown={(e) => e.key === "Enter" && handleAccountSearch()}
                          className="flex-1"
                        />
                        <Button
                          variant="outline"
                          onClick={() => setSearchDialogOpen(true)}
                          className="gap-2 bg-transparent"
                        >
                          <Search className="h-4 w-4" />
                          Search
                        </Button>
                      </div>
                      {isSearching && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Loading account details...
                        </div>
                      )}
                      {searchError && <p className="text-sm text-red-500">{searchError}</p>}
                    </div> */}

                    {/*{accountInfo && (
                      // <div className={`rounded-lg border p-4 ${isActive ? "border-teal-200 bg-teal-50/50" : "border-amber-200 bg-amber-50/50"}`}>
                      //   <div className="mb-3 flex items-center gap-2">
                      //     <CheckCircle2 className={`h-5 w-5 ${isActive ? "text-teal-600" : "text-amber-600"}`} />
                      //     <span className={`font-medium ${isActive ? "text-teal-700" : "text-amber-700"}`}>Account Found</span>
                      //     <Badge variant="outline" className={`ml-auto ${isActive ? "border-teal-300 text-teal-700" : "border-amber-300 text-amber-700"}`}>
                      //       {accountInfo.account_status}
                      //     </Badge>
                      //   </div>
                      //   <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                      //     <div>
                      //       <p className="text-xs text-muted-foreground">Account Holder</p>
                      //       <p className="text-sm font-medium">{accountInfo.full_name}</p>
                      //     </div>
                      //     <div>
                      //       <p className="text-xs text-muted-foreground">Membership No</p>
                      //       <p className="text-sm font-mono font-medium">{accountInfo.membership_no}</p>
                      //     </div>
                      //     <div>
                      //       <p className="text-xs text-muted-foreground">Scheme</p>
                      //       <p className="text-sm font-medium">{accountInfo.scheme_name}</p>
                      //     </div>
                      //     <div>
                      //       <p className="text-xs text-muted-foreground">Available Balance</p>
                      //       <p className="text-sm font-semibold text-teal-600">{formatCurrency(accountInfo.available_balance)}</p>
                      //     </div>
                      //     <div>
                      //       <p className="text-xs text-muted-foreground">Mobile</p>
                      //       <p className="text-sm font-medium">{accountInfo.mobile_no || "---"}</p>
                      //     </div>
                      //     <div>
                      //       <p className="text-xs text-muted-foreground">Member Type</p>
                      //       <p className="text-sm font-medium">{accountInfo.member_type || "---"}</p>
                      //     </div>
                      //   </div>
                      // </div>
                    )}*/}
                  </CardContent>
                </Card>

                {/* Step 2: Deposit Details */}
                <Card className={cn("shadow-none", (!accountInfo || !isActive) && "pointer-events-none opacity-50")}>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-700">
                        2
                      </div>
                      <div>
                        <CardTitle className="text-lg">Deposit Details</CardTitle>
                        <CardDescription>Enter the deposit amount and transaction details</CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {!isActive && accountInfo && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700">
                        Transactions are only allowed on active accounts. Current status: <strong>{accountInfo.account_status}</strong>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="voucher-type">Transaction Type <span className="text-red-600">*</span></Label>
                        <Select
                          value={voucherType || ""}
                          onValueChange={(value) => {
                            setVoucherType(value === "CASH" ? "CASH" : value === "TRANSFER" ? "TRANSFER" : "")
                            setAmountServerError("")
                            setPanServerError("")
                            if (value !== "TRANSFER") {
                              setSelectedBatch(0)
                            }
                          }}
                        >
                          <SelectTrigger id="voucher-type" className="w-full border-slate-300 text-base data-[size=default]:h-12 dark:border-input">
                            <SelectValue placeholder="Select type" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="CASH">Cash</SelectItem>
                            <SelectItem value="TRANSFER">Transfer</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="deposit-amount">Deposit Amount (INR) <span className="text-red-600">*</span></Label>
                        <Input
                          id="deposit-amount"
                          className="h-12 border-slate-300 text-base md:text-base dark:border-input"
                          type="amount"
                          min="0"
                          step="0.01"
                          placeholder="Enter deposit amount"
                          value={amount}
                          onChange={(e) => {
                            setAmount(e.target.value)
                            setAmountServerError("")
                            setPanServerError("")
                          }}
                          onBlur={() => setAmountTouched(true)}
                          aria-invalid={showAmountError || !!amountServerError}
                          aria-describedby="deposit-amount-help"
                        />
                        <div id="deposit-amount-help" aria-live="polite" className="space-y-1">
                          {showAmountError && !amountCheck.ok ? (
                            <p className="text-sm text-red-500">{amountCheck.error}</p>
                          ) : amountServerError ? (
                            <p className="text-sm text-red-500">{amountServerError}</p>
                          ) : amountCheck.ok ? (
                            <p className="text-sm font-semibold text-teal-700 dark:text-teal-400">{depositAmountInWords(amountCheck.amount)}</p>
                          ) : null}
                          {limits.maximum > 0 ? (
                            <p className="text-sm text-muted-foreground">Maximum {formatCurrency(toRupees(limits.maximum))}</p>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {precheckError && (
                      <p className="text-sm text-red-500" role="alert">
                        {precheckError}{" "}
                        <button
                          type="button"
                          className="underline underline-offset-2"
                          onClick={() => accountInfo && fetchPrecheck(accountInfo.account_number)}
                        >
                          Retry
                        </button>
                      </p>
                    )}

                    {/* PAN: cash deposits today will be above ₹10 lakh */}
                    {panNeeded && precheck && (
                      precheck.panOnFile ? (
                        <div className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-700">
                          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            Cash deposits today are above ₹10,00,000.00. PAN on file:{" "}
                            <span className="font-mono font-semibold">{precheck.panMasked}</span>
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                          <p className="text-sm text-amber-800">
                            The member&apos;s cash deposits today ({formatCurrency(toRupees(precheck.cashToday))} already, plus this deposit)
                            are above ₹10,00,000.00. PAN is required, and will be saved to the member&apos;s KYC.
                          </p>
                          <div className="max-w-xs space-y-1.5">
                            <Label htmlFor="deposit-pan">PAN *</Label>
                            <Input
                              id="deposit-pan"
                              placeholder="ABCDE1234F"
                              value={pan}
                              maxLength={10}
                              autoComplete="off"
                              spellCheck={false}
                              className="font-mono uppercase"
                              onChange={(e) => {
                                setPan(normalizePan(e.target.value))
                                setPanServerError("")
                              }}
                              aria-invalid={showPanError || !!panServerError}
                              aria-describedby="deposit-pan-error"
                            />
                            <p id="deposit-pan-error" aria-live="polite" className="text-sm text-red-500">
                              {showPanError ? panError : panServerError}
                            </p>
                          </div>
                        </div>
                      )
                    )}
                    {!panNeeded && panServerError && <p className="text-sm text-red-500">{panServerError}</p>}

                    {/* GL Batch Selection - only for TRANSFER */}
                    {voucherType === "TRANSFER" && (
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label className="text-sm font-medium">GL Batch ID</Label>
                          <div className="flex gap-2">
                            <Input
                              id="gl-batch-id"
                              value={selectedBatch && selectedBatch !== 0 ? selectedBatch : "New Batch"}
                              readOnly
                              placeholder="Select or create batch"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              className="bg-transparent"
                              onClick={() => {
                                fetchIncompleteBatches()
                                setIsBatchPopupOpen(true)
                              }}
                            >
                              Select
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label htmlFor="txn-narration">Narration</Label>
                      <Textarea
                        id="txn-narration"
                        placeholder="e.g. Cash Deposit, Transfer from other account"
                        rows={2}
                        className="border-slate-300 text-base md:text-base dark:border-input"
                        value={narration}
                        onChange={(e) => setNarration(e.target.value)}
                      />
                    </div>

                    {formError && <p className="text-sm text-red-500">{formError}</p>}
                  </CardContent>
                </Card>

                {/* Step 3: Recent Transactions */}
                {accountInfo && (
                  <Card className="shadow-none">
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-700">
                            3
                          </div>
                          <div>
                            <CardTitle className="text-lg">Recent Transactions</CardTitle>
                            <CardDescription>Last 10 transactions on this account</CardDescription>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          onClick={() => fetchTransactions(accountInfo.account_number)}
                          disabled={isLoadingTxns}
                          className={OUTLINE_BUTTON}
                        >
                          {isLoadingTxns && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                          Refresh
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {isLoadingTxns ? (
                        <div className="flex items-center justify-center py-8">
                          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                        </div>
                      ) : transactions.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-8 text-center">
                          <History className="h-8 w-8 text-muted-foreground" />
                          <p className="mt-2 text-sm text-muted-foreground">No transactions found.</p>
                        </div>
                      ) : (
                        <SavingsTransactionsTable transactions={transactions} />
                      )}
                    </CardContent>
                  </Card>
                )}

              </div>

              {/* Right Column - Summary Sidebar */}
              <div className="min-w-0 space-y-4">
                {/* Member Summary */}
                <MemberSummaryCard memberInfo={summaryMember} variant="compact" />

                {/* Deposit Summary — just below Member Summary */}
                <Card className="gap-4 shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base">Deposit Summary</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <dl className={SUMMARY_ROWS}>
                      <dt className="text-muted-foreground">Current Balance</dt>
                      <dd className="font-semibold tabular-nums">
                        {accountInfo ? formatCurrency(toRupees(paiseOf(accountInfo.available_balance))) : "---"}
                      </dd>
                      <dt className="text-muted-foreground">Deposit Amount</dt>
                      <dd className="font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                        {formatCurrency(toRupees(depositPaise))}
                      </dd>
                    </dl>
                    <div className="mt-4 border-t pt-4">
                      <p className="text-sm text-muted-foreground">Balance After Deposit</p>
                      <p className="text-2xl font-bold tabular-nums text-teal-700 dark:text-teal-400">
                        {accountInfo && amountCheck.ok
                          ? formatCurrency(toRupees((paiseOf(accountInfo.available_balance) + amountCheck.amount) as Paise))
                          : "---"}
                      </p>
                    </div>
                    {isLoadingPrecheck && (
                      <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Checking deposit limits…
                      </p>
                    )}
                  </CardContent>
                </Card>

                {/* Scheme Info */}
                <Card className="gap-4 shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base">Scheme Details</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {accountInfo ? (
                      <dl className={SUMMARY_ROWS}>
                        <dt className="text-muted-foreground">Scheme</dt>
                        <dd className="font-semibold break-words">{accountInfo.scheme_name}</dd>
                        <dt className="text-muted-foreground">Interest Rate</dt>
                        <dd className="font-semibold tabular-nums">{formatRate(accountInfo.interest_rate)}</dd>
                        <dt className="text-muted-foreground">Min Balance</dt>
                        <dd className="font-semibold tabular-nums">
                          {accountInfo.min_balance != null ? formatCurrency(toRupees(paiseOf(accountInfo.min_balance))) : "---"}
                        </dd>
                        <dt className="text-muted-foreground">Opening Date</dt>
                        <dd className="font-semibold tabular-nums">{formatDate(accountInfo.opening_date)}</dd>
                      </dl>
                    ) : (
                      <p className="text-sm text-muted-foreground">Select an account to see scheme</p>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>

            {/* Reset / Cancel / Process Deposit — always visible at the bottom (KAN-259) */}
            {/* Edge to edge: cancels this page's and the dashboard's p-6 */}
            <StickyActionBar className="bg-card supports-[backdrop-filter]:bg-card -bottom-6 -mx-12 -mb-12 rounded-none border-x-0 border-b-0 px-12 shadow-[0_-2px_8px_rgb(0_0_0/0.06)]">
              <Button variant="outline" onClick={handleReset} className={OUTLINE_BUTTON}>
                Reset
              </Button>
              <Button variant="outline" onClick={() => router.push("/savings")} className={OUTLINE_BUTTON}>
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={!accountInfo || !isActive || !amount || isSubmitting}
                aria-busy={isSubmitting}
                className="h-11 bg-teal-700 px-4 text-base font-semibold text-white hover:bg-teal-800"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Processing...
                  </>
                ) : (
                  "Process Deposit"
                )}
              </Button>
            </StickyActionBar>

            {/* Account Search Dialog */}
            <SavingsAccountLookupDialog
              open={searchDialogOpen}
              onOpenChange={setSearchDialogOpen}
              typedMembershipNo={membershipNo}
              onSelect={handleSelectAccount}
            />

            {/* Success Dialog */}
            <AlertDialog open={successOpen} onOpenChange={setSuccessOpen}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="flex items-center gap-2 text-teal-600">
                    <CheckCircle2 className="h-6 w-6" />
                    Deposit Successful!
                  </AlertDialogTitle>
                  <AlertDialogDescription asChild>
                    <div className="text-base">
                      <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-4">
                        <p className="text-sm text-teal-700">{successMessage}</p>
                        {accountInfo && (
                          <p className="mt-2 text-sm text-teal-700">
                            Account: <span className="font-mono font-semibold">{accountInfo.account_number}</span> | 
                            Member: {accountInfo.full_name}
                          </p>
                        )}
                      </div>
                    </div>
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter className="gap-2 sm:justify-end">
                  <AlertDialogAction
                    onClick={() => setSuccessOpen(false)}
                    className="bg-transparent border border-input hover:bg-accent text-foreground"
                  >
                    Continue Depositing
                  </AlertDialogAction>
                  <AlertDialogAction
                    onClick={() => router.push("/savings")}
                    className="bg-teal-600 hover:bg-teal-700 text-white"
                  >
                    Go to Savings
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            {/* GL Batch Selection Dialog */}
            <Dialog open={isBatchPopupOpen} onOpenChange={setIsBatchPopupOpen}>
              <DialogContent className="max-w-2xl">
                <DialogHeader>
                  <DialogTitle>Select Incomplete GL Batch</DialogTitle>
                </DialogHeader>
                <div className="max-h-[400px] overflow-y-auto">
                  {incompleteBatches.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">No incomplete batches found. A new batch will be created.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Batch ID</TableHead>
                          <TableHead>Total Debit</TableHead>
                          <TableHead>Total Credit</TableHead>
                          <TableHead>Difference</TableHead>
                          <TableHead className="text-right">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {incompleteBatches.map((b) => (
                          <TableRow key={b.batch_id}>
                            <TableCell>{b.batch_id}</TableCell>
                            <TableCell>{formatCurrency(b.total_debit)}</TableCell>
                            <TableCell>{formatCurrency(b.total_credit)}</TableCell>
                            <TableCell className="text-red-600">{formatCurrency(b.difference)}</TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                className="bg-transparent"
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
                  )}
                </div>
                <div className="flex justify-end gap-2 pt-4">
                  <Button
                    variant="outline"
                    className="bg-transparent"
                    onClick={() => {
                      setSelectedBatch(0)
                      setIsBatchPopupOpen(false)
                    }}
                  >
                    New Batch
                  </Button>
                  <Button variant="outline" className="bg-transparent" onClick={() => setIsBatchPopupOpen(false)}>
                    Cancel
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </main>
        </div>
      </div>
    </DashboardWrapper>
  )
}
