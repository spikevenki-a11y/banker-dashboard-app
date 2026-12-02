"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { SearchableSelect } from "@/components/ui/searchable-select"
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
import { AlertCircle, ArrowLeft, Calculator, CheckCircle2, Loader2, RefreshCw, Search } from "lucide-react"
import { DashboardWrapper } from "../../../_components/dashboard-wrapper"
import { BranchScopeField, useBranchScope } from "../_components/branch-scope"
import { formatMoney, toPaise } from "@/lib/money"
import { formatDate } from "@/lib/date-format"

// Settings → Porting Utilities → Update Ledger Balances.
// Recalculates day_end_balances closing balances from passed GL transactions for a
// branch scope and date range: one record per account per date on which it has
// transactions. Calculate → review the preview → confirm → Update.

const ALL_ACCOUNTS = "__all__"
const PAGE_SIZE = 200

type PreviewRow = {
  branchId: string
  branchName: string
  accountCode: string
  accountName: string
  inChartOfAccounts: boolean
  txnDate: string
  debit: number
  credit: number
  openingBalance: number
  openingFrom: string | null
  closingBalance: number
  existingBalance: number | null
  action: "INSERT" | "UPDATE"
}

type Summary = {
  records: number
  accounts: number
  transactionDates: number
  branches: number
  toInsert: number
  toUpdate: number
  unchanged: number
  totalDebit: number
  totalCredit: number
}

type Preview = {
  params: { branch: string; fromDate: string; toDate: string; accountCode: string | null }
  summary: Summary
  fingerprint: string
  rows: PreviewRow[]
}

// Balance shown the accounting way: amount with Dr / Cr (positive = debit balance)
function drCr(n: number) {
  const p = toPaise(n)
  if (p === 0) return formatMoney(p)
  return `${formatMoney(Math.abs(p) as typeof p)} ${p > 0 ? "Dr" : "Cr"}`
}

