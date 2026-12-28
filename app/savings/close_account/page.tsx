"use client"

// Savings Management › Close Account
// Load a savings account, review the closure payout (balance + accrued interest),
// then post the closure voucher. The account is closed when the voucher is verified
// (an account with nothing to pay out is closed at once). See /api/savings/close-account.

import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { formatDate } from "@/lib/date-format"
import { formatCurrency } from "@/lib/number-format"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { MemberSummaryCard, useMemberSummary } from "@/components/member-summary-card"
import { GlBatchPickerDialog } from "@/components/gl-batch-picker-dialog"
import { LensInput } from "@/components/lens-input"
import { SavingsAccountLookupDialog } from "@/components/lookups/savings-account-lookup"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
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
import { AlertTriangle, ArrowLeft, Banknote, CheckCircle2, History, Loader2, Lock, XCircle } from "lucide-react"

type AccountInfo = {
  account_number: string
  membership_no: string
  scheme_name: string
  interest_rate: number
  available_balance: number
  account_status: string
  account_closed_date: string | null
  opening_date: string
  full_name: string
  father_name: string
  mobile_no: string
  member_type: string
}

type InterestCalc = {
  method: "DAILY_BALANCE" | "MINIMUM_BALANCE" | "MONTHLY_BALANCE"
  rate: number
  fromDate: string | null
  toDate: string | null
  days: number
  rawInterest: number
  interest: number
  rounding: string
  minBalanceForInterest: number
  minInterestPayable: number
  note: string | null
  periods: { label: string; from: string; to: string; days: number; basis: number; interest: number }[]
}

const METHOD_LABEL: Record<InterestCalc["method"], { name: string; basis: string }> = {
  DAILY_BALANCE: { name: "Daily balance", basis: "Daily Product" },
  MINIMUM_BALANCE: { name: "Minimum balance (10th to month end)", basis: "Min. Balance" },
  MONTHLY_BALANCE: { name: "Average monthly balance", basis: "Avg. Balance" },
}

type Preview = {
  balance: number
  interest: InterestCalc
  interestGlConfigured: boolean
  pendingTransactions: number
  pendingClosure: boolean
  blockers: string[]
  businessDate: string
}

type Transaction = {
  id: string
  transaction_type: string
  voucher_type: string | null
  debit_amount: number
  credit_amount: number
  running_balance: number
  narration: string
  voucher_no: number | null
  transaction_date: string
  status: string
  batch_status: string | null
}

type MemberAccount = { account_number: string; available_balance: number; account_status: string; scheme_name: string }

