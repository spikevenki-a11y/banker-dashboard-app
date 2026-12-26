"use client"

import { formatDate as formatDisplayDate } from "@/lib/date-format"
import { useState } from "react"
import { useRouter } from "next/navigation"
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
import { ArrowLeft, Loader2, CheckCircle2, CreditCard, Banknote, ArrowUpRight, AlertTriangle, History } from "lucide-react"
import { LensInput } from "@/components/lens-input"
import { MemberLookupDialog, type MemberLookupResult } from "@/components/lookups/member-lookup"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { MemberSummaryCard, useMemberSummary } from "@/components/member-summary-card"
import { formatCurrency } from "@/lib/number-format"

type MemberInfo = {
  membership_id: string
  membership_no: string
  full_name: string
  email: string
  phone: string
  membership_class: string
  share_balance: number
  status: string
  joined_date: string
  branch_id: number
}

type ShareTransaction = {
  id: string
  voucher_type: string
  debit_amount: number
  credit_amount: number
  business_date: string
  voucher_no: number
  gl_batch_id: number
  status: string
  narration: string
}

function formatDate(d: string) {
  if (!d) return "---"
  return formatDisplayDate(d)
}

export default function ShareWithdrawalPage() {
  const router = useRouter()

  // Member lookup
  const [memberNo, setMemberNo] = useState("")
  const [isSearching, setIsSearching] = useState(false)
  const [memberInfo, setMemberInfo] = useState<MemberInfo | null>(null)
  // Member Summary card details (shared with Loans → New Loan Application)
  const summaryMember = useMemberSummary(memberInfo?.membership_no, memberInfo ? {
    full_name: memberInfo.full_name,
    membership_class: memberInfo.membership_class,
    status: memberInfo.status,
    mobile_no: memberInfo.phone,
  } : undefined)
  const [searchError, setSearchError] = useState("")

  // Transaction form
  const [amount, setAmount] = useState("")
  const [narration, setNarration] = useState("")
  const [voucherType, setVoucherType] = useState<"CASH" | "TRANSFER" | "">("")
  const [selectedBatch, setSelectedBatch] = useState<number>(0)
  const [isBatchPopupOpen, setIsBatchPopupOpen] = useState(false)
  const [incompleteBatches, setIncompleteBatches] = useState<any[]>([])

  // Submit
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successOpen, setSuccessOpen] = useState(false)
  const [successMessage, setSuccessMessage] = useState("")
  const [formError, setFormError] = useState("")

  // Member search dialog
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)

  // View member details popup

  // Transaction history
  const [transactions, setTransactions] = useState<ShareTransaction[]>([])
  const [isLoadingTxns, setIsLoadingTxns] = useState(false)

  const fetchTransactions = async (no: string) => {
    setIsLoadingTxns(true)
    try {
      const res = await fetch(
        `/api/share/transactions?membership_no=${encodeURIComponent(no)}&limit=10`,
        { credentials: "include" }
      )
      const data = await res.json()
      if (res.ok) setTransactions(data.transactions || [])
    } catch {
      // silent
    } finally {
      setIsLoadingTxns(false)
    }
  }

  const fetchMember = async (no: string) => {
    if (!no.trim()) return
    setIsSearching(true)
    setSearchError("")
    setMemberInfo(null)
    setTransactions([])
    try {
      const res = await fetch(
        `/api/memberships/share_details?membership_no=${encodeURIComponent(no.trim())}`,
        { credentials: "include" }
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Member not found")
      setMemberInfo({
        membership_id: data.membership_id,
        membership_no: data.membership_no,
        full_name: data.full_name,
        email: data.email || "",
        phone: data.phone || "",
        membership_class: data.membership_class || "",
        share_balance: Number(data.share_balance) || 0,
        status: data.status || "active",
        joined_date: data.joined_date || "",
        branch_id: data.branch_id || 0,
      })
      fetchTransactions(data.membership_no)
    } catch (err: any) {
      setSearchError(err.message || "Failed to fetch member details")
    } finally {
      setIsSearching(false)
    }
  }

  const handleMemberBlur = () => {
    if (memberNo.trim() && !memberInfo && !isSearching) fetchMember(memberNo)
  }

  // Lens popup: Select runs the same lookup as typing the number
  const handleSelectMember = (result: MemberLookupResult) => {
    const no = String(result.membership_no || "")
    setMemberNo(no)
    fetchMember(no)
  }

  const fetchIncompleteBatches = async () => {
    try {
      const res = await fetch("/api/fas/incomplete-batches", { credentials: "include" })
      const data = await res.json()
      if (res.ok && data.data) setIncompleteBatches(data.data)
    } catch {
      // silent
    }
  }

  const handleSubmit = async () => {
    if (!memberInfo) return
    if (!voucherType) { setFormError("Please select a voucher type."); return }
    const amt = parseFloat(amount)
    if (isNaN(amt) || amt <= 0) { setFormError("Enter a valid positive amount."); return }
    if (amt > memberInfo.share_balance) {
      setFormError(`Withdrawal amount exceeds available share balance of ${formatCurrency(memberInfo.share_balance)}.`)
      return
    }

    setIsSubmitting(true)
    setFormError("")
    try {
      const res = await fetch("/api/share/withdraw", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          membership_no: memberInfo.membership_no,
          voucher_type: voucherType,
          amount: amt,
          narration: narration || "Share Withdrawal",
          selectedBatch,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)

      setMemberInfo({ ...memberInfo, share_balance: memberInfo.share_balance - amt })
      setSuccessMessage(`Voucher No: ${data.voucher_no} | Amount: ${formatCurrency(amt)} | Status: ${data.status}`)
      setSuccessOpen(true)
      setAmount(""); setNarration(""); setVoucherType(""); setSelectedBatch(0)
      fetchTransactions(memberInfo.membership_no)
    } catch (e: any) {
      setFormError(e.message || "Share withdrawal failed. Please try again.")
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleReset = () => {
    setMemberNo(""); setMemberInfo(null); setSearchError("")
    setAmount(""); setNarration(""); setVoucherType(""); setSelectedBatch(0); setFormError("")
    setTransactions([])
  }

  const isActive = memberInfo?.status?.toUpperCase() === "ACTIVE"
  const balanceAfter = memberInfo && amount ? memberInfo.share_balance - Number(amount) : null
  const isInsufficientBalance = balanceAfter !== null && balanceAfter < 0

  return (
    <DashboardWrapper>
      <div className="">
        <div className="">
          <main className="flex-1 overflow-y-auto bg-background p-6">
            {/* Header */}
            <div className="mb-6 flex items-center gap-4">
              <Button
                variant="outline"
                size="icon"
                onClick={() => router.push("/members")}
                className="h-10 w-10 bg-transparent"
              >
                <ArrowLeft className="h-5 w-5" />
              </Button>
              <div>
                <h1 className="text-3xl font-bold tracking-tight text-foreground">Share Withdrawal</h1>
                <p className="text-muted-foreground">Withdraw share capital for a member</p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              {/* Left Column - Form */}
              <div className="space-y-6 lg:col-span-2">
                {/* Step 1: Member Lookup */}
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
                        1
                      </div>
                      <div>
                        <CardTitle className="text-lg">Member Information</CardTitle>
                        <CardDescription>Search for the member by membership number</CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="member-no">Membership Number *</Label>
                      <LensInput
                        id="member-no"
                        placeholder="Enter membership number"
                        value={memberNo}
                        autoComplete="off"
                        onChange={(e) => {
                          setMemberNo(e.target.value)
                          if (memberInfo) { setMemberInfo(null); setSearchError("") }
                        }}
                        onBlur={handleMemberBlur}
                        onKeyDown={(e) => e.key === "Enter" && fetchMember(memberNo)}
                        onLensClick={() => setSearchDialogOpen(true)}
                        lensLabel="Search member"
                        busy={isSearching}
                      />
                      {isSearching && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Loading member details...
                        </div>
                      )}
                      {searchError && <p className="text-sm text-red-500">{searchError}</p>}
                    </div>

                    {/* {memberInfo && (
                      <div className={`rounded-lg border p-4 ${isActive ? "border-orange-200 bg-orange-50/50" : "border-amber-200 bg-amber-50/50"}`}>
                        <div className="mb-3 flex items-center gap-2">
                          <CheckCircle2 className={`h-5 w-5 ${isActive ? "text-orange-600" : "text-amber-600"}`} />
                          <span className={`font-medium ${isActive ? "text-orange-700" : "text-amber-700"}`}>Member Found</span>
                          <Badge variant="outline" className={`ml-auto ${isActive ? "border-orange-300 text-orange-700" : "border-amber-300 text-amber-700"}`}>
                            {memberInfo.status}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                          <div>
                            <p className="text-xs text-muted-foreground">Member Name</p>
                            <p className="text-sm font-medium">{memberInfo.full_name}</p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Membership No</p>
                            <p className="text-sm font-mono font-medium">{memberInfo.membership_no}</p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Member Class</p>
                            <p className="text-sm font-medium">{memberInfo.membership_class}</p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Share Balance</p>
                            <p className="text-sm font-semibold text-orange-600">{formatCurrency(memberInfo.share_balance)}</p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Phone</p>
                            <p className="text-sm font-medium">{memberInfo.phone || "---"}</p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Joined Date</p>
                            <p className="text-sm font-medium">{formatDate(memberInfo.joined_date)}</p>
                          </div>
                        </div>
                      </div>
                    )} */}
                  </CardContent>
                </Card>

                {/* Step 2: Withdrawal Details */}
                <Card className={!memberInfo || !isActive ? "pointer-events-none opacity-50" : ""}>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
                        2
                      </div>
                      <div>
                        <CardTitle className="text-lg">Withdrawal Details</CardTitle>
                        <CardDescription>Enter the share withdrawal amount and transaction details</CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {!isActive && memberInfo && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700">
                        Transactions are only allowed for active members. Current status: <strong>{memberInfo.status}</strong>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="voucher-type">Transaction Type *</Label>
                        <Select
                          value={voucherType || ""}
                          onValueChange={(value) => {
                            setVoucherType(value === "CASH" ? "CASH" : value === "TRANSFER" ? "TRANSFER" : "")
                            if (value !== "TRANSFER") setSelectedBatch(0)
                          }}
                        >
                          <SelectTrigger id="voucher-type" className="w-full">
                            <SelectValue placeholder="Select type" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="CASH">Cash</SelectItem>
                            <SelectItem value="TRANSFER">Transfer</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="withdrawal-amount">Withdrawal Amount (INR) *</Label>
                        <Input
                          id="withdrawal-amount"
                          type="amount"
                          min="0"
                          step="0.01"
                          placeholder="Enter withdrawal amount"
                          value={amount}
                          onChange={(e) => setAmount(e.target.value)}
                        />
                        {memberInfo && (
                          <p className="text-xs text-muted-foreground">
                            Available: {formatCurrency(memberInfo.share_balance)}
                          </p>
                        )}
                      </div>
                    </div>

                    {isInsufficientBalance && (
                      <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        Withdrawal amount exceeds available share balance.
                      </div>
                    )}

                    {voucherType === "TRANSFER" && (
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label className="text-sm font-medium">GL Batch ID</Label>
                          <div className="flex gap-2">
                            <Input
                              value={selectedBatch && selectedBatch !== 0 ? selectedBatch : "New Batch"}
                              readOnly
                              placeholder="Select or create batch"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              className="bg-transparent"
                              onClick={() => { fetchIncompleteBatches(); setIsBatchPopupOpen(true) }}
                            >
                              Select
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label htmlFor="narration">Narration</Label>
                      <Textarea
                        id="narration"
                        placeholder="e.g. Share capital withdrawal"
                        rows={2}
                        value={narration}
                        onChange={(e) => setNarration(e.target.value)}
                      />
                    </div>

                    {formError && <p className="text-sm text-red-500">{formError}</p>}
                  </CardContent>
                </Card>

                {/* Step 3: Recent Transactions */}
                {memberInfo && (
                  <Card>
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
                            3
                          </div>
                          <div>
                            <CardTitle className="text-lg">Recent Transactions</CardTitle>
                            <CardDescription>Last 10 share withdrawal transactions for this member</CardDescription>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => fetchTransactions(memberInfo.membership_no)}
                          disabled={isLoadingTxns}
                          className="bg-transparent"
                        >
                          {isLoadingTxns ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <History className="mr-2 h-4 w-4" />}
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
                          <p className="mt-2 text-sm text-muted-foreground">No share withdrawal transactions found.</p>
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Date</TableHead>
                                <TableHead>Voucher</TableHead>
                                <TableHead>Batch</TableHead>
                                <TableHead>Narration</TableHead>
                                <TableHead className="text-right">Amount</TableHead>
                                <TableHead>Status</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {transactions.map((txn) => (
                                <TableRow key={txn.id}>
                                  <TableCell className="whitespace-nowrap text-sm">{formatDate(txn.business_date)}</TableCell>
                                  <TableCell className="text-sm">
                                    <Badge variant="outline">{txn.voucher_type || "---"}</Badge>
                                    {txn.voucher_no ? <span className="ml-1 text-xs text-muted-foreground">#{txn.voucher_no}</span> : null}
                                  </TableCell>
                                  <TableCell className="font-mono text-sm">{txn.gl_batch_id || "---"}</TableCell>
                                  <TableCell className="max-w-[150px] truncate text-sm">{txn.narration || "---"}</TableCell>
                                  <TableCell className="text-right font-semibold text-orange-600">
                                    {formatCurrency(txn.credit_amount)}
                                  </TableCell>
                                  <TableCell>
                                    <Badge variant="outline" className={
                                      txn.status === "COMPLETED" ? "border-teal-300 text-teal-700" :
                                      txn.status === "REJECTED" ? "border-red-300 text-red-700" :
                                      "border-amber-300 text-amber-700"
                                    }>
                                      {txn.status || "---"}
                                    </Badge>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* Action Buttons */}
                <div className="flex justify-end gap-3">
                  <Button variant="outline" onClick={handleReset} className="bg-transparent">
                    Reset
                  </Button>
                  <Button variant="outline" onClick={() => router.push("/members")} className="bg-transparent">
                    Cancel
                  </Button>
                  <Button
                    onClick={handleSubmit}
                    disabled={!memberInfo || !isActive || !amount || isInsufficientBalance || isSubmitting}
                    className="bg-orange-600 hover:bg-orange-700 text-white"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Processing...
                      </>
                    ) : (
                      <>
                        <ArrowUpRight className="mr-2 h-4 w-4" />
                        Process Withdrawal
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {/* Right Column - Summary Sidebar */}
              <div className="space-y-6">
                {/* Member Summary */}
                <MemberSummaryCard memberInfo={summaryMember} variant="compact" />

                {/* Share Details */}
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-muted-foreground" />
                      <CardTitle className="text-sm font-medium">Share Details</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {memberInfo ? (
                      <div className="space-y-3">
                        <div>
                          <p className="text-xs text-muted-foreground">Current Balance</p>
                          <p className="text-sm font-semibold text-orange-600">{formatCurrency(memberInfo.share_balance)}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Member Class</p>
                          <p className="text-sm font-semibold">{memberInfo.membership_class}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Joined Date</p>
                          <p className="text-sm font-semibold">{formatDate(memberInfo.joined_date)}</p>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">Select a member to see share details</p>
                    )}
                  </CardContent>
                </Card>

                {/* Withdrawal Summary */}
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-2">
                      <Banknote className="h-4 w-4 text-muted-foreground" />
                      <CardTitle className="text-sm font-medium">Withdrawal Summary</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      <div>
                        <p className="text-xs text-muted-foreground">Current Balance</p>
                        <p className="text-sm font-semibold">
                          {memberInfo ? formatCurrency(memberInfo.share_balance) : "---"}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Withdrawal Amount</p>
                        <p className="text-sm font-semibold text-orange-600">
                          {amount ? formatCurrency(Number(amount)) : "₹0.00"}
                        </p>
                      </div>
                      <div className="border-t pt-3">
                        <p className="text-xs text-muted-foreground">Balance After Withdrawal</p>
                        <p className={`text-lg font-bold ${isInsufficientBalance ? "text-red-600" : "text-orange-600"}`}>
                          {memberInfo && amount ? formatCurrency(balanceAfter!) : "---"}
                        </p>
                        {isInsufficientBalance && (
                          <p className="mt-1 flex items-center gap-1 text-xs text-red-600">
                            <AlertTriangle className="h-3 w-3" />
                            Insufficient balance
                          </p>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>

            {/* Member search popup (lens on Membership Number) */}
            <MemberLookupDialog
              open={searchDialogOpen}
              onOpenChange={setSearchDialogOpen}
              typedMembershipNo={memberNo}
              onSelect={handleSelectMember}
            />

            {/* Success Dialog */}
            <AlertDialog open={successOpen} onOpenChange={setSuccessOpen}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="flex items-center gap-2 text-orange-600">
                    <CheckCircle2 className="h-6 w-6" />
                    Share Withdrawal Successful!
                  </AlertDialogTitle>
                  <AlertDialogDescription asChild>
                    <div className="text-base">
                      <div className="mt-4 rounded-lg border border-orange-200 bg-orange-50 p-4">
                        <p className="text-sm text-orange-700">{successMessage}</p>
                        {memberInfo && (
                          <p className="mt-2 text-sm text-orange-700">
                            Member: <span className="font-semibold">{memberInfo.full_name}</span> | No:{" "}
                            <span className="font-mono font-semibold">{memberInfo.membership_no}</span>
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
                    Continue Withdrawing
                  </AlertDialogAction>
                  <AlertDialogAction
                    onClick={() => router.push("/members")}
                    className="bg-orange-600 hover:bg-orange-700 text-white"
                  >
                    Go to Members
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
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No incomplete batches found. A new batch will be created.
                    </p>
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
                                onClick={() => { setSelectedBatch(b.batch_id); setIsBatchPopupOpen(false) }}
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
                    onClick={() => { setSelectedBatch(0); setIsBatchPopupOpen(false) }}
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