export default function UpdateLedgerBalancesPage() {
  const router = useRouter()
  const branchScope = useBranchScope()
  const { branch, isAll, label: branchLabel } = branchScope

  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [accountCode, setAccountCode] = useState(ALL_ACCOUNTS)
  const [accountOptions, setAccountOptions] = useState<{ value: string; label: string }[]>([])

  const [preview, setPreview] = useState<Preview | null>(null)
  const [calculating, setCalculating] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const busy = calculating || updating

  useEffect(() => {
    if (branchScope.error) setError(branchScope.error)
  }, [branchScope.error])

  // GL accounts for the optional account filter, scoped to the selected branch
  useEffect(() => {
    setAccountOptions([])
    setAccountCode(ALL_ACCOUNTS)
    if (!branch) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/settings/porting-utilities/update-ledger-balances?branch=${encodeURIComponent(branch)}`)
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "Failed to load GL accounts")
        if (!cancelled) {
          setAccountOptions(
            (data.accounts as { accountCode: string; accountName: string }[]).map((a) => ({
              value: a.accountCode,
              label: `${a.accountCode} — ${a.accountName}`,
            }))
          )
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load GL accounts")
      }
    })()
    return () => {
      cancelled = true
    }
  }, [branch])

  // Any change to the inputs makes the preview out of date
  const resetPreview = () => {
    setPreview(null)
    setSuccessMessage(null)
    setSearch("")
    setPage(0)
  }

  const validate = (): string | null => {
    if (!branch) return "Branch is required"
    if (!fromDate) return "From Date is required"
    if (!toDate) return "To Date is required"
    if (fromDate > toDate) return "From Date cannot be after To Date" // ISO strings compare as dates
    return null
  }

  const handleCalculate = async () => {
    const problem = validate()
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    setSuccessMessage(null)
    setCalculating(true)
    const params = {
      branch,
      fromDate,
      toDate,
      accountCode: accountCode === ALL_ACCOUNTS ? null : accountCode,
    }
    try {
      const res = await fetch("/api/settings/porting-utilities/update-ledger-balances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "calculate", ...params }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to calculate balances")
      setPreview({ params, summary: data.summary, fingerprint: data.fingerprint, rows: data.rows })
      setSearch("")
      setPage(0)
    } catch (e) {
      setPreview(null)
      setError(e instanceof Error ? e.message : "Failed to calculate balances")
    } finally {
      setCalculating(false)
    }
  }

  const handleUpdate = async () => {
    if (!preview) return
    setConfirmOpen(false)
    setUpdating(true)
    setError(null)
    try {
      const res = await fetch("/api/settings/porting-utilities/update-ledger-balances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", ...preview.params, fingerprint: preview.fingerprint }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.stale) setPreview(null)
        throw new Error(data.error || "Failed to update balances")
      }
      setSuccessMessage(
        `Day-end balances updated for ${data.summary.accounts} account(s) across ${data.summary.transactionDates} ` +
          `transaction date(s): ${data.inserted} inserted, ${data.updated} updated.`
      )
      setPreview(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update balances")
    } finally {
      setUpdating(false)
    }
  }

  const filtered = useMemo(() => {
    if (!preview) return []
    const q = search.trim().toLowerCase()
    if (!q) return preview.rows
    return preview.rows.filter(
      (r) =>
        r.accountCode.includes(q) ||
        r.accountName.toLowerCase().includes(q) ||
        r.branchName.toLowerCase().includes(q) ||
        r.branchId.includes(q) ||
        formatDate(r.txnDate).includes(q)
    )
  }, [preview, search])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const pageRows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const showBranch = preview?.params.branch === "ALL"
  const notInCoa = preview ? new Set(preview.rows.filter((r) => !r.inChartOfAccounts).map((r) => `${r.branchId}:${r.accountCode}`)).size : 0

  return (
    <DashboardWrapper>
      <div className="flex-1 space-y-6 p-8">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push("/settings/porting-utilities")}
            className="h-10 w-10 bg-transparent"
            aria-label="Back to Porting Utilities"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-emerald-50">
              <RefreshCw className="h-6 w-6 text-emerald-600" />
            </div>
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-foreground">Update Ledger Balances</h2>
              <p className="text-muted-foreground">Rebuild day-end balances from posted transactions</p>
            </div>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {successMessage && (
          <Alert className="border-green-200 bg-green-50 text-green-800">
            <CheckCircle2 className="h-4 w-4" />
            <AlertDescription>{successMessage}</AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Selection</CardTitle>
            <CardDescription>
              Balances are calculated from passed vouchers only, one record per account for each date on which it has
              transactions. Each account starts from its latest stored day-end balance before the From Date (such as
              the opening balance from Update Openings) plus the vouchers after it.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-6">
            <BranchScopeField
              scope={branchScope}
              onChange={resetPreview}
              disabled={busy}
              invalid={!branch && !!error}
            />
            <div className="space-y-2">
              <Label htmlFor="from-date">
                From Date <span className="text-destructive">*</span>
              </Label>
              <Input
                id="from-date"
                type="date"
                className="w-44"
                value={fromDate}
                max={toDate || undefined}
                onChange={(e) => {
                  resetPreview()
                  setFromDate(e.target.value)
                }}
                disabled={busy}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="to-date">
                To Date <span className="text-destructive">*</span>
              </Label>
              <Input
                id="to-date"
                type="date"
                className="w-44"
                value={toDate}
                min={fromDate || undefined}
                onChange={(e) => {
                  resetPreview()
                  setToDate(e.target.value)
                }}
                disabled={busy}
              />
            </div>
            <div className="space-y-2">
              <Label>Account (optional)</Label>
              <SearchableSelect
                className="w-80"
                options={[{ value: ALL_ACCOUNTS, label: "All GL accounts" }, ...accountOptions]}
                value={accountCode}
                onValueChange={(v) => {
                  resetPreview()
                  setAccountCode(v || ALL_ACCOUNTS)
                }}
                placeholder="All GL accounts"
                searchPlaceholder="Search code or name"
                disabled={busy || !branch}
              />
            </div>
            <Button onClick={handleCalculate} disabled={busy}>
              {calculating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Calculator className="mr-2 h-4 w-4" />}
              Calculate Balances
            </Button>
          </CardContent>
        </Card>

        {preview && (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
              <div>
                <CardTitle>Preview — {branchLabel}</CardTitle>
                <CardDescription>
                  {formatDate(preview.params.fromDate)} to {formatDate(preview.params.toDate)}
                  {preview.params.accountCode ? ` · Account ${preview.params.accountCode}` : " · All GL accounts"}. Nothing
                  is saved until you click Update Balances.
                </CardDescription>
              </div>
              <Button
                onClick={() => setConfirmOpen(true)}
                disabled={busy || preview.rows.length === 0}
                className="bg-emerald-600 hover:bg-emerald-700"
              >
                {updating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                Update Balances
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ["Accounts", preview.summary.accounts],
                  ["Transaction dates", preview.summary.transactionDates],
                  ["Records", preview.summary.records],
                  ["New records", preview.summary.toInsert],
                  ["Records to update", preview.summary.toUpdate],
                  ["Already correct", preview.summary.unchanged],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md border p-3">
                    <div className="text-xs text-muted-foreground">{label}</div>
                    <div className="text-xl font-semibold tabular-nums">{value}</div>
                  </div>
                ))}
              </div>

              {notInCoa > 0 && (
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>
                    {notInCoa} account(s) have transactions but are not in the branch&apos;s chart of accounts. Their
                    balances are still calculated and saved.
                  </AlertDescription>
                </Alert>
              )}

              {preview.rows.length === 0 ? (
                <p className="py-12 text-center text-muted-foreground">
                  No passed transactions in this date range, so there is nothing to update.
                </p>
              ) : (
                <>
                  <div className="relative w-full sm:w-80">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder="Search account, branch or date"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value)
                        setPage(0)
                      }}
                      className="pl-9"
                      aria-label="Search preview"
                    />
                  </div>

                  <div className="max-h-[60vh] overflow-auto rounded-md border">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 bg-background">
                        <TableRow>
                          {showBranch && <TableHead>Branch</TableHead>}
                          <TableHead>Transaction Date</TableHead>
                          <TableHead>GL Account</TableHead>
                          <TableHead>Account Name</TableHead>
                          <TableHead className="text-right">Debit</TableHead>
                          <TableHead className="text-right">Credit</TableHead>
                          <TableHead className="text-right">Closing Balance</TableHead>
                          <TableHead>Record</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pageRows.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={showBranch ? 8 : 7} className="py-8 text-center text-muted-foreground">
                              No rows match “{search}”.
                            </TableCell>
                          </TableRow>
                        )}
                        {pageRows.map((r) => {
                          const unchanged = r.existingBalance !== null && r.existingBalance === r.closingBalance
                          return (
                            <TableRow key={`${r.branchId}:${r.accountCode}:${r.txnDate}`}>
                              {showBranch && (
                                <TableCell className="text-sm">
                                  <div>{r.branchName}</div>
                                  <div className="font-mono text-xs text-muted-foreground">{r.branchId}</div>
                                </TableCell>
                              )}
                              <TableCell className="tabular-nums">{formatDate(r.txnDate)}</TableCell>
                              <TableCell className="font-mono text-sm">{r.accountCode}</TableCell>
                              <TableCell className={r.inChartOfAccounts ? undefined : "italic text-muted-foreground"}>
                                {r.accountName}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{formatMoney(toPaise(r.debit))}</TableCell>
                              <TableCell className="text-right tabular-nums">{formatMoney(toPaise(r.credit))}</TableCell>
                              <TableCell className="text-right font-medium tabular-nums">{drCr(r.closingBalance)}</TableCell>
                              <TableCell>
                                {r.action === "INSERT" ? (
                                  <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100">New</Badge>
                                ) : unchanged ? (
                                  <Badge variant="outline">No change</Badge>
                                ) : (
                                  <div>
                                    <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Update</Badge>
                                    <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                                      was {drCr(r.existingBalance ?? 0)}
                                    </div>
                                  </div>
                                )}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
                    <div className="font-medium">
                      Total Debit: <span className="tabular-nums">{formatMoney(toPaise(preview.summary.totalDebit))}</span>
                      {" · "}
                      Total Credit: <span className="tabular-nums">{formatMoney(toPaise(preview.summary.totalCredit))}</span>
                    </div>
                    {pageCount > 1 && (
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                          Previous
                        </Button>
                        <span className="text-muted-foreground">
                          Page {page + 1} of {pageCount} ({filtered.length} rows)
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page >= pageCount - 1}
                          onClick={() => setPage(page + 1)}
                        >
                          Next
                        </Button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}

        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Update day-end balances?</AlertDialogTitle>
              <AlertDialogDescription>
                {preview && (
                  <>
                    This writes {preview.summary.records} closing balance record(s) for{" "}
                    <strong>{branchLabel}</strong>
                    {isAll ? ` (${preview.summary.branches} branches)` : ""}, {formatDate(preview.params.fromDate)} to{" "}
                    {formatDate(preview.params.toDate)}: {preview.summary.toInsert} new and {preview.summary.toUpdate}{" "}
                    updated. Dates without transactions, other branches and other dates are not changed.
                    <br />
                    <br />
                    If any voucher or stored balance changed since you calculated, the update is refused and you will be
                    asked to calculate again.
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleUpdate}>Update Balances</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </DashboardWrapper>
  )
}
