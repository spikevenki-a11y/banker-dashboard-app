"use client"

import { formatDate as formatDisplayDate } from "@/lib/date-format"
import { useState, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  ArrowLeft,
  Search,
  Loader2,
  CheckCircle2,
  Landmark,
  Plus,
  TrendingDown,
  TrendingUp,
  Calendar,
  IndianRupee,
  Percent,
  FileText,
  RefreshCw,
  Eye,
  Banknote,
  CreditCard,
} from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { formatCurrency } from "@/lib/number-format"

type BorrowingAccount = {
  id: string
  account_number: string
  borrowing_head?: string | number | null
  borrowing_agency: string
  investment_head: string | null
  branch_id: number
  type_of_borrowing: string
  description: string
  amount_sanctioned: number
  ledger_balance: number
  date_of_sanction: string
  purpose: string
  rate_of_interest: number
  interest_payable: number
  moratorium_interest: boolean
  number_of_installments: number
  installment_months: number
  moratorium_months: number
  installment_amount: number
  installment_start_date: string
  repayment_type: string
  repayment_start_date: string
  reference_number: string
  status: string
  created_by: string
  created_date: string
  outstanding_balance: number
}

type BorrowingTransaction = {
  id: string
  branch_id: number
  transaction_date: string
  voucher_no: string
  transaction_type: string
  account_number: string
  drawal_amount: number
  repayment_amount: number
  charge_amount: number
  iod_amount: number
  penal_interest_amount: number
  interest_amount: number
  ledger_balance_amount: number
  last_interest_paid_date: string
  voucher_type: string
  status: string
  created_by: string
  created_date: string
}

type VoucherDetails = {
  transactionType: "open" | "drawal" | "repayment"
  voucherNo?: string | number
  batchId?: string | number
  transactionDate: string
  voucherType?: string
  ledgerName?: string
  accountNumber: string
  borrowingAgency?: string
  // Account opening
  typeOfBorrowing?: string
  amountSanctioned?: number
  // Drawal
  drawalAmount?: number
  // Repayment breakdown
  repaymentAmount?: number
  principalPaid?: number
  interestPaid?: number
  otherCharges?: number
  accountStatus?: string
  newBalance?: number
}

function formatDate(d: string) {
  if (!d) return "---"
  return formatDisplayDate(d)
}