const CLOSURE_REASONS = [
  "Request of the member",
  "Death of the member",
  "Member relocated / transferred",
  "Account inactive / not required",
  "Membership cancelled",
  "Other",
]

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export default function CloseSavingsAccountPage() {
  const router = useRouter()

  // Account lookup
  const [membershipNo, setMembershipNo] = useState("")
  const [accountNumber, setAccountNumber] = useState("")
  const [memberAccounts, setMemberAccounts] = useState<MemberAccount[]>([])
  const [lookupError, setLookupError] = useState("")
  const [isLooking, setIsLooking] = useState(false)
  // Which field's lens opened the Search Savings Account popup (null = closed)
  const [searchFrom, setSearchFrom] = useState<"member" | "account" | null>(null)

  const [account, setAccount] = useState<AccountInfo | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [transactions, setTransactions] = useState<Transaction[]>([])

  const summaryMember = useMemberSummary(account?.membership_no, account ? {
    full_name: account.full_name,
    father_name: account.father_name,
    mobile_no: account.mobile_no,
    member_type: account.member_type || "---",
    status: account.account_status,
  } : undefined)

  // Closure form
  const [payInterest, setPayInterest] = useState(true)
  const [voucherType, setVoucherType] = useState<"CASH" | "TRANSFER" | "">("")
  const [selectedBatch, setSelectedBatch] = useState(0)
  const [batchPickerOpen, setBatchPickerOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [otherReason, setOtherReason] = useState("")
  const [narration, setNarration] = useState("")
  const [formError, setFormError] = useState("")

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [result, setResult] = useState<{ message: string; closedImmediately: boolean } | null>(null)

  const resetForm = () => {
    setPayInterest(true)
    setVoucherType("")
    setSelectedBatch(0)
    setReason("")
    setOtherReason("")
    setNarration("")
    setFormError("")
  }

  const loadAccount = async (accNo: string) => {
    const no = accNo.trim()
    if (!no) return
    setIsLooking(true)
    setLookupError("")
    setAccount(null)
    setPreview(null)
    setTransactions([])
    resetForm()
    try {
      const [detailsRes, previewRes, txnRes] = await Promise.all([
        fetch(`/api/savings/account-details?account_number=${encodeURIComponent(no)}`, { credentials: "include", cache: "no-store" }),
        fetch(`/api/savings/close-account?account_number=${encodeURIComponent(no)}`, { credentials: "include", cache: "no-store" }),
        fetch(`/api/savings/transactions?account=${encodeURIComponent(no)}&limit=10`, { credentials: "include", cache: "no-store" }),
      ])
      const details = await detailsRes.json().catch(() => null)
      const prev = await previewRes.json().catch(() => null)
      const txns = await txnRes.json().catch(() => null)
      if (!detailsRes.ok || !details?.account) {
        setLookupError(details?.error || "Account not found.")
        return
      }
      if (!previewRes.ok) {
        setLookupError(prev?.error || "Failed to load closure details.")
        return
      }
      setAccount(details.account)
      setAccountNumber(details.account.account_number)
      setMembershipNo(String(details.account.membership_no ?? ""))
      setPreview(prev)
      setTransactions(txnRes.ok ? txns?.transactions || [] : [])
    } catch {
      setLookupError("Failed to load the account. Please try again.")
    } finally {
      setIsLooking(false)
    }
  }

  const lookupMember = async () => {
    const no = membershipNo.trim()
    if (!no) return
    if (account && String(account.membership_no) === no) return
    setIsLooking(true)
    setLookupError("")
    setMemberAccounts([])
    setAccount(null)
    setPreview(null)
    setTransactions([])
    try {
      const res = await fetch(`/api/savings/by-member?membership_no=${encodeURIComponent(no)}`, { credentials: "include" })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setLookupError(data.error || "Lookup failed.")
        return
      }
      const accounts: MemberAccount[] = data.accounts || []
      if (accounts.length === 0) setLookupError("No savings accounts found for this membership number.")
      else if (accounts.length === 1) {
        setIsLooking(false)
        await loadAccount(accounts[0].account_number)
      } else setMemberAccounts(accounts)
    } catch {
      setLookupError("Failed to look up the membership number. Please try again.")
    } finally {
      setIsLooking(false)
    }
  }

  const handleReset = () => {
    setMembershipNo("")
    setAccountNumber("")
    setMemberAccounts([])
    setLookupError("")
    setAccount(null)
    setPreview(null)
    setTransactions([])
    resetForm()
  }

  // Derived figures
  const isClosed = account?.account_status?.toUpperCase() === "CLOSED"
  const canClose = !!account && !!preview && preview.blockers.length === 0
  const interestToPay = preview && payInterest ? preview.interest.interest : 0
  const payout = preview ? round2(preview.balance + interestToPay) : 0
  const needsVoucher = payout > 0
  const interestBlocked = interestToPay > 0 && preview !== null && !preview.interestGlConfigured
  const finalReason = reason === "Other" ? otherReason.trim() : reason

  const validate = () => {
    if (!canClose) return "This account cannot be closed right now."
    if (!finalReason) return reason === "Other" ? "Please enter the closure reason." : "Please select a closure reason."
    if (needsVoucher && !voucherType) return "Please select how the payout is made (Cash or Transfer)."
    if (interestBlocked) return "Interest Paid GL is not configured for this scheme. Untick \"Pay accrued interest\" or configure the scheme."
    return ""
  }

  const requestClose = () => {
    const err = validate()
    setFormError(err)
    if (!err) setConfirmOpen(true)
  }

  const submit = async () => {
    if (!account) return
    setIsSubmitting(true)
    setFormError("")
    try {
      const res = await fetch("/api/savings/close-account", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountNumber: account.account_number,
          voucherType: needsVoucher ? voucherType : undefined,
          selectedBatch: voucherType === "TRANSFER" ? selectedBatch : 0,
          payInterest,
          reason: finalReason,
          narration: narration.trim(),
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "Failed to close the account.")
      setConfirmOpen(false)
      setResult({ message: data.message, closedImmediately: !!data.closedImmediately })
      // Refresh: the account now shows the pending closure (or is closed)
      await loadAccount(account.account_number)
    } catch (e: any) {
      setConfirmOpen(false)
      setFormError(e.message || "Failed to close the account.")
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <DashboardWrapper>
      <main className="flex-1 overflow-y-auto bg-background p-6">
        <div className="mb-6 flex items-center gap-4">
          <Button variant="outline" size="icon" onClick={() => router.push("/savings")} className="h-10 w-10 bg-transparent">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">Close Savings Account</h1>
            <p className="text-muted-foreground">Pay out the balance and close an existing savings account</p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {/* Step 1: Account */}
            <Card>
              <CardHeader>
                <StepTitle n={1} title="Account Information" description="Look up by membership number, account number, or search" />
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="ca-membership-no">Membership Number</Label>
                    <LensInput
                      id="ca-membership-no"
                      placeholder="Enter membership number"
                      value={membershipNo}
                      onChange={(e) => { setMembershipNo(e.target.value); setMemberAccounts([]); setLookupError("") }}
                      onBlur={lookupMember}
                      onKeyDown={(e) => e.key === "Enter" && lookupMember()}
                      autoComplete="off"
                      busy={isLooking}
                      onLensClick={() => setSearchFrom("member")}
                      lensLabel="Search savings account by member"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ca-account-no">Account Number</Label>
                    <LensInput
                      id="ca-account-no"
                      placeholder="Enter savings account number"
                      value={accountNumber}
                      onChange={(e) => { setAccountNumber(e.target.value); setLookupError("") }}
                      onBlur={() => { if (accountNumber.trim() && accountNumber.trim() !== account?.account_number) loadAccount(accountNumber) }}
                      onKeyDown={(e) => e.key === "Enter" && loadAccount(accountNumber)}
                      autoComplete="off"
                      busy={isLooking}
                      onLensClick={() => setSearchFrom("account")}
                      lensLabel="Search savings account"
                    />
                  </div>
                </div>

                {isLooking && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" /> Loading account...
                  </p>
                )}
                {lookupError && <p className="text-sm text-red-500">{lookupError}</p>}

                {memberAccounts.length > 1 && (
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">{memberAccounts.length} accounts found — select one to continue</Label>
                    <Select value="" onValueChange={(v) => { setMemberAccounts([]); loadAccount(v) }}>
                      <SelectTrigger><SelectValue placeholder="Choose a savings account..." /></SelectTrigger>
                      <SelectContent>
                        {memberAccounts.map((a) => (
                          <SelectItem key={a.account_number} value={a.account_number}>
                            <span className="font-mono">{a.account_number}</span>
                            <span className="ml-2 text-muted-foreground">— {a.scheme_name}</span>
                            <span className="ml-2">{formatCurrency(a.available_balance)}</span>
                            <span className="ml-2 text-xs text-muted-foreground">({a.account_status})</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {account && (
                  <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border bg-muted/30 p-4 sm:grid-cols-4">
                    <Field label="Account No" value={<span className="font-mono">{account.account_number}</span>} />
                    <Field label="Scheme" value={account.scheme_name} />
                    <Field label="Opened On" value={formatDate(account.opening_date)} />
                    <Field
                      label="Status"
                      value={
                        <Badge variant="outline" className={account.account_status?.toUpperCase() === "ACTIVE" ? "border-teal-300 text-teal-700" : "border-red-300 text-red-700"}>
                          {account.account_status}
                        </Badge>
                      }
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Step 2: Closure */}
            <Card className={!account ? "pointer-events-none opacity-50" : ""}>
              <CardHeader>
                <StepTitle n={2} title="Closure Details" description="Review the payout and record how it is made" />
              </CardHeader>
              <CardContent className="space-y-4">
                {isClosed && (
                  <Notice tone="info" icon={<Lock className="h-4 w-4" />}>
                    This account was closed{account?.account_closed_date ? ` on ${formatDate(account.account_closed_date)}` : ""}.
                  </Notice>
                )}
                {!isClosed && preview && preview.blockers.length > 0 && (
                  <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />}>
                    <p className="font-medium">This account cannot be closed yet:</p>
                    <ul className="mt-1 list-disc pl-5">
                      {preview.blockers.map((b) => <li key={b}>{b}</li>)}
                    </ul>
                  </Notice>
                )}

                {canClose && preview && (
                  <>
                    <InterestCalculation calc={preview.interest} />

                    {preview.interest.interest > 0 && (
                      <div className="flex items-start gap-3 rounded-lg border p-3">
                        <Checkbox id="ca-pay-interest" checked={payInterest} onCheckedChange={(v) => setPayInterest(v === true)} className="mt-0.5" />
                        <div className="space-y-0.5">
                          <Label htmlFor="ca-pay-interest" className="cursor-pointer">
                            Pay interest of {formatCurrency(preview.interest.interest)} with the closure
                          </Label>
                          <p className="text-xs text-muted-foreground">
                            Credited to the account and paid out with the balance. If unticked, no interest is paid.
                          </p>
                          {interestBlocked && (
                            <p className="text-xs text-red-500">Interest Paid GL account is not configured for this scheme.</p>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Closure Reason *</Label>
                        <Select value={reason} onValueChange={(v) => { setReason(v); setFormError("") }}>
                          <SelectTrigger><SelectValue placeholder="Select reason" /></SelectTrigger>
                          <SelectContent>
                            {CLOSURE_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      {reason === "Other" && (
                        <div className="space-y-2">
                          <Label htmlFor="ca-other-reason">Specify Reason *</Label>
                          <Input id="ca-other-reason" placeholder="Enter the reason" value={otherReason} onChange={(e) => setOtherReason(e.target.value)} />
                        </div>
                      )}
                    </div>

                    {needsVoucher ? (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label>Payout Mode *</Label>
                          <Select
                            value={voucherType}
                            onValueChange={(v) => { setVoucherType(v as "CASH" | "TRANSFER"); if (v !== "TRANSFER") setSelectedBatch(0); setFormError("") }}
                          >
                            <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="CASH">Cash</SelectItem>
                              <SelectItem value="TRANSFER">Transfer</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {voucherType === "TRANSFER" && (
                          <div className="space-y-2">
                            <Label>GL Batch ID</Label>
                            <div className="flex gap-2">
                              <Input readOnly value={selectedBatch ? selectedBatch : "New Batch"} />
                              <Button variant="outline" className="bg-transparent" onClick={() => setBatchPickerOpen(true)}>Select</Button>
                            </div>
                            <p className="text-xs text-muted-foreground">Balance the batch with the credit leg before it is verified.</p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <Notice tone="info" icon={<CheckCircle2 className="h-4 w-4" />}>
                        Nothing to pay out. The account will be closed immediately, without a voucher.
                      </Notice>
                    )}

                    <div className="space-y-2">
                      <Label htmlFor="ca-narration">Narration</Label>
                      <Textarea
                        id="ca-narration"
                        rows={2}
                        placeholder={`Savings Account Closure - ${finalReason || "reason"}`}
                        value={narration}
                        onChange={(e) => setNarration(e.target.value)}
                      />
                    </div>
                  </>
                )}

                {formError && <p className="text-sm text-red-500">{formError}</p>}
              </CardContent>
            </Card>

            {/* Step 3: Recent transactions */}
            {account && (
              <Card>
                <CardHeader>
                  <StepTitle n={3} title="Recent Transactions" description="Last 10 transactions on this account" />
                </CardHeader>
                <CardContent>
                  {transactions.length === 0 ? (
                    <div className="flex flex-col items-center py-8 text-center">
                      <History className="h-8 w-8 text-muted-foreground" />
                      <p className="mt-2 text-sm text-muted-foreground">No transactions found.</p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead>Voucher</TableHead>
                            <TableHead>Narration</TableHead>
                            <TableHead className="text-right">Debit</TableHead>
                            <TableHead className="text-right">Credit</TableHead>
                            <TableHead className="text-right">Balance</TableHead>
                            <TableHead>Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {transactions.map((t) => {
                            const status = t.batch_status || t.status || "---"
                            return (
                              <TableRow key={t.id}>
                                <TableCell className="whitespace-nowrap text-sm">{formatDate(t.transaction_date)}</TableCell>
                                <TableCell><Badge variant="outline">{t.transaction_type}</Badge></TableCell>
                                <TableCell className="text-sm">
                                  {t.voucher_type || "---"}
                                  {t.voucher_no ? <span className="ml-1 text-xs text-muted-foreground">#{t.voucher_no}</span> : null}
                                </TableCell>
                                <TableCell className="max-w-[180px] truncate text-sm">{t.narration || "---"}</TableCell>
                                <TableCell className="text-right text-orange-600">{Number(t.debit_amount) > 0 ? formatCurrency(t.debit_amount) : "---"}</TableCell>
                                <TableCell className="text-right text-teal-600">{Number(t.credit_amount) > 0 ? formatCurrency(t.credit_amount) : "---"}</TableCell>
                                <TableCell className="text-right font-mono text-sm">{formatCurrency(t.running_balance)}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={
                                    status === "COMPLETED" ? "border-teal-300 text-teal-700" :
                                    status === "REJECTED" ? "border-red-300 text-red-700" :
                                    "border-amber-300 text-amber-700"
                                  }>{status}</Badge>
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

            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={handleReset} className="bg-transparent">Reset</Button>
              <Button variant="outline" onClick={() => router.push("/savings")} className="bg-transparent">Cancel</Button>
              <Button variant="destructive" onClick={requestClose} disabled={!canClose || isSubmitting}>
                {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <XCircle className="mr-2 h-4 w-4" />}
                Close Account
              </Button>
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            <MemberSummaryCard memberInfo={summaryMember} variant="compact" />
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Banknote className="h-4 w-4 text-muted-foreground" />
                  <CardTitle className="text-sm font-medium">Closure Summary</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <Field label="Account Balance" value={preview ? formatCurrency(preview.balance) : "---"} />
                <Field
                  label="Interest"
                  value={
                    !preview ? "---" :
                    preview.interest.interest <= 0 || payInterest ? formatCurrency(preview.interest.interest) :
                    <span className="text-muted-foreground line-through">{formatCurrency(preview.interest.interest)}</span>
                  }
                />
                <div className="border-t pt-3">
                  <p className="text-xs text-muted-foreground">Payout to Member</p>
                  <p className="text-lg font-bold text-red-600">{preview ? formatCurrency(payout) : "---"}</p>
                </div>
                {preview?.businessDate && <Field label="Closure Date" value={formatDate(preview.businessDate)} />}
              </CardContent>
            </Card>
          </div>
        </div>

        <SavingsAccountLookupDialog
          open={searchFrom !== null}
          onOpenChange={(o) => { if (!o) setSearchFrom(null) }}
          typedMembershipNo={searchFrom === "member" ? membershipNo : undefined}
          typedAccountNo={searchFrom === "account" ? accountNumber : undefined}
          onSelect={(r) => {
            const no = String(r.account_number)
            setMemberAccounts([])
            setAccountNumber(no)
            loadAccount(no)
          }}
        />
        <GlBatchPickerDialog open={batchPickerOpen} onOpenChange={setBatchPickerOpen} onChoose={setSelectedBatch} />

        {/* Confirm */}
        <AlertDialog open={confirmOpen} onOpenChange={(o) => !isSubmitting && setConfirmOpen(o)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2 text-red-600">
                <AlertTriangle className="h-5 w-5" />
                Close account {account?.account_number}?
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-sm">
                  <p>
                    {account?.full_name} · {account?.scheme_name}
                  </p>
                  <p>
                    Payout: <strong>{formatCurrency(payout)}</strong>
                    {interestToPay > 0 && ` (balance ${formatCurrency(preview?.balance ?? 0)} + interest ${formatCurrency(interestToPay)})`}
                    {needsVoucher && ` by ${voucherType === "CASH" ? "Cash" : "Transfer"}`}.
                  </p>
                  <p>Reason: {finalReason}</p>
                  <p className="text-muted-foreground">
                    {needsVoucher
                      ? "A closure voucher will be posted. The account is closed once a different user verifies it; no other transactions can be posted to it meanwhile."
                      : "The account will be closed immediately. This cannot be undone."}
                  </p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isSubmitting}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => { e.preventDefault(); submit() }}
                disabled={isSubmitting}
                className="bg-red-600 text-white hover:bg-red-700"
              >
                {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Processing...</> : "Close Account"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Result */}
        <AlertDialog open={!!result} onOpenChange={(o) => !o && setResult(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2 text-teal-700">
                <CheckCircle2 className="h-6 w-6" />
                {result?.closedImmediately ? "Account Closed" : "Closure Posted"}
              </AlertDialogTitle>
              <AlertDialogDescription>{result?.message}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction onClick={() => { setResult(null); handleReset() }} className="border border-input bg-transparent text-foreground hover:bg-accent">
                Close Another
              </AlertDialogAction>
              <AlertDialogAction onClick={() => router.push("/savings")}>Go to Savings</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </main>
    </DashboardWrapper>
  )
}

function StepTitle({ n, title, description }: { n: number; title: string; description: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-red-100 text-sm font-bold text-red-700">{n}</div>
      <div>
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm font-semibold">{value}</div>
    </div>
  )
}

function Notice({ tone, icon, children }: { tone: "warn" | "info"; icon: ReactNode; children: ReactNode }) {
  const cls = tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-slate-50 text-slate-700"
  return (
    <div className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${cls}`}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div>{children}</div>
    </div>
  )
}

function InterestCalculation({ calc }: { calc: InterestCalc }) {
  const method = METHOD_LABEL[calc.method] ?? METHOD_LABEL.DAILY_BALANCE
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">Interest Calculation</p>
        <p className="text-xs text-muted-foreground">
          {calc.fromDate && calc.toDate ? `${formatDate(calc.fromDate)} to ${formatDate(calc.toDate)} · ${calc.days} day${calc.days === 1 ? "" : "s"}` : "No interest period"}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Field label="Rate" value={`${calc.rate}% p.a.`} />
        <Field label="Method" value={method.name} />
        <Field label="Min. Balance for Interest" value={calc.minBalanceForInterest > 0 ? formatCurrency(calc.minBalanceForInterest) : "---"} />
        <Field label="Rounding" value={calc.rounding === "FLOOR" ? "Down to rupee" : calc.rounding === "CEIL" ? "Up to rupee" : "Nearest rupee"} />
      </div>

      {calc.periods.length > 0 && (
        <div className="max-h-64 overflow-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">Month</TableHead>
                <TableHead className="text-xs">Period</TableHead>
                <TableHead className="text-right text-xs">Days</TableHead>
                <TableHead className="text-right text-xs">{method.basis}</TableHead>
                <TableHead className="text-right text-xs">Interest</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {calc.periods.map((p) => (
                <TableRow key={p.from}>
                  <TableCell className="text-xs font-medium">{p.label}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDate(p.from)} – {formatDate(p.to)}</TableCell>
                  <TableCell className="text-right text-xs">{p.days}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{formatCurrency(p.basis)}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{formatCurrency(p.interest)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
        <span className="text-muted-foreground">
          Calculated {formatCurrency(calc.rawInterest)}
          {calc.minInterestPayable > 0 && ` · Min. payable ${formatCurrency(calc.minInterestPayable)}`}
        </span>
        <span className="font-semibold">Interest payable: {formatCurrency(calc.interest)}</span>
      </div>
      {calc.note && <p className="text-xs text-amber-700">{calc.note}</p>}
    </div>
  )
}
