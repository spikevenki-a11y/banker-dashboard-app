"use client"

import { popup } from "@/lib/popup"
import { formatDate as formatDisplayDate } from "@/lib/date-format"
import { useState, useEffect, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Checkbox } from "@/components/ui/checkbox"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Textarea } from "@/components/ui/textarea"
import { ArrowLeft, Search, Loader2, CreditCard, Banknote, Calendar, ArrowDownRight, ArrowUpRight, Edit3, Save, X, CheckCircle2, History, Plus, Minus, UserPlus, Trash2, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { MemberSummaryCard, useMemberSummary } from "@/components/member-summary-card"
import { NomineeEditor, nomineeTotals, MAX_NOMINEES, type NomineeEntry } from "@/components/nominee-editor"
import { duplicateNomineeError, type NomineeRecord } from "@/lib/member-nominee-history"
import { useCustomerAgeRules } from "@/hooks/useCustomerAgeRules"
import { MemberLookupDialog, type MemberLookupResult } from "@/components/lookups/member-lookup"
import {
  SAVINGS_OPERATION_TYPES,
  SECONDARY_HOLDER_SAME_AS_HOLDER_MESSAGE,
  needsSecondaryHolder,
  resolveSecondaryHolder,
  savingsOperationTypeLabel,
} from "@/lib/savings-operation-types"
import { formatCurrency as formatINR, type Numeric } from "@/lib/number-format"

type AccountDetails = {
  id: string
  account_number: string
  membership_no: number
  scheme_id: number
  opening_date: string
  available_balance: number
  clear_balance: number
  unclear_balance: number
  interest_rate: number
  last_interest_calculated_date: string | null
  account_status: string
  account_closed_date: string | null
  ref_no: string | null
  is_cheque_required: boolean
  operation_type: string
  secondary_membership_no?: string | number | null
  secondary_holder_name?: string | null
  secondary_holder_mobile?: string | null
  created_at: string
  updated_at: string
  scheme_name: string
  scheme_description: string
  interest_frequency: string
  interest_calculation_method: string
  min_balance: number
  minimum_deposit: number
  maximum_deposit: number
  full_name: string
  father_name: string
  mobile_no: string
  date_of_birth: string
  aadhaar_no: string
  customer_code: string
  gender: string
  email: string
  address_line1: string
  village: string
  district: string
  state: string
  pincode: string
  member_type: string
  membership_class: string
  join_date: string
}

// Secondary holder shown / chosen in Modify (from the member lookup, or the account's saved one)
type SecondaryHolder = {
  membership_no: string
  full_name: string
  father_name?: string | null
  date_of_birth?: string | null
  mobile_no?: string | null
  status?: string | null
}

type Transaction = {
  id: string
  account_number: string
  transaction_type: string
  amount: number
  balance_after: number
  description: string
  reference_number: string | null
  performed_by: string
  transaction_date: string
  created_at: string
}

type Nominee = {
  name: string
  relation: string
  // Carried through unchanged when nominees are modified (stored in nominee_details)
  is_member?: boolean
  membership_id?: string | null
  dob?: string | null
  gender?: string | null
  age?: number | null
  address?: string | null
  phone?: string | null
  percentage?: number | null
}

// Saved nominee (GET ?for_edit=1) → entry of the shared nominee editor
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

export default function ViewModifyAccountPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const accountFromParams = searchParams.get("account")
  const tabFromParams = searchParams.get("tab")
  const txnTypeFromParams = searchParams.get("txnType")

  const [activeTab, setActiveTab] = useState(tabFromParams || "overview")
  const [isSearching, setIsSearching] = useState(false)
  const [account, setAccount] = useState<AccountDetails | null>(null)
  // Member Summary card (shared with other modules); the account's own details show until loaded
  const summaryMember = useMemberSummary(account ? String(account.membership_no) : null, account ? {
    full_name: account.full_name,
    father_name: account.father_name,
    mobile_no: account.mobile_no,
    aadhaar_no: account.aadhaar_no,
    member_type: account.member_type || "---",
  } : undefined)
  const [searchError, setSearchError] = useState("")
  const [isEditing, setIsEditing] = useState(false)
  const [editStatus, setEditStatus] = useState("")
  const [editRefNo, setEditRefNo] = useState("")
  const [editChequeRequired, setEditChequeRequired] = useState(false)
  const [editOperationType, setEditOperationType] = useState("SINGLE")
  // Secondary holder (every operation type except Single)
  const [editSecondaryNo, setEditSecondaryNo] = useState("")
  const [editSecondary, setEditSecondary] = useState<SecondaryHolder | null>(null)
  const [secondaryError, setSecondaryError] = useState("")
  const [isSecondarySearching, setIsSecondarySearching] = useState(false)
  const [secondarySearchOpen, setSecondarySearchOpen] = useState(false)
  // Bumped on every lookup / typed change, so a slower earlier lookup can't fill in the wrong member
  const secondaryLookupSeq = useRef(0)
  const [isSaving, setIsSaving] = useState(false)
  const [successOpen, setSuccessOpen] = useState(false)
  const [successMessage, setSuccessMessage] = useState("")

  // Transaction state
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [isLoadingTxns, setIsLoadingTxns] = useState(false)
  const [txnType, setTxnType] = useState<"deposit" | "withdrawal">((txnTypeFromParams as "deposit" | "withdrawal") || "deposit")
  const [txnAmount, setTxnAmount] = useState("")
  const [txnDescription, setTxnDescription] = useState("")
  const [txnReference, setTxnReference] = useState("")
  const [isSubmittingTxn, setIsSubmittingTxn] = useState(false)
  const [txnError, setTxnError] = useState("")

  // Nominee state
  const [nominees, setNominees] = useState<Nominee[]>([])
  const [isLoadingNominees, setIsLoadingNominees] = useState(false)
  const [isEditingNominees, setIsEditingNominees] = useState(false)
  // Modify Nominees: the shared nominee editor (same form and rules as Edit Member → Nominees)
  const [editNominees, setEditNominees] = useState<NomineeEntry[]>([])
  const [editNomineesBaseline, setEditNomineesBaseline] = useState("[]")
  const [isLoadingEditNominees, setIsLoadingEditNominees] = useState(false)
  const [nomineeDraftOpen, setNomineeDraftOpen] = useState(false)
  const [isSavingNominees, setIsSavingNominees] = useState(false)
  const [nomineeError, setNomineeError] = useState("")
  // Business date, for nominee ages
  const { businessDate } = useCustomerAgeRules()

  // Search Savings Account state
  type SearchFields = {
    account_number: string
    membership_no: string
    member_name: string
    father_name: string
    spouse_name: string
    aadhaar_number: string
    contact_no: string
  }
  type SearchResult = {
    account_number: string
    available_balance: number
    account_status: string
    opening_date: string
    scheme_name: string
    membership_no: number
    full_name: string
    father_name: string
    spouse_name: string
    mobile_no: string
    aadhaar_no: string
  }
  const [searchFields, setSearchFields] = useState<SearchFields>({
    account_number: accountFromParams || "",
    membership_no: "",
    member_name: "",
    father_name: "",
    spouse_name: "",
    aadhaar_number: "",
    contact_no: "",
  })
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [isSearchingList, setIsSearchingList] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  useEffect(() => {
    if (accountFromParams) {
      handleSearch(accountFromParams)
    }
  }, [accountFromParams])

  const handleSearch = async (accNo: string) => {
    if (!accNo) return

    setIsSearching(true)
    setSearchError("")
    setAccount(null)
    setIsEditing(false)
    setIsEditingNominees(false)
    setNomineeError("")

    try {
      const res = await fetch(`/api/savings/account-details?account_number=${encodeURIComponent(accNo)}`, {
        credentials: "include",
      })
      const data = await res.json()
      console.log("account details ",data)

      if (res.ok && data.account) {
        setAccount(data.account)
        setEditStatus(data.account.account_status)
        setEditRefNo(data.account.ref_no || "")
        setEditChequeRequired(!!data.account.is_cheque_required)
        setEditOperationType(data.account.operation_type || "SINGLE")
        fetchTransactions(data.account.account_number)
        fetchNominees(data.account.account_number)
      } else {
        setSearchError(data.error || "Account not found.")
      }
    } catch {
      setSearchError("Failed to fetch account. Please try again.")
    } finally {
      setIsSearching(false)
    }
  }

  // The account's saved secondary holder, as the starting point of Modify
  const savedSecondaryOf = (a: AccountDetails): SecondaryHolder | null =>
    needsSecondaryHolder(a.operation_type) && a.secondary_membership_no
      ? {
          membership_no: String(a.secondary_membership_no),
          full_name: a.secondary_holder_name || "",
          mobile_no: a.secondary_holder_mobile ?? null,
        }
      : null

  const resetSecondaryEdit = (a: AccountDetails | null) => {
    const saved = a ? savedSecondaryOf(a) : null
    setEditSecondary(saved)
    setEditSecondaryNo(saved?.membership_no ?? "")
    setSecondaryError("")
  }

  const handleStartEdit = () => {
    if (!account) return
    setEditStatus(account.account_status)
    setEditRefNo(account.ref_no || "")
    setEditChequeRequired(!!account.is_cheque_required)
    setEditOperationType(account.operation_type || "SINGLE")
    resetSecondaryEdit(account)
    setIsEditing(true)
    const saved = savedSecondaryOf(account)
    if (saved) loadSecondaryHolder(saved.membership_no, true)
  }

  const handleCancelEdit = () => {
    if (!account) return
    setIsEditing(false)
    setEditStatus(account.account_status)
    setEditRefNo(account.ref_no || "")
    setEditChequeRequired(!!account.is_cheque_required)
    setEditOperationType(account.operation_type || "SINGLE")
    resetSecondaryEdit(account)
  }

  // Single → no secondary holder (hidden and cleared). Single → joint type: a new secondary
  // holder must be chosen. Between joint types the chosen holder is kept.
  const handleOperationTypeChange = (value: string) => {
    setEditOperationType(value)
    setSecondaryError("")
    if (!needsSecondaryHolder(value)) {
      secondaryLookupSeq.current++
      setIsSecondarySearching(false)
      setEditSecondary(null)
      setEditSecondaryNo("")
    }
  }

  // Look up the secondary holder by membership number (active member of this branch)
  // quiet: filling in the saved holder's details — keep what is shown if the lookup finds nothing
  const loadSecondaryHolder = async (memberNo: string, quiet = false) => {
    const no = memberNo.trim()
    if (!no || !account) return
    const seq = ++secondaryLookupSeq.current
    setEditSecondaryNo(no)
    if (!quiet) setEditSecondary(null)
    setSecondaryError("")
    if (String(account.membership_no) === no) {
      setSecondaryError(SECONDARY_HOLDER_SAME_AS_HOLDER_MESSAGE)
      return
    }
    setIsSecondarySearching(true)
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
      const data = await res.json().catch(() => ({}))
      if (seq !== secondaryLookupSeq.current) return
      if (res.ok && data.found && data.member) {
        setEditSecondary({
          membership_no: String(data.member.membership_no),
          full_name: data.member.full_name || "",
          father_name: data.member.father_name ?? null,
          date_of_birth: data.member.date_of_birth ?? null,
          mobile_no: data.member.mobile_no ?? null,
          status: data.member.status ?? null,
        })
      } else if (!quiet) {
        setSecondaryError("No active member found with this membership number.")
      }
    } catch {
      if (!quiet && seq === secondaryLookupSeq.current) setSecondaryError("Failed to search member. Please try again.")
    } finally {
      if (seq === secondaryLookupSeq.current) setIsSecondarySearching(false)
    }
  }

  // Select in the common Search Member popup = same lookup as typing the number
  const handleSelectSecondary = (member: MemberLookupResult) => {
    setSecondarySearchOpen(false)
    loadSecondaryHolder(String(member.membership_no))
  }

  const handleSave = async () => {
    if (!account || isSaving) return

    // Secondary holder: required for every operation type except Single
    const secondaryCheck = resolveSecondaryHolder({
      operationType: editOperationType,
      holderMembershipNo: account.membership_no,
      secondaryMembershipNo: editSecondary?.membership_no ?? null,
    })
    if (!secondaryCheck.ok) {
      setSecondaryError(secondaryCheck.error)
      return
    }

    setIsSaving(true)
    try {
      const res = await fetch("/api/savings/account-details", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_number: account.account_number,
          account_status: editStatus,
          ref_no: editRefNo,
          is_cheque_required: editChequeRequired,
          operation_type: editOperationType,
          secondary_membership_no: secondaryCheck.secondaryNo,
        }),
      })

      if (res.status === 401) {
        router.push("/login")
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (data.code === "SECONDARY_HOLDER_INVALID") {
          setSecondaryError(data.error || "Please select a Secondary Holder.")
          return
        }
        throw new Error(data.error || "Failed to update account")
      }

      setAccount({
        ...account,
        account_status: editStatus,
        ref_no: editRefNo,
        is_cheque_required: editChequeRequired,
        operation_type: editOperationType,
        // Secondary holder as saved (none for Single)
        secondary_membership_no: data.account?.secondary_membership_no ?? secondaryCheck.secondaryNo,
        secondary_holder_name: data.account?.secondary_holder_name ?? editSecondary?.full_name ?? null,
        secondary_holder_mobile: data.account?.secondary_holder_mobile ?? editSecondary?.mobile_no ?? null,
      })
      setIsEditing(false)
      setSuccessMessage(`The account ${account.account_number} has been updated successfully.`)
      setSuccessOpen(true)
    } catch (e: any) {
      popup.error("Error: " + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const fetchTransactions = async (accNo: string) => {
    setIsLoadingTxns(true)
    try {
      const res = await fetch(`/api/savings/transactions?account=${encodeURIComponent(accNo)}&posted=1`, {
        credentials: "include",
      })
      const data = await res.json()
      console.log("account transaction data",data)
      if (res.ok) {
        setTransactions(data.transactions || [])
      }
    } catch {
      // silently fail; user can retry
    } finally {
      setIsLoadingTxns(false)
    }
  }

  const fetchNominees = async (accNo: string) => {
    setIsLoadingNominees(true)
    try {
      const res = await fetch(`/api/savings/nominees?account_number=${encodeURIComponent(accNo)}`, {
        credentials: "include",
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setNominees((data.nominees || []).map((n: any) => ({
          name: n.nominee_name,
          relation: n.relation,
          is_member: !!n.is_member,
          membership_id: n.membership_id ?? null,
          dob: n.nominee_dob ?? null,
          gender: n.nominee_gender ?? null,
          age: n.nominee_age ?? null,
          address: n.nominee_address ?? null,
          phone: n.nominee_phone ?? null,
          // 0 = not set (nominees saved before the percentage field existed)
          percentage: Number(n.nominee_percentage) > 0 ? Number(n.nominee_percentage) : null,
        })))
      } else {
        setNominees([])
      }
    } catch {
      setNominees([])
    } finally {
      setIsLoadingNominees(false)
    }
  }

  // Modify: load the account's nominees with their ids (so edits are recorded in the history)
  const handleEditNomineesStart = async () => {
    if (!account) return
    setNomineeError("")
    setIsLoadingEditNominees(true)
    try {
      const qs = new URLSearchParams({ account_number: account.account_number, for_edit: "1" })
      const res = await fetch(`/api/savings/nominees?${qs}`, { credentials: "include" })
      if (res.status === 401) {
        router.push("/login")
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to load nominees.")
      const entries = toNomineeEntries(data.nominees || [])
      setEditNominees(entries)
      setEditNomineesBaseline(JSON.stringify(entries))
      setNomineeDraftOpen(false)
      setIsEditingNominees(true)
    } catch (e: unknown) {
      popup.error(e instanceof Error ? e.message : "Failed to load nominees.")
    } finally {
      setIsLoadingEditNominees(false)
    }
  }

  const nomineesDirty = isEditingNominees && JSON.stringify(editNominees) !== editNomineesBaseline
  const editNomineeTotals = nomineeTotals(editNominees)
  const nomineeSaveBlocker = nomineeDraftOpen
    ? "Click Add Nominee / Update Nominee to add what you entered, or clear the form."
    : !editNomineeTotals.ok
      ? `Nominee shares total ${editNomineeTotals.total}%. They must add up to exactly 100%.`
      : duplicateNomineeError(editNominees) || ""

  const handleCancelNomineesEdit = async () => {
    if (nomineesDirty || nomineeDraftOpen) {
      const discard = await popup.confirm({
        title: "Discard Nominee Changes",
        message: "Discard the nominee changes you have not saved?",
        confirmText: "Discard",
        cancelText: "Keep Editing",
        destructive: true,
      })
      if (!discard) return
    }
    setIsEditingNominees(false)
    setEditNominees([])
    setEditNomineesBaseline("[]")
    setNomineeDraftOpen(false)
    setNomineeError("")
  }

  const handleSaveNominees = async () => {
    if (!account || !nomineesDirty || isSavingNominees) return
    if (nomineeSaveBlocker) {
      setNomineeError(nomineeSaveBlocker)
      return
    }
    setNomineeError("")
    const accNo = account.account_number
    await popup.confirm({
      title: "Save Nominees",
      message:
        editNominees.length === 0
          ? `Remove all nominees of account ${accNo}?`
          : `Save ${editNominees.length} nominee${editNominees.length !== 1 ? "s" : ""} (total ${editNomineeTotals.total}%) for account ${accNo}?`,
      confirmText: "Save",
      destructive: editNominees.length === 0,
      onConfirm: async () => {
        setIsSavingNominees(true)
        try {
          const res = await fetch("/api/savings/nominees", {
            method: "PUT",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ account_number: accNo, nominees: editNominees }),
          })
          if (res.status === 401) {
            router.push("/login")
            return
          }
          const data = await res.json().catch(() => ({}))
          if (!res.ok || !data.success) {
            setNomineeError(data.error || "Failed to update nominee details.")
            return
          }
          setIsEditingNominees(false)
          setEditNominees([])
          setEditNomineesBaseline("[]")
          fetchNominees(accNo)
          setSuccessMessage(data.changed > 0
            ? `Nominee details for account ${accNo} have been updated successfully.`
            : `No changes to the nominee details of account ${accNo} were made.`)
          setSuccessOpen(true)
        } catch {
          setNomineeError("Failed to update nominee details. Please try again.")
        } finally {
          setIsSavingNominees(false)
        }
      },
    })
  }

  const handleSubmitTransaction = async () => {
    if (!account) return
    const amt = parseFloat(txnAmount)
    if (isNaN(amt) || amt <= 0) {
      setTxnError("Enter a valid positive amount.")
      return
    }

    setIsSubmittingTxn(true)
    setTxnError("")

    try {
      const res = await fetch("/api/savings/transactions", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountNumber: account.account_number,
          transactionType: txnType,
          amount: amt,
          description: txnDescription || undefined,
          referenceNumber: txnReference || undefined,
        }),
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error)

      // Update local balance
      setAccount({ ...account, available_balance: data.newBalance, clear_balance: data.newBalance })

      // Reset form
      setTxnAmount("")
      setTxnDescription("")
      setTxnReference("")
      setSuccessMessage(data.message)
      setSuccessOpen(true)

      // Refresh transactions
      fetchTransactions(account.account_number)
    } catch (e: any) {
      setTxnError(e.message || "Transaction failed. Please try again.")
    } finally {
      setIsSubmittingTxn(false)
    }
  }

  const handleAccountListSearch = async () => {
    setIsSearchingList(true)
    setHasSearched(true)
    setAccount(null)
    setSearchError("")
    setPage(1)
    const criteria = {
      accountNumber: searchFields.account_number.trim(),
      memberNumber: searchFields.membership_no.trim(),
      memberName: searchFields.member_name.trim(),
      fatherName: searchFields.father_name.trim(),
      spouseName: searchFields.spouse_name.trim(),
      aadhaarNumber: searchFields.aadhaar_number.trim(),
      contactNo: searchFields.contact_no.trim(),
    }
    // Clear the search inputs; the results below stay visible
    setSearchFields({
      account_number: "",
      membership_no: "",
      member_name: "",
      father_name: "",
      spouse_name: "",
      aadhaar_number: "",
      contact_no: "",
    })
    try {
      const res = await fetch("/api/savings/account-search", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(criteria),
      })

      const data = await res.json()
      if (data.success) {
        setSearchResults(data.results || [])
      } else {
        setSearchResults([])
      }
    } catch {
      setSearchResults([])
    } finally {
      setIsSearchingList(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(searchResults.length / pageSize))
  const paginatedResults = searchResults.slice((page - 1) * pageSize, page * pageSize)

  const handleSelectAccount = (result: SearchResult) => {
    handleSearch(result.account_number)
  }

  const handleBackToResults = () => {
    setAccount(null)
    setSearchError("")
    setIsEditing(false)
  }

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case "active":
        return "bg-teal-100 text-teal-700"
      case "dormant":
        return "bg-amber-100 text-amber-700"
      case "closed":
        return "bg-red-100 text-red-700"
      case "frozen":
        return "bg-blue-100 text-blue-700"
      default:
        return ""
    }
  }

  const formatDate = (d: string | null) => {
    if (!d) return "---"
    return formatDisplayDate(d)
  }

  const formatCurrency = (v: Numeric) => formatINR(v, { empty: "---" })

  return (
    <DashboardWrapper>
      <div className="">
        <div className="">
          <main className="flex-1 overflow-y-auto bg-background p-4">
            {/* Header */}
            <div className="mb-6 flex items-center gap-4">
              <Button
                variant="outline"
                size="icon"
                onClick={() => router.push("/savings")}
                className="h-10 w-10 bg-transparent"
              >
                <ArrowLeft className="h-5 w-5" />
              </Button>
              <div>
                <h1 className="text-3xl font-bold tracking-tight text-foreground">View / Modify Account</h1>
                <p className="text-muted-foreground">Search and manage savings account details</p>
              </div>
            </div>

            {/* Search Card */}
            <Card className="mb-6">
              <CardHeader className="">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Search className="h-4 w-4" />
                  Search Savings Account
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4 lg:grid-cols-8">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Account Number</Label>
                    <Input
                      placeholder="Enter account no."
                      value={searchFields.account_number}
                      onChange={(e) => setSearchFields({ ...searchFields, account_number: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && handleAccountListSearch()}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Membership No.</Label>
                    <Input
                      placeholder="Enter membership no."
                      value={searchFields.membership_no}
                      onChange={(e) => setSearchFields({ ...searchFields, membership_no: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && handleAccountListSearch()}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Member Name</Label>
                    <Input
                      placeholder="Enter name"
                      value={searchFields.member_name}
                      onChange={(e) => setSearchFields({ ...searchFields, member_name: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && handleAccountListSearch()}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Father Name</Label>
                    <Input
                      placeholder="Enter father name"
                      value={searchFields.father_name}
                      onChange={(e) => setSearchFields({ ...searchFields, father_name: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && handleAccountListSearch()}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Spouse Name</Label>
                    <Input
                      placeholder="Enter spouse name"
                      value={searchFields.spouse_name}
                      onChange={(e) => setSearchFields({ ...searchFields, spouse_name: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && handleAccountListSearch()}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Aadhaar Number</Label>
                    <Input
                      placeholder="Enter Aadhaar"
                      value={searchFields.aadhaar_number}
                      onChange={(e) => setSearchFields({ ...searchFields, aadhaar_number: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && handleAccountListSearch()}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Phone No.</Label>
                    <Input
                      placeholder="Enter Phone no."
                      value={searchFields.contact_no}
                      onChange={(e) => setSearchFields({ ...searchFields, contact_no: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && handleAccountListSearch()}
                    />
                  </div>
                  <div className="flex items-end">
                    <Button onClick={handleAccountListSearch} disabled={isSearchingList} className="w-full gap-2">
                      <Search className="h-4 w-4" />
                      {isSearchingList ? "Searching..." : "Search"}
                    </Button>
                  </div>
                </div>
                {isSearching && (
                  <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Loading account details...
                  </div>
                )}
                {searchError && <p className="mt-3 text-sm text-red-500">{searchError}</p>}
              </CardContent>
            </Card>

            {/* Account Details */}
            {account && (
              <div className="space-y-4">
                <Button variant="outline" size="sm" onClick={handleBackToResults} className="gap-2 bg-transparent">
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to results
                </Button>
                <div className="grid gap-6 lg:grid-cols-3">
                {/* Left Column - Main Content */}
                <div className="space-y-6 lg:col-span-2">
                  <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                    <TabsList className="grid w-full grid-cols-4">
                      <TabsTrigger value="overview">Account Overview</TabsTrigger>
                      <TabsTrigger value="transactions">Transactions</TabsTrigger>
                      {/* <TabsTrigger value="member">Member Details</TabsTrigger> */}
                      <TabsTrigger value="nominees">Nominees</TabsTrigger>
                      <TabsTrigger value="scheme">Scheme Details</TabsTrigger>
                    </TabsList>

                    {/* Overview Tab */}
                    <TabsContent value="overview" className="space-y-4 pt-4">
                      <Card>
                        <CardHeader className="flex flex-row items-center justify-between">
                          <div>
                            <CardTitle className="text-lg">Account Information</CardTitle>
                            <CardDescription>Core account details and balances</CardDescription>
                          </div>
                          {!isEditing ? (
                            <Button variant="outline" size="sm" onClick={handleStartEdit} className="bg-transparent">
                              <Edit3 className="mr-2 h-4 w-4" />
                              Modify
                            </Button>
                          ) : (
                            <div className="flex gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={handleCancelEdit}
                                disabled={isSaving}
                                className="bg-transparent"
                              >
                                <X className="mr-2 h-4 w-4" />
                                Cancel
                              </Button>
                              <Button size="sm" onClick={handleSave} disabled={isSaving} className="bg-teal-600 hover:bg-teal-700 text-white">
                                {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                                Save
                              </Button>
                            </div>
                          )}
                        </CardHeader>
                        <CardContent>
                          <div className="grid gap-6">
                            <div className="grid grid-cols-2 gap-x-8 gap-y-5">
                              <div>
                                <Label className="text-xs text-muted-foreground">Account Number</Label>
                                <p className="mt-1 font-mono text-sm font-semibold">{account.account_number}</p>
                              </div>
                              <div>
                                <Label className="text-xs text-muted-foreground">Membership Number</Label>
                                <p className="mt-1 font-mono text-sm font-semibold">{account.membership_no}</p>
                              </div>
                              <div>
                                <Label className="text-xs text-muted-foreground">Opening Date</Label>
                                <p className="mt-1 text-sm font-medium">{formatDate(account.opening_date)}</p>
                              </div>
                              <div>
                                <Label className="text-xs text-muted-foreground">Account Status</Label>
                                {isEditing ? (
                                  <Select value={editStatus} onValueChange={setEditStatus}>
                                    <SelectTrigger className="mt-1 h-8 w-50">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="Active">Active</SelectItem>
                                      <SelectItem value="Active">Inactive</SelectItem>
                                      <SelectItem value="Dormant">Dormant</SelectItem>
                                      <SelectItem value="Frozen">Suspended</SelectItem>
                                      <SelectItem value="Frozen">Frozen</SelectItem>
                                      <SelectItem value="Closed">Closed</SelectItem>
                                      <SelectItem value="Closed">Deceased</SelectItem>
                                    </SelectContent>
                                  </Select>
                                ) : (
                                  <div className="mt-1">
                                    <Badge className={getStatusColor(account.account_status)}>
                                      {account.account_status}
                                    </Badge>
                                  </div>
                                )}
                              </div>
                              <div>
                                <Label className="text-xs text-muted-foreground">Interest Rate</Label>
                                <p className="mt-1 text-sm font-semibold text-teal-600">{account.interest_rate}% p.a.</p>
                              </div>
                              <div>
                                <Label className="text-xs text-muted-foreground">Last Interest Calculated</Label>
                                <p className="mt-1 text-sm font-medium">{formatDate(account.last_interest_calculated_date)}</p>
                              </div>
                              <div>
                                <Label className="text-xs text-muted-foreground">Operation Type</Label>
                                {isEditing ? (
                                  <Select value={editOperationType} onValueChange={handleOperationTypeChange}>
                                    <SelectTrigger id="edit-operation-type" aria-label="Operation Type" className="mt-1 h-8 w-50">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {SAVINGS_OPERATION_TYPES.map((op) => (
                                        <SelectItem key={op.value} value={op.value}>
                                          {op.label}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                ) : (
                                  <p className="mt-1 text-sm font-medium">
                                    {savingsOperationTypeLabel(account.operation_type)}
                                  </p>
                                )}
                              </div>
                              {isEditing && needsSecondaryHolder(editOperationType) && (
                                <div className="col-span-2 space-y-3 rounded-lg border-2 border-dashed border-teal-500/60 p-4">
                                  <Label htmlFor="edit-secondary-holder" className="text-sm font-semibold text-foreground">
                                    Secondary Holder <span className="text-red-600" aria-hidden="true">*</span>
                                  </Label>
                                  <div className="flex gap-2">
                                    <div className="relative min-w-0 flex-1">
                                      <Input
                                        id="edit-secondary-holder"
                                        placeholder="Enter secondary holder's membership number"
                                        value={editSecondaryNo}
                                        onChange={(e) => {
                                          secondaryLookupSeq.current++
                                          setEditSecondaryNo(e.target.value)
                                          setEditSecondary(null)
                                          setSecondaryError("")
                                          setIsSecondarySearching(false)
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault()
                                            loadSecondaryHolder(editSecondaryNo)
                                          }
                                        }}
                                        onBlur={() => {
                                          // Typed a number and left the field: look it up (once)
                                          if (editSecondaryNo.trim() && !editSecondary && !isSecondarySearching && !secondaryError) {
                                            loadSecondaryHolder(editSecondaryNo)
                                          }
                                        }}
                                        autoComplete="off"
                                        inputMode="numeric"
                                        disabled={isSaving}
                                        className="pr-9"
                                        aria-required="true"
                                        aria-invalid={!!secondaryError}
                                        aria-describedby="edit-secondary-holder-error"
                                      />
                                      {isSecondarySearching && (
                                        <Loader2
                                          className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground"
                                          aria-label="Looking up member"
                                        />
                                      )}
                                    </div>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      className="shrink-0"
                                      disabled={isSaving}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => setSecondarySearchOpen(true)}
                                    >
                                      Find Member
                                    </Button>
                                  </div>
                                  {secondaryError && (
                                    <p id="edit-secondary-holder-error" className="text-sm text-red-600" role="alert">
                                      {secondaryError}
                                    </p>
                                  )}
                                  {editSecondary && (
                                    <div className="flex items-start gap-4 rounded-lg border border-teal-200 bg-teal-50/40 p-3 text-sm dark:border-teal-800 dark:bg-teal-950/20">
                                      <dl className="grid flex-1 grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
                                        <div>
                                          <dt className="inline text-muted-foreground">Name: </dt>
                                          <dd className="inline font-medium">{editSecondary.full_name || "---"}</dd>
                                        </div>
                                        <div>
                                          <dt className="inline text-muted-foreground">Father&apos;s Name: </dt>
                                          <dd className="inline font-medium">{editSecondary.father_name || "---"}</dd>
                                        </div>
                                        <div>
                                          <dt className="inline text-muted-foreground">Membership No: </dt>
                                          <dd className="inline font-mono font-medium">{editSecondary.membership_no}</dd>
                                        </div>
                                        <div>
                                          <dt className="inline text-muted-foreground">Date of Birth: </dt>
                                          <dd className="inline font-medium">{editSecondary.date_of_birth ? formatDate(editSecondary.date_of_birth) : "---"}</dd>
                                        </div>
                                      </dl>
                                      {editSecondary.status && (
                                        <Badge variant="outline" className="shrink-0 border-teal-300 text-xs uppercase text-teal-700">
                                          {editSecondary.status}
                                        </Badge>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                              {!isEditing && account.operation_type !== "SINGLE" && account.secondary_membership_no && (
                                <div>
                                  <Label className="text-xs text-muted-foreground">Secondary Holder</Label>
                                  <p className="mt-1 text-sm font-medium">
                                    {account.secondary_holder_name || "---"}{" "}
                                    <span className="font-mono text-muted-foreground">({account.secondary_membership_no})</span>
                                  </p>
                                  {account.secondary_holder_mobile && (
                                    <p className="text-xs text-muted-foreground">{account.secondary_holder_mobile}</p>
                                  )}
                                </div>
                              )}
                              <div>
                                <Label className="text-xs text-muted-foreground">Ledger Folio No</Label>
                                {isEditing ? (
                                  <Input
                                    value={editRefNo}
                                    onChange={(e) => setEditRefNo(e.target.value)}
                                    placeholder="Enter ledger folio no."
                                    className="mt-1 h-8 w-50"
                                  />
                                ) : (
                                  <p className="mt-1 font-mono text-sm font-medium">{account.ref_no || "---"}</p>
                                )}
                              </div>
                              <div>
                                <Label className="text-xs text-muted-foreground">Cheque Required</Label>
                                {isEditing ? (
                                  <div className="mt-1 flex h-8 items-center gap-2">
                                    <Checkbox
                                      id="edit-cheque-required"
                                      checked={editChequeRequired}
                                      onCheckedChange={(checked) => setEditChequeRequired(checked === true)}
                                    />
                                    <Label htmlFor="edit-cheque-required" className="text-sm font-normal cursor-pointer">
                                      {editChequeRequired ? "Yes" : "No"}
                                    </Label>
                                  </div>
                                ) : (
                                  <div className="mt-1">
                                    <Badge variant="outline" className={account.is_cheque_required ? "border-teal-300 text-teal-700" : ""}>
                                      {account.is_cheque_required ? "Yes" : "No"}
                                    </Badge>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Balances */}
                            <div className="rounded-lg border bg-muted/30 p-4">
                              <h4 className="mb-3 text-sm font-semibold text-foreground">Balance Summary</h4>
                              <div className="grid grid-cols-3 gap-4">
                                <div className="rounded-md border bg-background p-3 text-center">
                                  <p className="text-xs text-muted-foreground">Available Balance</p>
                                  <p className="mt-1 text-lg font-bold text-foreground">{formatCurrency(account.available_balance)}</p>
                                </div>
                                <div className="rounded-md border bg-background p-3 text-center">
                                  <p className="text-xs text-muted-foreground">Clear Balance</p>
                                  <p className="mt-1 text-lg font-bold text-foreground">{formatCurrency(account.clear_balance)}</p>
                                </div>
                                <div className="rounded-md border bg-background p-3 text-center">
                                  <p className="text-xs text-muted-foreground">Unclear Balance</p>
                                  <p className="mt-1 text-lg font-bold text-foreground">{formatCurrency(account.unclear_balance)}</p>
                                </div>
                              </div>
                            </div>

                            {account.account_closed_date && (
                              <div className="rounded-lg border border-red-200 bg-red-50 p-4">
                                <div className="flex items-center gap-2">
                                  <Calendar className="h-4 w-4 text-red-600" />
                                  <span className="text-sm font-medium text-red-700">
                                    Account Closed on {formatDate(account.account_closed_date)}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    </TabsContent>

                    {/* Transactions Tab */}
                    <TabsContent value="transactions" className="space-y-4 pt-4">
                      {/* Transaction Form */}
                      {/* <Card>
                        <CardHeader>
                          <CardTitle className="text-lg">New Transaction</CardTitle>
                          <CardDescription>Process a deposit or withdrawal on this account</CardDescription>
                        </CardHeader>
                        <CardContent>
                          {account.account_status?.toLowerCase() !== "active" ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700">
                              Transactions are only allowed on active accounts. Current status: <strong>{account.account_status}</strong>
                            </div>
                          ) : (
                            <div className="space-y-4">
                              <div className="flex gap-2">
                                <Button
                                  variant={txnType === "deposit" ? "default" : "outline"}
                                  onClick={() => setTxnType("deposit")}
                                  className={txnType === "deposit" ? "bg-teal-600 hover:bg-teal-700 text-white" : "bg-transparent"}
                                >
                                  <Plus className="mr-2 h-4 w-4" />
                                  Deposit
                                </Button>
                                <Button
                                  variant={txnType === "withdrawal" ? "default" : "outline"}
                                  onClick={() => setTxnType("withdrawal")}
                                  className={txnType === "withdrawal" ? "bg-orange-600 hover:bg-orange-700 text-white" : "bg-transparent"}
                                >
                                  <Minus className="mr-2 h-4 w-4" />
                                  Withdrawal
                                </Button>
                              </div>

                              <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                  <Label htmlFor="txn-amount">Amount (INR)</Label>
                                  <Input
                                    id="txn-amount"
                                    type="amount"
                                    min="0"
                                    step="0.01"
                                    placeholder="Enter amount"
                                    value={txnAmount}
                                    onChange={(e) => setTxnAmount(e.target.value)}
                                  />
                                </div>
                                <div className="space-y-2">
                                  <Label htmlFor="txn-ref">Reference Number (Optional)</Label>
                                  <Input
                                    id="txn-ref"
                                    placeholder="e.g. Receipt No."
                                    value={txnReference}
                                    onChange={(e) => setTxnReference(e.target.value)}
                                  />
                                </div>
                              </div>

                              <div className="space-y-2">
                                <Label htmlFor="txn-desc">Description (Optional)</Label>
                                <Textarea
                                  id="txn-desc"
                                  placeholder="Transaction description"
                                  rows={2}
                                  value={txnDescription}
                                  onChange={(e) => setTxnDescription(e.target.value)}
                                />
                              </div>

                              {txnError && <p className="text-sm text-red-500">{txnError}</p>}

                              <Button
                                onClick={handleSubmitTransaction}
                                disabled={isSubmittingTxn || !txnAmount}
                                className={txnType === "deposit" ? "bg-teal-600 hover:bg-teal-700 text-white" : "bg-orange-600 hover:bg-orange-700 text-white"}
                              >
                                {isSubmittingTxn ? (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                ) : txnType === "deposit" ? (
                                  <ArrowDownRight className="mr-2 h-4 w-4" />
                                ) : (
                                  <ArrowUpRight className="mr-2 h-4 w-4" />
                                )}
                                {txnType === "deposit" ? "Process Deposit" : "Process Withdrawal"}
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card> */}

                      {/* Transaction History */}
                      <Card>
                        <CardHeader className="flex flex-row items-center justify-between">
                          <div>
                            <CardTitle className="text-lg">Transaction History</CardTitle>
                            <CardDescription>Posted (verified) transactions on this account</CardDescription>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => fetchTransactions(account.account_number)}
                            disabled={isLoadingTxns}
                            className="bg-transparent"
                          >
                            {isLoadingTxns ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <History className="mr-2 h-4 w-4" />}
                            Refresh
                          </Button>
                        </CardHeader>
                        <CardContent>
                          {isLoadingTxns ? (
                            <div className="flex items-center justify-center py-8">
                              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                            </div>
                          ) : transactions.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-10 text-center">
                              <History className="h-10 w-10 text-muted-foreground" />
                              <p className="mt-3 text-sm text-muted-foreground">No transactions found for this account.</p>
                            </div>
                          ) : (
                            <div className="overflow-x-auto">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead>Date</TableHead>
                                    <TableHead>Type</TableHead>
                                    <TableHead>Description</TableHead>
                                    <TableHead className="text-right">Amount</TableHead>
                                    <TableHead className="text-right">Balance</TableHead>
                                    <TableHead>By</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {transactions.map((txn) => (
                                    <TableRow key={txn.id}>
                                      <TableCell className="whitespace-nowrap text-sm">
                                        {formatDate(txn.transaction_date)}
                                      </TableCell>
                                      <TableCell>
                                        <Badge
                                          className={
                                            txn.transaction_type === "DEPOSIT"
                                              ? "bg-teal-100 text-teal-700"
                                              : txn.transaction_type === "withdrawal"
                                                ? "bg-orange-100 text-orange-700"
                                                : "bg-blue-100 text-blue-700"
                                          }
                                        >
                                          {txn.transaction_type === "DEPOSIT" ? (
                                            <ArrowDownRight className="mr-1 h-3 w-3" />
                                          ) : (
                                            <ArrowUpRight className="mr-1 h-3 w-3" />
                                          )}
                                          {txn.transaction_type}
                                        </Badge>
                                      </TableCell>
                                      <TableCell className="max-w-[200px] truncate text-sm">
                                        {txn.description || "---"}
                                      </TableCell>
                                      <TableCell className="text-right font-semibold">
                                        <span className={txn.transaction_type === "DEPOSIT" ? "text-teal-600" : "text-orange-600"}>
                                          {txn.transaction_type === "DEPOSIT" ? "+" : "-"}
                                          {formatCurrency(txn.credit_amount || txn.debit_amount)}
                                        </span>
                                      </TableCell>
                                      <TableCell className="text-right font-mono text-sm">
                                        {formatCurrency(txn.running_balance)}
                                      </TableCell>
                                      <TableCell className="text-sm text-muted-foreground">{txn.performed_by}</TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    </TabsContent>

                    {/* Member Tab */}
                    {/* <TabsContent value="member" className="space-y-4 pt-4">
                      <Card>
                        <CardHeader>
                          <CardTitle className="text-lg">Member Information</CardTitle>
                          <CardDescription>Details of the account holder</CardDescription>
                        </CardHeader>
                        <CardContent>
                          <div className="grid grid-cols-2 gap-x-8 gap-y-5">
                            <div>
                              <Label className="text-xs text-muted-foreground">Full Name</Label>
                              <p className="mt-1 text-sm font-semibold">{account.full_name}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Father Name</Label>
                              <p className="mt-1 text-sm font-medium">{account.father_name || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Customer Code</Label>
                              <p className="mt-1 font-mono text-sm font-medium">{account.customer_code?.trim()}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Membership Number</Label>
                              <p className="mt-1 font-mono text-sm font-medium">{account.membership_no}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Member Type</Label>
                              <Badge variant="outline" className="mt-1">{account.member_type}</Badge>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Membership Class</Label>
                              <p className="mt-1 text-sm font-medium">{account.membership_class?.trim() || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Gender</Label>
                              <p className="mt-1 text-sm font-medium">{account.gender || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Date of Birth</Label>
                              <p className="mt-1 text-sm font-medium">{formatDate(account.date_of_birth)}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Mobile Number</Label>
                              <p className="mt-1 text-sm font-medium">{account.mobile_no || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Email</Label>
                              <p className="mt-1 text-sm font-medium">{account.email || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Aadhaar Number</Label>
                              <p className="mt-1 font-mono text-sm font-medium">{account.aadhaar_no?.trim() || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Join Date</Label>
                              <p className="mt-1 text-sm font-medium">{formatDate(account.join_date)}</p>
                            </div>
                          </div>

                          
                          <div className="mt-6 rounded-lg border bg-muted/30 p-4">
                            <h4 className="mb-3 text-sm font-semibold text-foreground">Address</h4>
                            <p className="text-sm text-foreground leading-relaxed">
                              {[account.address_line1, account.village, account.district, account.state, account.pincode]
                                .filter(Boolean)
                                .join(", ") || "---"}
                            </p>
                          </div>
                        </CardContent>
                      </Card>
                    </TabsContent> */}

                    {/* Nominees Tab */}
                    <TabsContent value="nominees" className="space-y-4 pt-4">
                      <Card>
                        <CardHeader className="flex flex-row items-center justify-between">
                          <div>
                            <CardTitle className="text-lg">Nominee Details</CardTitle>
                            <CardDescription>Nominees registered against this account (up to {MAX_NOMINEES})</CardDescription>
                          </div>
                          {!isEditingNominees ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={handleEditNomineesStart}
                              disabled={isLoadingEditNominees || isLoadingNominees}
                              className="bg-transparent"
                            >
                              {isLoadingEditNominees ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Edit3 className="mr-2 h-4 w-4" />}
                              Modify
                            </Button>
                          ) : (
                            <div className="flex items-center gap-2">
                              {nomineesDirty && (
                                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-700">
                                  Unsaved nominee changes
                                </Badge>
                              )}
                              <Button variant="outline" size="sm" onClick={handleCancelNomineesEdit} disabled={isSavingNominees} className="bg-transparent">
                                <X className="mr-2 h-4 w-4" />
                                Cancel
                              </Button>
                              <Button
                                size="sm"
                                onClick={handleSaveNominees}
                                disabled={!nomineesDirty || isSavingNominees || !!nomineeSaveBlocker}
                                className="bg-teal-600 hover:bg-teal-700 text-white"
                              >
                                {isSavingNominees ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                                Save
                              </Button>
                            </div>
                          )}
                        </CardHeader>
                        <CardContent className="space-y-4">
                          {isLoadingNominees ? (
                            <div className="flex items-center justify-center py-10">
                              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                            </div>
                          ) : !isEditingNominees ? (
                            nominees.length > 0 ? (
                              <div className="rounded-lg border divide-y">
                                {nominees.map((n, idx) => (
                                  <div key={idx} className="flex items-center gap-3 px-3 py-2.5">
                                    <div className="flex h-6 w-6 items-center justify-center rounded-full bg-teal-100 text-xs font-bold text-teal-700">
                                      {idx + 1}
                                    </div>
                                    <div>
                                      <p className="text-sm font-medium">{n.name}</p>
                                      <p className="text-xs text-muted-foreground">
                                        {n.relation}{n.phone ? ` · Ph ${n.phone}` : ""}{n.percentage ? ` · ${n.percentage}%` : ""}
                                      </p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-col items-center justify-center py-10 text-center">
                                <UserPlus className="h-8 w-8 text-muted-foreground/30" />
                                <p className="mt-2 text-sm text-muted-foreground">No nominees registered for this account.</p>
                              </div>
                            )
                          ) : (
                            <>
                              <p className="text-xs text-muted-foreground">
                                Add, edit or remove nominees, then click Save. Up to {MAX_NOMINEES} nominees; shares must total exactly 100%.
                              </p>
                              <NomineeEditor
                                nominees={editNominees}
                                onChange={setEditNominees}
                                asOfDate={businessDate || undefined}
                                excludeMembershipNo={String(account.membership_no)}
                                excludeMessage="The account holder cannot be their own nominee."
                                disabled={isSavingNominees}
                                showMemberSearch
                                enrollRules
                                allowEdit
                                confirmRemove
                                onDraftStartedChange={setNomineeDraftOpen}
                              />
                              {nomineesDirty && nomineeSaveBlocker && !nomineeError && (
                                <p className="text-sm text-red-600" role="alert">{nomineeSaveBlocker}</p>
                              )}
                              {nomineeError && <p className="text-sm text-red-500" role="alert">{nomineeError}</p>}
                            </>
                          )}
                        </CardContent>
                      </Card>
                    </TabsContent>

                    {/* Scheme Tab */}
                    <TabsContent value="scheme" className="space-y-4 pt-4">
                      <Card>
                        <CardHeader>
                          <CardTitle className="text-lg">Scheme Information</CardTitle>
                          <CardDescription>Details of the savings scheme linked to this account</CardDescription>
                        </CardHeader>
                        <CardContent>
                          <div className="grid grid-cols-2 gap-x-8 gap-y-5">
                            <div>
                              <Label className="text-xs text-muted-foreground">Scheme Name</Label>
                              <p className="mt-1 text-sm font-semibold">{account.scheme_name}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Scheme ID</Label>
                              <p className="mt-1 font-mono text-sm font-medium">{account.scheme_id}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Interest Rate</Label>
                              <p className="mt-1 text-sm font-semibold text-teal-600">{account.interest_rate}% per annum</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Interest Frequency</Label>
                              <p className="mt-1 text-sm font-medium">{account.interest_frequency || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Interest Calculation Method</Label>
                              <p className="mt-1 text-sm font-medium">{account.interest_calculation_method || "---"}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Minimum Balance</Label>
                              <p className="mt-1 text-sm font-medium">{formatCurrency(account.min_balance)}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Minimum Deposit</Label>
                              <p className="mt-1 text-sm font-medium">{formatCurrency(account.minimum_deposit)}</p>
                            </div>
                            <div>
                              <Label className="text-xs text-muted-foreground">Maximum Deposit</Label>
                              <p className="mt-1 text-sm font-medium">{formatCurrency(account.maximum_deposit)}</p>
                            </div>
                          </div>

                          {account.scheme_description && (
                            <div className="mt-6 rounded-lg border bg-muted/30 p-4">
                              <h4 className="mb-2 text-sm font-semibold text-foreground">Scheme Description</h4>
                              <p className="text-sm text-muted-foreground leading-relaxed">{account.scheme_description}</p>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    </TabsContent>
                  </Tabs>
                </div>

                {/* Right Column - Quick Info Sidebar */}
                <div className="space-y-6">
                  {/* Account Quick Info */}
                  {/* <Card>
                    <CardHeader className="pb-3">
                      <div className="flex items-center gap-2">
                        <CreditCard className="h-4 w-4 text-muted-foreground" />
                        <CardTitle className="text-sm font-medium">Account Quick Info</CardTitle>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div>
                        <p className="text-xs text-muted-foreground">Account Number</p>
                        <p className="font-mono text-sm font-bold">{account.account_number}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Status</p>
                        <Badge className={`mt-1 ${getStatusColor(account.account_status)}`}>{account.account_status}</Badge>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Available Balance</p>
                        <p className="text-xl font-bold text-foreground">{formatCurrency(account.available_balance)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Interest Rate</p>
                        <p className="text-sm font-semibold text-teal-600">{account.interest_rate}% p.a.</p>
                      </div>
                    </CardContent>
                  </Card> */}

                  {/* Member Summary — shared card and View Member Details popup */}
                  <MemberSummaryCard memberInfo={summaryMember} />

                  {/* Scheme Quick Info */}
                  {/* <Card>
                    <CardHeader className="pb-3">
                      <div className="flex items-center gap-2">
                        <Banknote className="h-4 w-4 text-muted-foreground" />
                        <CardTitle className="text-sm font-medium">Scheme Info</CardTitle>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div>
                        <p className="text-xs text-muted-foreground">Scheme</p>
                        <p className="text-sm font-semibold">{account.scheme_name}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Min Balance</p>
                        <p className="text-sm font-medium">{formatCurrency(account.min_balance)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Interest Frequency</p>
                        <p className="text-sm font-medium">{account.interest_frequency || "---"}</p>
                      </div>
                    </CardContent>
                  </Card> */}
                </div>
                </div>
              </div>
            )}

            {/* Search Results */}
            {!account && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">
                    {hasSearched ? `Search Results (${searchResults.length})` : "Account Results"}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {isSearchingList ? (
                    <div className="flex items-center justify-center py-16">
                      <div className="text-center">
                        <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
                        <p className="text-sm text-muted-foreground">Searching accounts...</p>
                      </div>
                    </div>
                  ) : hasSearched && searchResults.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                      <Search className="mb-3 h-10 w-10 text-muted-foreground/30" />
                      <p className="text-base font-medium text-muted-foreground">No accounts found</p>
                      <p className="mt-1 text-sm text-muted-foreground/70">
                        Try adjusting your search criteria
                      </p>
                    </div>
                  ) : searchResults.length > 0 ? (
                    <div className="overflow-x-auto rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/50">
                            <TableHead className="font-semibold">Account No</TableHead>
                            <TableHead className="font-semibold">Member Name</TableHead>
                            <TableHead className="font-semibold">Father's Name</TableHead>
                            <TableHead className="font-semibold">Spouse's Name</TableHead>
                            <TableHead className="font-semibold">Phone Number</TableHead>
                            <TableHead className="font-semibold">Aadhaar Number</TableHead>
                            <TableHead className="font-semibold">Member No</TableHead>
                            <TableHead className="font-semibold">Scheme</TableHead>
                            <TableHead className="text-right font-semibold">Balance</TableHead>
                            <TableHead className="font-semibold">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {paginatedResults.map((result) => (
                            <TableRow
                              key={result.account_number}
                              className="cursor-pointer hover:bg-muted/50 transition-colors"
                              onClick={() => handleSelectAccount(result)}
                            >
                              <TableCell className="font-mono text-sm font-medium">{result.account_number}</TableCell>
                              <TableCell>
                                <div className="font-medium">{result.full_name}</div>
                              </TableCell>
                              <TableCell className="text-sm text-muted-foreground">{result.father_name || "---"}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{result.spouse_name || "---"}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{result.mobile_no || "---"}</TableCell>
                              <TableCell className="font-mono text-sm text-muted-foreground">{result.aadhaar_no?.trim() || "---"}</TableCell>
                              <TableCell className="font-mono text-sm">{result.membership_no}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{result.scheme_name}</TableCell>
                              <TableCell className="text-right font-mono text-sm font-semibold">
                                {formatCurrency(result.available_balance)}
                              </TableCell>
                              <TableCell>
                                <Badge className={getStatusColor(result.account_status)}>
                                  {result.account_status}
                                </Badge>
                              </TableCell>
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
                            {searchResults.length === 0
                              ? "No records"
                              : `${(page - 1) * pageSize + 1}\u2013${Math.min(page * pageSize, searchResults.length)} of ${searchResults.length}`}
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
                      <Search className="mb-3 h-10 w-10 text-muted-foreground/20" />
                      <p className="text-sm text-muted-foreground">
                        Search by account number, membership number, name, father name, Aadhaar, or contact number
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Success Dialog */}
            <AlertDialog open={successOpen} onOpenChange={setSuccessOpen}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="flex items-center gap-2 text-teal-600">
                    <CheckCircle2 className="h-6 w-6" />
                    Account Updated Successfully
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {successMessage || `The account ${account?.account_number} has been updated successfully.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogAction onClick={() => setSuccessOpen(false)}>Close</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </main>
        </div>
      </div>
      {/* Find Member — common Search Member popup, for the secondary holder */}
      <MemberLookupDialog
        open={secondarySearchOpen}
        onOpenChange={setSecondarySearchOpen}
        onSelect={handleSelectSecondary}
        typedMembershipNo={editSecondaryNo}
        excludeMembershipNo={account ? String(account.membership_no) : undefined}
      />
    </DashboardWrapper>
  )
}