export default function BorrowingsPage() {
  const router = useRouter()
  const { user } = useAuth()

  const [activeTab, setActiveTab] = useState("accounts")
  const [isLoading, setIsLoading] = useState(true)
  const [accounts, setAccounts] = useState<BorrowingAccount[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")

  // Ledger accounts for Select Ledger dropdown
  const [ledgerAccounts, setLedgerAccounts] = useState<{ accountcode: number; accountname: string }[]>([])

  // Account Opening Form
  const [borrowingAgency, setBorrowingAgency] = useState("")
  const [typeOfBorrowing, setTypeOfBorrowing] = useState("")
  const [description, setDescription] = useState("")
  const [amountSanctioned, setAmountSanctioned] = useState("")
  const [dateOfSanction, setDateOfSanction] = useState("")
  const [purpose, setPurpose] = useState("")
  const [rateOfInterest, setRateOfInterest] = useState("")
  const [numberOfInstallments, setNumberOfInstallments] = useState("")
  const [installmentMonths, setInstallmentMonths] = useState("")
  const [moratoriumMonths, setMoratoriumMonths] = useState("0")
  const [installmentAmount, setInstallmentAmount] = useState("")
  const [installmentStartDate, setInstallmentStartDate] = useState("")
  const [repaymentType, setRepaymentType] = useState("MONTHLY")
  const [repaymentStartDate, setRepaymentStartDate] = useState("")
  const [referenceNumber, setReferenceNumber] = useState("")
  const [moratoriumInterest, setMoratoriumInterest] = useState(false)

  // Drawal Form
  const [drawalLedger, setDrawalLedger] = useState("")
  const [drawalAccount, setDrawalAccount] = useState("")
  const [drawalAmount, setDrawalAmount] = useState("")
  const [drawalDate, setDrawalDate] = useState("")
  const [drawalVoucher, setDrawalVoucher] = useState("")
  const [drawalTransactionType, setDrawalTransactionType] = useState("CASH")
  const [selectedDrawalAccount, setSelectedDrawalAccount] = useState<BorrowingAccount | null>(null)
  const [isLookingUpDrawal, setIsLookingUpDrawal] = useState(false)

  // Repayment Form
  const [repaymentLedger, setRepaymentLedger] = useState("")
  const [repaymentAccount, setRepaymentAccount] = useState("")
  const [repaymentAmount, setRepaymentAmount] = useState("")
  const [repaymentDate, setRepaymentDate] = useState("")
  const [repaymentVoucher, setRepaymentVoucher] = useState("")
  const [repaymentTransactionType, setRepaymentTransactionType] = useState("CASH")
  const [principalAmount, setPrincipalAmount] = useState("")
  const [interestAmountPaid, setInterestAmountPaid] = useState("")
  const [chargeAmount, setChargeAmount] = useState("0")
  const [iodAmount, setIodAmount] = useState("0")
  const [penalInterestAmount, setPenalInterestAmount] = useState("0")
  const [selectedRepaymentAccount, setSelectedRepaymentAccount] = useState<BorrowingAccount | null>(null)
  const [isLookingUpRepayment, setIsLookingUpRepayment] = useState(false)
  const [lookupError, setLookupError] = useState("")

  // GL batch for Transfer vouchers (0 = new batch), same as the other transaction modules
  const [drawalBatch, setDrawalBatch] = useState<number>(0)
  const [repaymentBatch, setRepaymentBatch] = useState<number>(0)
  const [isBatchPopupOpen, setIsBatchPopupOpen] = useState(false)
  const [batchPopupTarget, setBatchPopupTarget] = useState<"drawal" | "repayment">("drawal")
  const [incompleteBatches, setIncompleteBatches] = useState<
    { batch_id: number; total_debit: number; total_credit: number; difference: number }[]
  >([])

  const fetchIncompleteBatches = async () => {
    try {
      const res = await fetch("/api/fas/incomplete-batches", { credentials: "include" })
      const data = await res.json()
      if (res.ok && data.data) setIncompleteBatches(data.data)
    } catch {
      // silent
    }
  }

  const openBatchPopup = (target: "drawal" | "repayment") => {
    setBatchPopupTarget(target)
    fetchIncompleteBatches()
    setIsBatchPopupOpen(true)
  }

  const chooseBatch = (batchId: number) => {
    if (batchPopupTarget === "drawal") setDrawalBatch(batchId)
    else setRepaymentBatch(batchId)
    setIsBatchPopupOpen(false)
  }

  // Account search popup (shared by Record Drawal and Record Repayment)
  const [isAccountSearchOpen, setIsAccountSearchOpen] = useState(false)
  const [accountSearchTarget, setAccountSearchTarget] = useState<"drawal" | "repayment">("repayment")
  const [searchLedger, setSearchLedger] = useState("")
  const [searchName, setSearchName] = useState("")
  const [searchAccountNo, setSearchAccountNo] = useState("")
  const [searchOpenDate, setSearchOpenDate] = useState("")
  const [searchResults, setSearchResults] = useState<BorrowingAccount[]>([])
  const [isSearchingAccounts, setIsSearchingAccounts] = useState(false)
  const [hasSearchedAccounts, setHasSearchedAccounts] = useState(false)
  const [searchValidationError, setSearchValidationError] = useState("")

  // Transaction history
  const [transactions, setTransactions] = useState<BorrowingTransaction[]>([])
  const [selectedAccountForHistory, setSelectedAccountForHistory] = useState<BorrowingAccount | null>(null)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false)
  const [isLoadingHistory, setIsLoadingHistory] = useState(false)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState("")
  const [successOpen, setSuccessOpen] = useState(false)
  const [voucherDetails, setVoucherDetails] = useState<VoucherDetails | null>(null)

  // Fetch accounts
  const fetchAccounts = useCallback(async () => {
    try {
      setIsLoading(true)
      const params = new URLSearchParams()
      if (statusFilter !== "all") params.append("status", statusFilter)
      if (searchQuery) params.append("accountNumber", searchQuery)

      const res = await fetch(`/api/borrowings?${params}`)
      const data = await res.json()

      if (data.error) throw new Error(data.error)
      setAccounts(data.accounts || [])
    } catch (error: any) {
      console.error("Failed to fetch accounts:", error)
    } finally {
      setIsLoading(false)
    }
  }, [statusFilter, searchQuery])

  // Fetch login date
  const fetchLoginDate = async () => {
    try {
      const res = await fetch("/api/fas/get-login-date", { credentials: "include" })
      const data = await res.json()
      if (data.businessDate) {
        setDateOfSanction(data.businessDate)
        setDrawalDate(data.businessDate)
        setRepaymentDate(data.businessDate)
        setInstallmentStartDate(data.businessDate)
        setRepaymentStartDate(data.businessDate)
      }
    } catch (err) {
      console.error("Failed to fetch date", err)
    }
  }

  useEffect(() => {
    fetchAccounts()
    fetchLoginDate()
    fetch("/api/borrowings/ledger-accounts")
      .then((r) => r.json())
      .then((data) => { if (data.accounts) setLedgerAccounts(data.accounts) })
      .catch(console.error)
  }, [fetchAccounts])

  // Fetch transaction history
  const fetchTransactionHistory = async (account: BorrowingAccount) => {
    setSelectedAccountForHistory(account)
    setIsHistoryOpen(true)
    setIsLoadingHistory(true)
    
    try {
      const res = await fetch(`/api/borrowings?type=transactions&accountNumber=${account.account_number}`)
      const data = await res.json()
      
      if (data.error) throw new Error(data.error)
      setTransactions(data.transactions || [])
    } catch (error: any) {
      console.error("Failed to fetch transactions:", error)
    } finally {
      setIsLoadingHistory(false)
    }
  }

  // Apply a looked-up borrowing account to the drawal form. As in Repayment, the
  // ledger is derived from the account's borrowing head, so the drawal payload is unchanged.
  const applyDrawalAccount = (account: BorrowingAccount) => {
    setDrawalAccount(account.account_number)
    setDrawalLedger(account.borrowing_head != null ? String(account.borrowing_head) : "")
    setSelectedDrawalAccount(account)
  }

  const clearDrawalAccount = () => {
    setSelectedDrawalAccount(null)
    setDrawalLedger("")
  }

  // Typing in the account number field invalidates any loaded account
  const handleDrawalAccountInput = (value: string) => {
    setDrawalAccount(value)
    if (selectedDrawalAccount && selectedDrawalAccount.account_number !== value.trim()) clearDrawalAccount()
  }

  // Look up a borrowing account by exact account number (on blur / Enter)
  const lookupDrawalAccount = async (rawAccountNumber: string) => {
    const accountNumber = rawAccountNumber.trim()
    if (!accountNumber) {
      clearDrawalAccount()
      return
    }
    if (selectedDrawalAccount?.account_number === accountNumber) return

    setIsLookingUpDrawal(true)
    try {
      const res = await fetch(`/api/borrowings?accountNumber=${encodeURIComponent(accountNumber)}`)
      const data = await res.json()
      if (data.error) throw new Error(data.error)

      const match = (data.accounts || []).find(
        (a: BorrowingAccount) => a.account_number?.toLowerCase() === accountNumber.toLowerCase()
      )
      if (!match) {
        clearDrawalAccount()
        setLookupError(`No borrowing account found with account number "${accountNumber}".`)
        return
      }
      if (match.status !== "ACTIVE") {
        clearDrawalAccount()
        setLookupError(`Borrowing account "${accountNumber}" is ${match.status?.toLowerCase() || "inactive"}. Drawals can only be recorded for active accounts.`)
        return
      }
      applyDrawalAccount(match)
    } catch (error: any) {
      clearDrawalAccount()
      setLookupError(error.message || "Failed to load borrowing account details.")
    } finally {
      setIsLookingUpDrawal(false)
    }
  }

  // Apply a looked-up borrowing account to the repayment form.
  // The ledger is derived from the account's borrowing head so the
  // repayment submission payload stays unchanged.
  const applyRepaymentAccount = (account: BorrowingAccount) => {
    setRepaymentAccount(account.account_number)
    setRepaymentLedger(account.borrowing_head != null ? String(account.borrowing_head) : "")
    setSelectedRepaymentAccount(account)
  }

  // Typing in the account number field invalidates any loaded account
  const handleRepaymentAccountInput = (value: string) => {
    setRepaymentAccount(value)
    if (selectedRepaymentAccount && selectedRepaymentAccount.account_number !== value.trim()) {
      setSelectedRepaymentAccount(null)
      setRepaymentLedger("")
    }
  }

  // Look up a borrowing account by exact account number (on blur / Enter)
  const lookupRepaymentAccount = async (rawAccountNumber: string) => {
    const accountNumber = rawAccountNumber.trim()
    if (!accountNumber) {
      setSelectedRepaymentAccount(null)
      setRepaymentLedger("")
      return
    }
    if (selectedRepaymentAccount?.account_number === accountNumber) return

    setIsLookingUpRepayment(true)
    try {
      const res = await fetch(`/api/borrowings?accountNumber=${encodeURIComponent(accountNumber)}`)
      const data = await res.json()
      if (data.error) throw new Error(data.error)

      const match = (data.accounts || []).find(
        (a: BorrowingAccount) => a.account_number?.toLowerCase() === accountNumber.toLowerCase()
      )
      if (!match) {
        setSelectedRepaymentAccount(null)
        setRepaymentLedger("")
        setLookupError(`No borrowing account found with account number "${accountNumber}".`)
        return
      }
      if (match.status !== "ACTIVE") {
        setSelectedRepaymentAccount(null)
        setRepaymentLedger("")
        setLookupError(`Borrowing account "${accountNumber}" is ${match.status?.toLowerCase() || "inactive"}. Repayments can only be recorded for active accounts.`)
        return
      }
      applyRepaymentAccount(match)
    } catch (error: any) {
      setSelectedRepaymentAccount(null)
      setRepaymentLedger("")
      setLookupError(error.message || "Failed to load borrowing account details.")
    } finally {
      setIsLookingUpRepayment(false)
    }
  }

  // Normalise a date value from the API to YYYY-MM-DD (local time)
  const toYmd = (d: string | null | undefined) => {
    if (!d) return ""
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d
    const dt = new Date(d)
    if (isNaN(dt.getTime())) return String(d).slice(0, 10)
    const m = String(dt.getMonth() + 1).padStart(2, "0")
    const day = String(dt.getDate()).padStart(2, "0")
    return `${dt.getFullYear()}-${m}-${day}`
  }

  const getLedgerName = (code: string | number | null | undefined) =>
    code != null ? ledgerAccounts.find((l) => String(l.accountcode) === String(code))?.accountname ?? "" : ""

  const openAccountSearch = (target: "drawal" | "repayment") => {
    setAccountSearchTarget(target)
    setSearchAccountNo((target === "drawal" ? drawalAccount : repaymentAccount).trim())
    setSearchValidationError("")
    setIsAccountSearchOpen(true)
  }

  const resetAccountSearch = () => {
    setSearchLedger("")
    setSearchName("")
    setSearchAccountNo("")
    setSearchOpenDate("")
    setSearchResults([])
    setHasSearchedAccounts(false)
    setSearchValidationError("")
  }

  // Search active borrowing accounts using any combination of filters
  const searchBorrowingAccounts = async () => {
    const name = searchName.trim().toLowerCase()
    const accNo = searchAccountNo.trim()
    if (!searchLedger && !name && !accNo && !searchOpenDate) {
      setSearchValidationError("Enter at least one search criterion.")
      return
    }

    setSearchValidationError("")
    setIsSearchingAccounts(true)
    try {
      const params = new URLSearchParams({ status: "ACTIVE" })
      if (accNo) params.append("accountNumber", accNo)
      const res = await fetch(`/api/borrowings?${params}`)
      const data = await res.json()
      if (data.error) throw new Error(data.error)

      const results = (data.accounts || []).filter((a: BorrowingAccount) => {
        if (searchLedger && String(a.borrowing_head ?? "") !== searchLedger) return false
        if (searchOpenDate && toYmd(a.date_of_sanction) !== searchOpenDate) return false
        if (name) {
          const haystack = [
            getLedgerName(a.borrowing_head),
            a.borrowing_agency,
            a.description,
            a.purpose,
            a.reference_number,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
          if (!haystack.includes(name)) return false
        }
        return true
      })
      setSearchResults(results)
    } catch (error: any) {
      setSearchResults([])
      setSearchValidationError(error.message || "Failed to search borrowing accounts.")
    } finally {
      setHasSearchedAccounts(true)
      setIsSearchingAccounts(false)
    }
  }

  const selectSearchedAccount = (account: BorrowingAccount) => {
    if (accountSearchTarget === "drawal") applyDrawalAccount(account)
    else applyRepaymentAccount(account)
    setIsAccountSearchOpen(false)
  }

  // Calculate principal automatically
  useEffect(() => {
    if (repaymentAmount) {
      const total = parseFloat(repaymentAmount) || 0
      const interest = parseFloat(interestAmountPaid) || 0
      const charge = parseFloat(chargeAmount) || 0
      const iod = parseFloat(iodAmount) || 0
      const penal = parseFloat(penalInterestAmount) || 0
      const principal = total - interest - charge - iod - penal
      setPrincipalAmount(principal > 0 ? principal.toFixed(2) : "0")
    }
  }, [repaymentAmount, interestAmountPaid, chargeAmount, iodAmount, penalInterestAmount])

  // Submit account opening
  const submitAccountOpening = async () => {
    if (!typeOfBorrowing || !amountSanctioned || !dateOfSanction) {
      setFormError("Please fill all required fields")
      return
    }

    setIsSubmitting(true)
    setFormError("")

    try {
      const res = await fetch("/api/borrowings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "open_account",
          borrowing_agency: borrowingAgency,
          type_of_borrowing: typeOfBorrowing,
          description,
          amount_sanctioned: parseFloat(amountSanctioned),
          date_of_sanction: dateOfSanction,
          purpose,
          rate_of_interest: parseFloat(rateOfInterest) || 0,
          number_of_installments: parseInt(numberOfInstallments) || null,
          installment_months: parseInt(installmentMonths) || null,
          moratorium_months: parseInt(moratoriumMonths) || 0,
          installment_amount: parseFloat(installmentAmount) || null,
          installment_start_date: installmentStartDate || null,
          repayment_type: repaymentType,
          repayment_start_date: repaymentStartDate || null,
          reference_number: referenceNumber,
          moratorium_interest: moratoriumInterest
        })
      })

      const data = await res.json()
      if (data.error) throw new Error(data.error)

      setVoucherDetails({
        transactionType: "open",
        transactionDate: dateOfSanction,
        accountNumber: data.account_number,
        borrowingAgency: borrowingAgency,
        typeOfBorrowing: typeOfBorrowing,
        amountSanctioned: parseFloat(amountSanctioned),
      })
      setSuccessOpen(true)
      resetAccountForm()
      fetchAccounts()
    } catch (error: any) {
      setFormError(error.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  // Submit drawal
  const submitDrawal = async () => {
    if (!drawalLedger || !drawalAccount || !drawalAmount || !drawalDate) {
      setFormError("Please fill all required fields")
      return
    }

    setIsSubmitting(true)
    setFormError("")

    try {
      const res = await fetch("/api/borrowings/drawal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "drawal",
          ledger_account: drawalLedger,
          account_number: drawalAccount,
          drawal_amount: parseFloat(drawalAmount),
          transaction_date: drawalDate,
          voucher_no: drawalVoucher,
          voucher_type: drawalTransactionType,
          selected_batch: drawalTransactionType === "TRANSFER" ? drawalBatch : 0
        })
      })

      const data = await res.json()
      if (data.error) throw new Error(data.error)

      const ledgerName = ledgerAccounts.find(l => String(l.accountcode) === drawalLedger)?.accountname ?? drawalLedger
      setVoucherDetails({
        transactionType: "drawal",
        voucherNo: data.voucher_no,
        batchId: data.batch_id,
        transactionDate: drawalDate,
        voucherType: drawalTransactionType,
        ledgerName,
        accountNumber: drawalAccount,
        borrowingAgency: selectedDrawalAccount?.borrowing_agency ?? "",
        drawalAmount: parseFloat(drawalAmount),
        newBalance: data.new_balance,
      })
      setSuccessOpen(true)
      resetDrawalForm()
      fetchAccounts()
    } catch (error: any) {
      setFormError(error.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  // Submit repayment
  const submitRepayment = async () => {
    if (!selectedRepaymentAccount || !repaymentLedger) {
      setFormError("Please enter a valid borrowing account number")
      return
    }
    if (!repaymentAccount || !repaymentAmount || !repaymentDate) {
      setFormError("Please fill all required fields")
      return
    }

    setIsSubmitting(true)
    setFormError("")

    try {
      const res = await fetch("/api/borrowings/repayment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ledger_account: repaymentLedger,
          account_number: repaymentAccount,
          repayment_amount: parseFloat(repaymentAmount),
          transaction_date: repaymentDate,
          voucher_no: repaymentVoucher,
          voucher_type: repaymentTransactionType,
          selected_batch: repaymentTransactionType === "TRANSFER" ? repaymentBatch : 0,
          principal_amount: parseFloat(principalAmount) || 0,
          interest_amount: parseFloat(interestAmountPaid) || 0,
          charge_amount: parseFloat(chargeAmount) || 0,
          iod_amount: parseFloat(iodAmount) || 0,
          penal_interest_amount: parseFloat(penalInterestAmount) || 0
        })
      })

      const data = await res.json()
      if (data.error) throw new Error(data.error)

      const otherCharges =
        (parseFloat(chargeAmount) || 0) +
        (parseFloat(iodAmount) || 0) +
        (parseFloat(penalInterestAmount) || 0)
      const ledgerName = ledgerAccounts.find(l => String(l.accountcode) === repaymentLedger)?.accountname ?? repaymentLedger
      setVoucherDetails({
        transactionType: "repayment",
        voucherNo: data.voucher_no,
        batchId: data.batch_id,
        transactionDate: repaymentDate,
        voucherType: repaymentTransactionType,
        ledgerName,
        accountNumber: repaymentAccount,
        borrowingAgency: selectedRepaymentAccount?.borrowing_agency ?? "",
        repaymentAmount: parseFloat(repaymentAmount),
        principalPaid: data.principal_paid,
        interestPaid: data.interest_paid,
        otherCharges,
        accountStatus: data.account_status,
        newBalance: data.new_balance,
      })
      setSuccessOpen(true)
      resetRepaymentForm()
      fetchAccounts()
    } catch (error: any) {
      setFormError(error.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const resetAccountForm = () => {
    setBorrowingAgency("")
    setTypeOfBorrowing("")
    setDescription("")
    setAmountSanctioned("")
    setPurpose("")
    setRateOfInterest("")
    setNumberOfInstallments("")
    setInstallmentMonths("")
    setMoratoriumMonths("0")
    setInstallmentAmount("")
    setReferenceNumber("")
    setMoratoriumInterest(false)
    setFormError("")
  }

  const resetDrawalForm = () => {
    setDrawalLedger("")
    setDrawalAccount("")
    setDrawalAmount("")
    setDrawalVoucher("")
    setDrawalTransactionType("CASH")
    setDrawalBatch(0)
    setSelectedDrawalAccount(null)
    setFormError("")
  }

  const resetRepaymentForm = () => {
    setRepaymentLedger("")
    setRepaymentAccount("")
    setRepaymentAmount("")
    setRepaymentVoucher("")
    setRepaymentTransactionType("CASH")
    setRepaymentBatch(0)
    setPrincipalAmount("")
    setInterestAmountPaid("")
    setChargeAmount("0")
    setIodAmount("0")
    setPenalInterestAmount("0")
    setSelectedRepaymentAccount(null)
    setFormError("")
  }

  // Filter accounts
  const filteredAccounts = accounts.filter((acc) => {
    const matchesSearch =
      acc.account_number?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      acc.borrowing_agency?.toLowerCase().includes(searchQuery.toLowerCase())
    const matchesStatus = statusFilter === "all" || acc.status?.toUpperCase() === statusFilter.toUpperCase()
    return matchesSearch && matchesStatus
  })

  // Stats
  const totalSanctioned = accounts.reduce((sum, acc) => sum + parseFloat(acc.amount_sanctioned?.toString() || "0"), 0)
  const totalOutstanding = accounts.reduce((sum, acc) => sum + parseFloat(acc.ledger_balance?.toString() || "0"), 0)
  const activeCount = accounts.filter(a => a.status === "ACTIVE").length
  const closedCount = accounts.filter(a => a.status === "CLOSED").length

  const getStatusBadge = (status: string) => {
    const colors: Record<string, string> = {
      ACTIVE: "bg-teal-100 text-teal-700",
      CLOSED: "bg-gray-100 text-gray-700",
      PENDING: "bg-orange-100 text-orange-700"
    }
    return colors[status?.toUpperCase()] || "bg-gray-100 text-gray-700"
  }

  const getTypeBadge = (type: string) => {
    if (type === "cash_credit") return "bg-blue-100 text-blue-700"
    return "bg-purple-100 text-purple-700"
  }

  return (
    <DashboardWrapper>
      <div className="">
        <div className="">
          <main className="flex-1 overflow-y-auto bg-background p-6">
            {/* Header */}
            <div className="mb-6 flex items-center gap-4">
              <Button variant="ghost" size="icon" onClick={() => router.push("/bank-level")}>
                <ArrowLeft className="h-5 w-5" />
              </Button>
              <div className="flex-1">
                <h1 className="text-3xl font-bold tracking-tight text-foreground">Borrowing Accounts</h1>
                <p className="text-muted-foreground">
                  {user?.role === "admin"
                    ? "All branches - Manage borrowings, drawals, and repayments"
                    : `${user?.branch?.name || "Branch"} - Manage borrowings, drawals, and repayments`}
                </p>
              </div>
              <Button onClick={fetchAccounts} variant="outline" size="icon">
                <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
              </Button>
            </div>

            {/* Stats Cards */}
            <div className="mb-6 grid gap-4 md:grid-cols-4">
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-muted-foreground">Total Sanctioned</p>
                      <p className="text-2xl font-bold text-foreground">{formatCurrency(totalSanctioned)}</p>
                    </div>
                    <div className="rounded-lg bg-blue-50 p-3">
                      <Landmark className="h-5 w-5 text-blue-600" />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-muted-foreground">Outstanding Balance</p>
                      <p className="text-2xl font-bold text-orange-600">{formatCurrency(totalOutstanding)}</p>
                    </div>
                    <div className="rounded-lg bg-orange-50 p-3">
                      <TrendingDown className="h-5 w-5 text-orange-600" />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-muted-foreground">Active Accounts</p>
                      <p className="text-2xl font-bold text-teal-600">{activeCount}</p>
                    </div>
                    <div className="rounded-lg bg-teal-50 p-3">
                      <CreditCard className="h-5 w-5 text-teal-600" />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-muted-foreground">Closed Accounts</p>
                      <p className="text-2xl font-bold text-gray-600">{closedCount}</p>
                    </div>
                    <div className="rounded-lg bg-gray-100 p-3">
                      <CheckCircle2 className="h-5 w-5 text-gray-600" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Main Tabs */}
            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
              <TabsList className="grid w-full grid-cols-4 lg:w-auto lg:inline-grid">
                <TabsTrigger value="accounts" className="gap-2">
                  <Eye className="h-4 w-4" />
                  Accounts
                </TabsTrigger>
                <TabsTrigger value="open" className="gap-2">
                  <Plus className="h-4 w-4" />
                  Open Account
                </TabsTrigger>
                <TabsTrigger value="drawal" className="gap-2">
                  <TrendingUp className="h-4 w-4" />
                  Drawal
                </TabsTrigger>
                <TabsTrigger value="repayment" className="gap-2">
                  <TrendingDown className="h-4 w-4" />
                  Repayment
                </TabsTrigger>
              </TabsList>

              {/* Accounts List Tab */}
              <TabsContent value="accounts" className="space-y-4">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <CardTitle>Borrowing Accounts</CardTitle>
                        <CardDescription>View and manage all borrowing accounts</CardDescription>
                      </div>
                      <div className="flex gap-2">
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            placeholder="Search accounts..."
                            className="pl-10 w-[200px]"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                          />
                        </div>
                        <Select value={statusFilter} onValueChange={setStatusFilter}>
                          <SelectTrigger className="w-[130px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Status</SelectItem>
                            <SelectItem value="ACTIVE">Active</SelectItem>
                            <SelectItem value="CLOSED">Closed</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {isLoading ? (
                      <div className="flex items-center justify-center py-8">
                        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                      </div>
                    ) : filteredAccounts.length === 0 ? (
                      <div className="py-8 text-center text-muted-foreground">
                        No borrowing accounts found
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Account No</TableHead>
                              <TableHead>Purpose</TableHead>
                              <TableHead>Type</TableHead>
                              <TableHead className="text-right">Sanctioned</TableHead>
                              <TableHead className="text-right">Balance</TableHead>
                              <TableHead className="text-center">Rate</TableHead>
                              <TableHead>Sanction Date</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead className="text-center">Actions</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {filteredAccounts.map((account) => (
                              <TableRow key={account.id}>
                                <TableCell className="font-mono font-medium">{account.account_number}</TableCell>
                                <TableCell>{account.purpose || "---"}</TableCell>
                                <TableCell>
                                  <Badge className={getTypeBadge(account.type_of_borrowing)}>
                                    {account.type_of_borrowing === "cash_credit" ? "Cash Credit" : "Loan"}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right font-medium">
                                  {formatCurrency(account.amount_sanctioned)}
                                </TableCell>
                                <TableCell className="text-right font-medium text-orange-600">
                                  {formatCurrency(account.ledger_balance)}
                                </TableCell>
                                <TableCell className="text-center">{account.rate_of_interest}%</TableCell>
                                <TableCell>{formatDate(account.date_of_sanction)}</TableCell>
                                <TableCell>
                                  <Badge className={getStatusBadge(account.status)}>{account.status}</Badge>
                                </TableCell>
                                <TableCell className="text-center">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => fetchTransactionHistory(account)}
                                  >
                                    <Eye className="h-4 w-4" />
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Account Opening Tab */}
              <TabsContent value="open" className="space-y-4">
                <div className="grid gap-6 lg:grid-cols-3">
                  <div className="space-y-6 lg:col-span-2">
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <Landmark className="h-5 w-5" />
                          Borrowing Details
                        </CardTitle>
                        <CardDescription>Enter the borrowing account information</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="space-y-2">
                            <Label>Type of Borrowing *</Label>
                            <Select value={typeOfBorrowing} onValueChange={setTypeOfBorrowing}>
                              <SelectTrigger>
                                <SelectValue placeholder="Select type" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="cash_credit">Cash Credit (CC)</SelectItem>
                                <SelectItem value="loan">Term Loan</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-2">
                            <Label>Borrowing Head</Label>
                            <Select value={borrowingAgency} onValueChange={setBorrowingAgency}>
                              <SelectTrigger>
                                <SelectValue placeholder="Select borrowings ledger" />
                              </SelectTrigger>
                              <SelectContent>
                                {ledgerAccounts.map((acc) => (
                                  <SelectItem key={acc.accountcode} value={acc.accountcode}>
                                    {acc.accountname}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-2">
                            <Label>Amount Sanctioned *</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10"
                                placeholder="0.00"
                                value={amountSanctioned}
                                onChange={(e) => setAmountSanctioned(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Date of Sanction *</Label>
                            <div className="relative">
                              <Calendar className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="date"
                                className="pl-10"
                                value={dateOfSanction}
                                onChange={(e) => setDateOfSanction(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Rate of Interest (%)</Label>
                            <div className="relative">
                              <Percent className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="number"
                                step="0.01"
                                className="pl-10"
                                placeholder="0.00"
                                value={rateOfInterest}
                                onChange={(e) => setRateOfInterest(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Reference Number</Label>
                            <Input
                              placeholder="Loan/CC Reference"
                              value={referenceNumber}
                              onChange={(e) => setReferenceNumber(e.target.value)}
                            />
                          </div>

                          <div className="space-y-2 sm:col-span-2">
                            <Label>Purpose</Label>
                            <Input
                              placeholder="Purpose of borrowing"
                              value={purpose}
                              onChange={(e) => setPurpose(e.target.value)}
                            />
                          </div>

                          <div className="space-y-2 sm:col-span-2">
                            <Label>Description</Label>
                            <Textarea
                              placeholder="Additional details..."
                              value={description}
                              onChange={(e) => setDescription(e.target.value)}
                              rows={2}
                            />
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <FileText className="h-5 w-5" />
                          Repayment Schedule
                        </CardTitle>
                        <CardDescription>Configure repayment terms</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="space-y-2">
                            <Label>Repayment Type</Label>
                            <Select value={repaymentType} onValueChange={setRepaymentType}>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="MONTHLY">Monthly</SelectItem>
                                <SelectItem value="QUARTERLY">Quarterly</SelectItem>
                                <SelectItem value="HALF_YEARLY">Half Yearly</SelectItem>
                                <SelectItem value="YEARLY">Yearly</SelectItem>
                                <SelectItem value="BULLET">Bullet Payment</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-2">
                            <Label>Number of Installments</Label>
                            <Input
                              type="number"
                              placeholder="e.g., 60"
                              value={numberOfInstallments}
                              onChange={(e) => setNumberOfInstallments(e.target.value)}
                            />
                          </div>

                          <div className="space-y-2">
                            <Label>Installment Amount</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10"
                                placeholder="0.00"
                                value={installmentAmount}
                                onChange={(e) => setInstallmentAmount(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Gestation Period (Months)</Label>
                            <Input
                              type="number"
                              placeholder="0"
                              value={moratoriumMonths}
                              onChange={(e) => setMoratoriumMonths(e.target.value)}
                            />
                          </div>

                          <div className="space-y-2">
                            <Label>Repayment Start Date</Label>
                            <div className="relative">
                              <Calendar className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="date"
                                className="pl-10"
                                value={repaymentStartDate}
                                onChange={(e) => setRepaymentStartDate(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="flex items-center gap-2 pt-6">
                            <Switch
                              id="moratorium-interest"
                              checked={moratoriumInterest}
                              onCheckedChange={setMoratoriumInterest}
                            />
                            <Label htmlFor="moratorium-interest">Interest during gestation period</Label>
                          </div>
                        </div>

                        {formError && (
                          <p className="text-sm text-destructive">{formError}</p>
                        )}

                        <div className="flex justify-end gap-2 pt-4">
                          <Button variant="outline" onClick={resetAccountForm}>
                            Reset
                          </Button>
                          <Button onClick={submitAccountOpening} disabled={isSubmitting}>
                            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Create Account
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  {/* Summary Card */}
                  <div>
                    <Card className="sticky top-6">
                      <CardHeader>
                        <CardTitle className="text-lg">Account Summary</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="space-y-2">
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Type</span>
                            <span className="font-medium">
                              {typeOfBorrowing === "cash_credit" ? "Cash Credit" : typeOfBorrowing === "loan" ? "Term Loan" : "---"}
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Borrowing Head</span>
                            <span className="font-medium">{borrowingAgency || "---"}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Sanctioned Amount</span>
                            <span className="font-medium">{amountSanctioned ? formatCurrency(amountSanctioned) : "---"}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Interest Rate</span>
                            <span className="font-medium">{rateOfInterest ? `${rateOfInterest}%` : "---"}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Repayment Type</span>
                            <span className="font-medium">{repaymentType}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Installments</span>
                            <span className="font-medium">{numberOfInstallments || "---"}</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </div>
              </TabsContent>

              {/* Drawal Tab */}
              <TabsContent value="drawal" className="space-y-4">
                <div className="grid gap-6 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <TrendingUp className="h-5 w-5" />
                          Record Drawal
                        </CardTitle>
                        <CardDescription>Record a drawdown from a borrowing account</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="space-y-2 sm:col-span-2">
                            <Label htmlFor="drawal-account-number">Account Number *</Label>
                            <div className="flex gap-2">
                              <div className="relative flex-1">
                                <Input
                                  id="drawal-account-number"
                                  placeholder="Enter borrowing account number"
                                  value={drawalAccount}
                                  autoComplete="off"
                                  onChange={(e) => handleDrawalAccountInput(e.target.value)}
                                  onBlur={(e) => lookupDrawalAccount(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault()
                                      lookupDrawalAccount(drawalAccount)
                                    }
                                  }}
                                />
                                {isLookingUpDrawal && (
                                  <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                                )}
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                className="gap-2 shrink-0"
                                // Keep focus on the input so the blur lookup doesn't fire when opening search
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => openAccountSearch("drawal")}
                              >
                                <Search className="h-4 w-4" />
                                Search
                              </Button>
                            </div>
                          </div>

                          {selectedDrawalAccount && (
                            <div className="sm:col-span-2 rounded-lg border border-border bg-muted/50 p-4">
                              <div className="grid grid-cols-2 gap-4 text-sm">
                                <div>
                                  <span className="text-muted-foreground">Account Number:</span>
                                  <p className="font-mono font-medium">{selectedDrawalAccount.account_number}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Ledger:</span>
                                  <p className="font-medium">{getLedgerName(selectedDrawalAccount.borrowing_head) || "---"}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Type:</span>
                                  <p className="font-medium">{selectedDrawalAccount.type_of_borrowing === "cash_credit" ? "Cash Credit" : "Term Loan"}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Open Date:</span>
                                  <p className="font-medium">{formatDate(selectedDrawalAccount.date_of_sanction)}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Sanctioned:</span>
                                  <p className="font-medium">{formatCurrency(selectedDrawalAccount.amount_sanctioned)}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Current Balance:</span>
                                  <p className="font-medium text-orange-600">{formatCurrency(selectedDrawalAccount.ledger_balance)}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Available Limit:</span>
                                  <p className="font-medium text-teal-600">
                                    {formatCurrency(selectedDrawalAccount.amount_sanctioned - (selectedDrawalAccount.ledger_balance || 0))}
                                  </p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Interest Rate:</span>
                                  <p className="font-medium">{selectedDrawalAccount.rate_of_interest}%</p>
                                </div>
                              </div>
                            </div>
                          )}

                          <div className="space-y-2">
                            <Label>Drawal Amount *</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10"
                                placeholder="0.00"
                                value={drawalAmount}
                                onChange={(e) => setDrawalAmount(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Transaction Date *</Label>
                            <div className="relative">
                              <Calendar className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="date"
                                className="pl-10"
                                value={drawalDate}
                                onChange={(e) => setDrawalDate(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Challan Number</Label>
                            <Input
                              placeholder="Optional"
                              value={drawalVoucher}
                              onChange={(e) => setDrawalVoucher(e.target.value)}
                            />
                          </div>

                          <div className="space-y-2">
                            <Label>Voucher Type *</Label>
                            <Select
                              value={drawalTransactionType}
                              onValueChange={(v) => {
                                setDrawalTransactionType(v)
                                if (v !== "TRANSFER") setDrawalBatch(0)
                              }}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Select voucher type" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="CASH">Cash</SelectItem>
                                <SelectItem value="TRANSFER">Transfer</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          {/* GL Batch Selection - only for TRANSFER */}
                          {drawalTransactionType === "TRANSFER" && (
                            <div className="space-y-2">
                              <Label htmlFor="drawal-gl-batch-id">GL Batch ID</Label>
                              <div className="flex gap-2">
                                <Input
                                  id="drawal-gl-batch-id"
                                  value={drawalBatch && drawalBatch !== 0 ? drawalBatch : "New Batch"}
                                  readOnly
                                  placeholder="Select or create batch"
                                />
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="bg-transparent"
                                  onClick={() => openBatchPopup("drawal")}
                                >
                                  Select
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>

                        {formError && (
                          <p className="text-sm text-destructive">{formError}</p>
                        )}

                        <div className="flex justify-end gap-2 pt-4">
                          <Button variant="outline" onClick={resetDrawalForm}>
                            Reset
                          </Button>
                          <Button onClick={submitDrawal} disabled={isSubmitting}>
                            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Record Drawal
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  <div>
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Account Summary</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {selectedDrawalAccount ? (
                          (() => {
                            // Display only: shows the effect of the entered amount; the server still validates and posts the drawal
                            const sanctioned = Number(selectedDrawalAccount.amount_sanctioned) || 0
                            const balance = Number(selectedDrawalAccount.ledger_balance) || 0
                            const amount = parseFloat(drawalAmount) || 0
                            const exceedsLimit = amount > sanctioned - balance
                            return (
                              <div className="space-y-2">
                                <div className="flex justify-between gap-4 text-sm">
                                  <span className="text-muted-foreground">Account Number</span>
                                  <span className="font-mono font-medium">{selectedDrawalAccount.account_number}</span>
                                </div>
                                <div className="flex justify-between gap-4 text-sm">
                                  <span className="text-muted-foreground">Ledger</span>
                                  <span className="text-right font-medium">{getLedgerName(selectedDrawalAccount.borrowing_head) || "---"}</span>
                                </div>
                                <div className="flex justify-between gap-4 text-sm">
                                  <span className="text-muted-foreground">Type</span>
                                  <span className="font-medium">{selectedDrawalAccount.type_of_borrowing === "cash_credit" ? "Cash Credit" : "Term Loan"}</span>
                                </div>
                                <hr className="my-2" />
                                <div className="flex justify-between gap-4 text-sm">
                                  <span className="text-muted-foreground">Sanctioned</span>
                                  <span className="font-medium">{formatCurrency(sanctioned)}</span>
                                </div>
                                <div className="flex justify-between gap-4 text-sm">
                                  <span className="text-muted-foreground">Current Balance</span>
                                  <span className="font-medium text-orange-600">{formatCurrency(balance)}</span>
                                </div>
                                <div className="flex justify-between gap-4 text-sm">
                                  <span className="text-muted-foreground">Available Limit</span>
                                  <span className="font-medium text-teal-600">{formatCurrency(sanctioned - balance)}</span>
                                </div>
                                <div className="flex justify-between gap-4 text-sm">
                                  <span className="text-muted-foreground">Drawal Amount</span>
                                  <span className="font-medium">{amount ? formatCurrency(amount) : "---"}</span>
                                </div>
                                <hr className="my-2" />
                                <div className="flex justify-between gap-4 text-sm font-semibold">
                                  <span>Balance After Drawal</span>
                                  <span className="text-orange-600">{amount ? formatCurrency(balance + amount) : "---"}</span>
                                </div>
                                <div className="flex justify-between gap-4 text-sm font-semibold">
                                  <span>Available After Drawal</span>
                                  <span className={exceedsLimit ? "text-destructive" : "text-teal-600"}>
                                    {amount ? formatCurrency(sanctioned - balance - amount) : "---"}
                                  </span>
                                </div>
                                {amount > 0 && exceedsLimit && (
                                  <p className="text-xs text-destructive">Drawal amount exceeds the available limit.</p>
                                )}
                              </div>
                            )
                          })()
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            Enter or search for a borrowing account to see its summary.
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </div>
              </TabsContent>

              {/* Repayment Tab */}
              <TabsContent value="repayment" className="space-y-4">
                <div className="grid gap-6 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <TrendingDown className="h-5 w-5" />
                          Record Repayment
                        </CardTitle>
                        <CardDescription>Record a repayment toward a borrowing account</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="space-y-2 sm:col-span-2">
                            <Label htmlFor="repayment-account-number">Account Number *</Label>
                            <div className="flex gap-2">
                              <div className="relative flex-1">
                                <Input
                                  id="repayment-account-number"
                                  placeholder="Enter borrowing account number"
                                  value={repaymentAccount}
                                  autoComplete="off"
                                  onChange={(e) => handleRepaymentAccountInput(e.target.value)}
                                  onBlur={(e) => lookupRepaymentAccount(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault()
                                      lookupRepaymentAccount(repaymentAccount)
                                    }
                                  }}
                                />
                                {isLookingUpRepayment && (
                                  <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                                )}
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                className="gap-2 shrink-0"
                                // Keep focus on the input so the blur lookup doesn't fire when opening search
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => openAccountSearch("repayment")}
                              >
                                <Search className="h-4 w-4" />
                                Search
                              </Button>
                            </div>
                          </div>

                          {selectedRepaymentAccount && (
                            <div className="sm:col-span-2 rounded-lg border border-border bg-muted/50 p-4">
                              <div className="grid grid-cols-2 gap-4 text-sm">
                                <div>
                                  <span className="text-muted-foreground">Account Number:</span>
                                  <p className="font-mono font-medium">{selectedRepaymentAccount.account_number}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Ledger:</span>
                                  <p className="font-medium">{getLedgerName(selectedRepaymentAccount.borrowing_head) || "---"}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Type:</span>
                                  <p className="font-medium">{selectedRepaymentAccount.type_of_borrowing === "cash_credit" ? "Cash Credit" : "Term Loan"}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Open Date:</span>
                                  <p className="font-medium">{formatDate(selectedRepaymentAccount.date_of_sanction)}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Outstanding Balance:</span>
                                  <p className="font-medium text-orange-600">{formatCurrency(selectedRepaymentAccount.ledger_balance)}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Interest Rate:</span>
                                  <p className="font-medium">{selectedRepaymentAccount.rate_of_interest}%</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Installment Amount:</span>
                                  <p className="font-medium">{selectedRepaymentAccount.installment_amount ? formatCurrency(selectedRepaymentAccount.installment_amount) : "---"}</p>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Repayment Type:</span>
                                  <p className="font-medium">{selectedRepaymentAccount.repayment_type || "---"}</p>
                                </div>
                              </div>
                            </div>
                          )}

                          <div className="space-y-2">
                            <Label>Total Repayment Amount *</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10"
                                placeholder="0.00"
                                value={repaymentAmount}
                                onChange={(e) => setRepaymentAmount(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Transaction Date *</Label>
                            <div className="relative">
                              <Calendar className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="date"
                                className="pl-10"
                                value={repaymentDate}
                                onChange={(e) => setRepaymentDate(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Interest Amount</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10"
                                placeholder="0.00"
                                value={interestAmountPaid}
                                onChange={(e) => setInterestAmountPaid(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Principal Amount (Auto)</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10 bg-muted"
                                placeholder="0.00"
                                value={principalAmount}
                                readOnly
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Penal Interest</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10"
                                placeholder="0.00"
                                value={penalInterestAmount}
                                onChange={(e) => setPenalInterestAmount(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Other Charges</Label>
                            <div className="relative">
                              <IndianRupee className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                type="amount"
                                className="pl-10"
                                placeholder="0.00"
                                value={chargeAmount}
                                onChange={(e) => setChargeAmount(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Challan Number</Label>
                            <Input
                              placeholder="Optional"
                              value={repaymentVoucher}
                              onChange={(e) => setRepaymentVoucher(e.target.value)}
                            />
                          </div>

                          <div className="space-y-2">
                            <Label>Voucher Type *</Label>
                            <Select
                              value={repaymentTransactionType}
                              onValueChange={(v) => {
                                setRepaymentTransactionType(v)
                                if (v !== "TRANSFER") setRepaymentBatch(0)
                              }}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Select voucher type" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="CASH">Cash</SelectItem>
                                <SelectItem value="TRANSFER">Transfer</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          {/* GL Batch Selection - only for TRANSFER */}
                          {repaymentTransactionType === "TRANSFER" && (
                            <div className="space-y-2">
                              <Label htmlFor="repayment-gl-batch-id">GL Batch ID</Label>
                              <div className="flex gap-2">
                                <Input
                                  id="repayment-gl-batch-id"
                                  value={repaymentBatch && repaymentBatch !== 0 ? repaymentBatch : "New Batch"}
                                  readOnly
                                  placeholder="Select or create batch"
                                />
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="bg-transparent"
                                  onClick={() => openBatchPopup("repayment")}
                                >
                                  Select
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>

                        {formError && (
                          <p className="text-sm text-destructive">{formError}</p>
                        )}

                        <div className="flex justify-end gap-2 pt-4">
                          <Button variant="outline" onClick={resetRepaymentForm}>
                            Reset
                          </Button>
                          <Button onClick={submitRepayment} disabled={isSubmitting}>
                            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Record Repayment
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  <div>
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Payment Breakdown</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <div className="space-y-2">
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Total Payment</span>
                            <span className="font-medium">{repaymentAmount ? formatCurrency(repaymentAmount) : "---"}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Interest</span>
                            <span className="font-medium text-orange-600">{interestAmountPaid ? formatCurrency(interestAmountPaid) : "---"}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Penal Interest</span>
                            <span className="font-medium">{penalInterestAmount !== "0" ? formatCurrency(penalInterestAmount) : "---"}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Other Charges</span>
                            <span className="font-medium">{chargeAmount !== "0" ? formatCurrency(chargeAmount) : "---"}</span>
                          </div>
                          <hr className="my-2" />
                          <div className="flex justify-between text-sm font-semibold">
                            <span>Principal</span>
                            <span className="text-teal-600">{principalAmount ? formatCurrency(principalAmount) : "---"}</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </div>
              </TabsContent>
            </Tabs>

            {/* Repayment Account Search Dialog */}
            <Dialog
              open={isAccountSearchOpen}
              onOpenChange={(open) => {
                setIsAccountSearchOpen(open)
                if (!open) resetAccountSearch()
              }}
            >
              {/* Fixed size: header and search fields stay put, only the results list scrolls.
                  (overflow-y-auto only takes effect on very short screens, where the fields
                  and the minimum results height cannot both fit.) */}
              <DialogContent className="flex w-[calc(100vw-2rem)] max-w-4xl flex-col sm:max-w-4xl h-[min(85vh,720px)] overflow-y-auto">
                <DialogHeader className="shrink-0">
                  <DialogTitle className="flex items-center gap-2">
                    <Search className="h-5 w-5" />
                    Search Borrowing Account
                  </DialogTitle>
                  <DialogDescription>Search active borrowing accounts using any combination of fields</DialogDescription>
                </DialogHeader>

                <form
                  className="shrink-0 space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault()
                    searchBorrowingAccounts()
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Ledger</Label>
                      <SearchableSelect
                        value={searchLedger}
                        onValueChange={setSearchLedger}
                        placeholder="Select ledger account"
                        searchPlaceholder="Search ledger..."
                        options={ledgerAccounts.map((l) => ({
                          value: String(l.accountcode),
                          label: l.accountname,
                        }))}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="search-name">Name</Label>
                      <Input
                        id="search-name"
                        placeholder="Ledger name, description or purpose"
                        value={searchName}
                        onChange={(e) => setSearchName(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="search-account-no">Account Number</Label>
                      <Input
                        id="search-account-no"
                        placeholder="Full or partial account number"
                        value={searchAccountNo}
                        onChange={(e) => setSearchAccountNo(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="search-open-date">Open Date</Label>
                      <Input
                        id="search-open-date"
                        type="date"
                        value={searchOpenDate}
                        onChange={(e) => setSearchOpenDate(e.target.value)}
                      />
                    </div>
                  </div>

                  {searchValidationError && (
                    <p className="text-sm text-destructive">{searchValidationError}</p>
                  )}

                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="outline" onClick={resetAccountSearch}>
                      Clear
                    </Button>
                    <Button type="submit" className="gap-2" disabled={isSearchingAccounts}>
                      {isSearchingAccounts ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                      Search
                    </Button>
                  </div>
                </form>

                {/* Results area: fills the rest of the popup and scrolls on its own */}
                {!hasSearchedAccounts || searchValidationError || searchResults.length === 0 ? (
                  <div className="flex min-h-40 flex-1 items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
                    {hasSearchedAccounts && !searchValidationError
                      ? "No matching active borrowing accounts found."
                      : "Enter one or more search fields and click Search."}
                  </div>
                ) : (
                    <div className="min-h-40 flex-1 overflow-auto rounded-lg border border-border [&>[data-slot=table-container]]:overflow-visible">
                      <Table>
                        <TableHeader className="sticky top-0 z-10 bg-background shadow-[inset_0_-1px_0_var(--border)]">
                          <TableRow>
                            <TableHead>Account No</TableHead>
                            <TableHead>Ledger</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead>Open Date</TableHead>
                            <TableHead className="text-right">Balance</TableHead>
                            <TableHead className="text-center">Action</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {searchResults.map((acc) => (
                            <TableRow
                              key={acc.id}
                              className="cursor-pointer"
                              onClick={() => selectSearchedAccount(acc)}
                            >
                              <TableCell className="font-mono font-medium">{acc.account_number}</TableCell>
                              <TableCell>{getLedgerName(acc.borrowing_head) || "---"}</TableCell>
                              <TableCell>
                                <Badge className={getTypeBadge(acc.type_of_borrowing)}>
                                  {acc.type_of_borrowing === "cash_credit" ? "Cash Credit" : "Loan"}
                                </Badge>
                              </TableCell>
                              <TableCell className="whitespace-nowrap">{formatDate(acc.date_of_sanction)}</TableCell>
                              <TableCell className="text-right font-medium text-orange-600">
                                {formatCurrency(acc.ledger_balance)}
                              </TableCell>
                              <TableCell className="text-center">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    selectSearchedAccount(acc)
                                  }}
                                >
                                  Select
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                )}
              </DialogContent>
            </Dialog>

            {/* GL Batch Selection Dialog (Transfer vouchers) */}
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
                              <Button size="sm" variant="outline" className="bg-transparent" onClick={() => chooseBatch(b.batch_id)}>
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
                  <Button variant="outline" className="bg-transparent" onClick={() => chooseBatch(0)}>
                    New Batch
                  </Button>
                  <Button variant="outline" className="bg-transparent" onClick={() => setIsBatchPopupOpen(false)}>
                    Cancel
                  </Button>
                </div>
              </DialogContent>
            </Dialog>

            {/* Account Lookup Error Popup */}
            <AlertDialog open={!!lookupError} onOpenChange={(open) => { if (!open) setLookupError("") }}>
              <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md">
                <AlertDialogHeader>
                  <AlertDialogTitle>Invalid Account Number</AlertDialogTitle>
                  <AlertDialogDescription>{lookupError}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogAction onClick={() => setLookupError("")}>OK</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            {/* Transaction History Dialog */}
            <Dialog open={isHistoryOpen} onOpenChange={setIsHistoryOpen}>
              <DialogContent className="max-w-4xl max-h-[80vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Transaction History - {selectedAccountForHistory?.account_number}</DialogTitle>
                  <DialogDescription>
                    {selectedAccountForHistory?.borrowing_agency || "Borrowing Account"} | Balance: {formatCurrency(selectedAccountForHistory?.ledger_balance || 0)}
                  </DialogDescription>
                </DialogHeader>

                {isLoadingHistory ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                  </div>
                ) : transactions.length === 0 ? (
                  <div className="py-8 text-center text-muted-foreground">
                    No transactions found for this account
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Voucher</TableHead>
                        <TableHead className="text-right">Drawal</TableHead>
                        <TableHead className="text-right">Repayment</TableHead>
                        <TableHead className="text-right">Interest</TableHead>
                        <TableHead className="text-right">Balance</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {transactions.map((txn) => (
                        <TableRow key={txn.id}>
                          <TableCell>{formatDate(txn.transaction_date)}</TableCell>
                          <TableCell>
                            <Badge className={txn.transaction_type === "drawal" ? "bg-blue-100 text-blue-700" : "bg-teal-100 text-teal-700"}>
                              {txn.transaction_type === "drawal" ? "Drawal" : "Repayment"}
                            </Badge>
                          </TableCell>
                          <TableCell>{txn.voucher_no || "---"}</TableCell>
                          <TableCell className="text-right font-medium text-blue-600">
                            {txn.drawal_amount > 0 ? formatCurrency(txn.drawal_amount) : "---"}
                          </TableCell>
                          <TableCell className="text-right font-medium text-teal-600">
                            {txn.repayment_amount > 0 ? formatCurrency(txn.repayment_amount) : "---"}
                          </TableCell>
                          <TableCell className="text-right">
                            {txn.interest_amount > 0 ? formatCurrency(txn.interest_amount) : "---"}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            {formatCurrency(txn.ledger_balance_amount)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </DialogContent>
            </Dialog>

            {/* Success Dialog */}
            <AlertDialog open={successOpen} onOpenChange={setSuccessOpen}>
              <AlertDialogContent className="max-w-md">
                <AlertDialogHeader>
                  <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-green-100">
                    <CheckCircle2 className="h-8 w-8 text-green-600" />
                  </div>
                  <AlertDialogTitle className="text-center text-lg">
                    {voucherDetails?.transactionType === "open"
                      ? "Borrowing Account Opened Successfully"
                      : voucherDetails?.transactionType === "drawal"
                      ? "Drawal Recorded Successfully"
                      : "Repayment Recorded Successfully"}
                  </AlertDialogTitle>
                  <AlertDialogDescription className="text-center text-xs">
                    {voucherDetails?.transactionType === "open"
                      ? "The borrowing account has been registered"
                      : "GL batch created and pending approval"}
                  </AlertDialogDescription>
                </AlertDialogHeader>

                {voucherDetails && (
                  <div className="space-y-3 py-2">
                    {/* Voucher header band — only for drawal/repayment */}
                    {voucherDetails.transactionType !== "open" && (
                      <div className="flex items-center justify-between rounded-md bg-muted px-4 py-2 text-sm">
                        <span className="font-semibold text-foreground">
                          Voucher&nbsp;#{voucherDetails.voucherNo}
                        </span>
                        {/* Batch is not shown for Cash transactions */}
                        {voucherDetails.voucherType !== "CASH" && (
                          <span className="text-muted-foreground">
                            Batch&nbsp;#{voucherDetails.batchId}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Details grid */}
                    <div className="rounded-lg border divide-y text-sm">
                      {voucherDetails.transactionType === "open" ? (
                        <>
                          {[
                            { label: "Account No.", value: voucherDetails.accountNumber },
                            { label: "Sanction Date", value: formatDate(voucherDetails.transactionDate) },
                            ...(voucherDetails.borrowingAgency ? [{ label: "Agency", value: voucherDetails.borrowingAgency }] : []),
                            ...(voucherDetails.typeOfBorrowing ? [{ label: "Type", value: voucherDetails.typeOfBorrowing }] : []),
                          ].map(({ label, value }) => (
                            <div key={label} className="flex justify-between px-4 py-2">
                              <span className="text-muted-foreground">{label}</span>
                              <span className="font-medium text-foreground">{value}</span>
                            </div>
                          ))}
                          <div className="flex justify-between bg-muted/40 px-4 py-2">
                            <span className="font-medium text-foreground">Amount Sanctioned</span>
                            <span className="font-semibold text-foreground">
                              {formatCurrency(voucherDetails.amountSanctioned!)}
                            </span>
                          </div>
                        </>
                      ) : (
                        <>
                          {[
                            { label: "Date", value: formatDate(voucherDetails.transactionDate) },
                            { label: "Voucher Type", value: voucherDetails.voucherType! },
                            { label: "Ledger", value: voucherDetails.ledgerName! },
                            { label: "Account No.", value: voucherDetails.accountNumber },
                            ...(voucherDetails.borrowingAgency
                              ? [{ label: "Agency", value: voucherDetails.borrowingAgency }]
                              : []),
                          ].map(({ label, value }) => (
                            <div key={label} className="flex justify-between px-4 py-2">
                              <span className="text-muted-foreground">{label}</span>
                              <span className="font-medium text-foreground">{value}</span>
                            </div>
                          ))}
                        </>
                      )}

                      {/* Drawal amount */}
                      {voucherDetails.transactionType === "drawal" && (
                        <div className="flex justify-between px-4 py-2">
                          <span className="text-muted-foreground">Drawal Amount</span>
                          <span className="font-semibold text-foreground">
                            {formatCurrency(voucherDetails.drawalAmount!)}
                          </span>
                        </div>
                      )}

                      {/* Repayment breakdown */}
                      {voucherDetails.transactionType === "repayment" && (
                        <>
                          <div className="flex justify-between px-4 py-2">
                            <span className="text-muted-foreground">Total Repayment</span>
                            <span className="font-semibold text-foreground">
                              {formatCurrency(voucherDetails.repaymentAmount!)}
                            </span>
                          </div>
                          <div className="flex justify-between px-4 py-2">
                            <span className="text-muted-foreground">Principal Paid</span>
                            <span className="font-medium text-teal-600">
                              {formatCurrency(voucherDetails.principalPaid!)}
                            </span>
                          </div>
                          <div className="flex justify-between px-4 py-2">
                            <span className="text-muted-foreground">Interest Paid</span>
                            <span className="font-medium text-orange-600">
                              {formatCurrency(voucherDetails.interestPaid!)}
                            </span>
                          </div>
                          {(voucherDetails.otherCharges ?? 0) > 0 && (
                            <div className="flex justify-between px-4 py-2">
                              <span className="text-muted-foreground">Other Charges</span>
                              <span className="font-medium">
                                {formatCurrency(voucherDetails.otherCharges!)}
                              </span>
                            </div>
                          )}
                        </>
                      )}

                      {/* New balance — shown for drawal/repayment */}
                      {voucherDetails.newBalance !== undefined && (
                        <div className="flex justify-between bg-muted/40 px-4 py-2">
                          <span className="font-medium text-foreground">New Balance</span>
                          <span className="font-semibold text-foreground">
                            {formatCurrency(voucherDetails.newBalance)}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Account closed badge */}
                    {voucherDetails.accountStatus === "CLOSED" && (
                      <div className="flex items-center justify-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-4 py-2 text-sm font-medium text-gray-700">
                        <CheckCircle2 className="h-4 w-4" />
                        Account has been fully closed
                      </div>
                    )}
                  </div>
                )}

                <AlertDialogFooter>
                  <AlertDialogAction onClick={() => setSuccessOpen(false)} className="w-full">
                    Done
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </main>
        </div>
      </div>
    </DashboardWrapper>
  )
}
