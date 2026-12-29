"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AlertCircle, ArrowLeft, Calculator, ListOrdered, Loader2, RefreshCw, Search } from "lucide-react"
import { DashboardWrapper } from "../../../_components/dashboard-wrapper"
import { BranchScopeField, useBranchScope } from "../_components/branch-scope"
import { formatCurrency } from "@/lib/number-format"
import { formatDate } from "@/lib/date-format"
import { popup } from "@/lib/popup"
import { RUNNING_BALANCE_MODULES, findRunningBalanceModule } from "@/lib/porting/running-balance"
import type { RunningBalanceJsonRow, RunningBalanceSummary } from "@/lib/porting/running-balance-server"

// Settings → Porting Utilities → Update Running Balance.
// Recalculates running_balance in one module's transaction table for a date range.
// Calculate loads the module's accounts, recalculates and, once confirmed, saves.

const API = "/api/settings/porting-utilities/update-running-balance"
const PAGE_SIZE = 200

type Preview = {
  params: { module: string; branch: string; fromDate: string; toDate: string }
  summary: RunningBalanceSummary
  fingerprint: string
  rows: RunningBalanceJsonRow[]
  /** The new balances have been written */
  saved: boolean
}

const moduleLabelOf = (p: Preview) => findRunningBalanceModule(p.params.module)?.label ?? ""

/** What the user should know before saving */
function notesFor(preview: Preview): string[] {
  const s = preview.summary
  const notes: string[] = []
  if (s.unknownAccount > 0)
    notes.push(`${s.unknownAccount} transaction(s) belong to accounts that are not in this module's account list, so they are not counted or changed.`)
  if (s.accountsWithLater > 0)
    notes.push(
      `${s.accountsWithLater} account(s) have verified transactions after ${formatDate(preview.params.toDate)}. ` +
        "Their later running balances will not change. To correct them too, choose a later To Date."
    )
  if (s.notVerified > 0) notes.push(`${s.notVerified} transaction(s) with a pending or rejected voucher are not counted or changed.`)
  if (s.noVoucher > 0)
    notes.push(`${s.noVoucher} transaction(s) have no matching voucher, so they are not counted or changed. Check these before updating.`)
  if (s.accountsWithDerivedOpening > 0)
    notes.push(
      `${s.accountsWithDerivedOpening} account(s) have no verified transaction before the From Date. Their opening balance is ` +
        "taken from the stored balance of their first transaction in the period."
    )
  return notes
}

function NoteList({ notes }: { notes: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-4 text-left text-sm">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  )
}

class ApiError extends Error {
  constructor(message: string, public code?: string) {
    super(message)
  }
}

async function post(body: object) {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (res.status === 401) {
    window.location.href = "/login"
    throw new ApiError("Your session has ended. Please log in again.")
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.error || "The request failed. Please try again.", data.code)
  return data
}

export default function UpdateRunningBalancePage() {
  const router = useRouter()
  const branchScope = useBranchScope()
  const { branch, label: branchLabel } = branchScope

  const [moduleId, setModuleId] = useState("")
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [calculating, setCalculating] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const busy = calculating || updating

  useEffect(() => {
    if (branchScope.error) setError(branchScope.error)
  }, [branchScope.error])

  // Any change to the inputs makes the preview out of date
  const resetPreview = () => {
    setPreview(null)
    setError(null)
    setSearch("")
    setPage(0)
  }

  const validate = (): string | null => {
    if (!branch) return "Branch is required"
    if (!moduleId) return "Module is required"
    if (!fromDate) return "From Date is required"
    if (!toDate) return "To Date is required"
    if (fromDate > toDate) return "From Date cannot be after To Date" // ISO strings compare as dates
    return null
  }

  // Calculate → confirm → update, in one go. If the user cancels, the preview stays on
  // screen and can still be saved with the Update button.
  const handleCalculate = async () => {
    resetPreview()
    const problem = validate()
    if (problem) {
      setError(problem)
      return
    }
    setCalculating(true)
    const params = { module: moduleId, branch, fromDate, toDate }
    let calculated: Preview
    try {
      const data = await post({ action: "calculate", ...params })
      calculated = { params, summary: data.summary, fingerprint: data.fingerprint, rows: data.rows, saved: false }
      setPreview(calculated)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to calculate running balances")
      return
    } finally {
      setCalculating(false)
    }
    if (calculated.summary.toUpdate > 0) await confirmAndUpdate(calculated)
  }

  const confirmAndUpdate = async (target: Preview) => {
    const { params, summary } = target
    const label = moduleLabelOf(target)
    const warnings = notesFor(target)
    const confirmed = await popup.confirm({
      title: "Update running balances?",
      message:
        `This updates the running balance of ${summary.toUpdate} ${label} transaction(s) in ` +
        `${summary.accountsToUpdate} account(s) for ${branchLabel}, ${formatDate(params.fromDate)} to ${formatDate(params.toDate)}. ` +
        "The old running balances are replaced and cannot be restored from this screen.",
      content: warnings.length > 0 ? <NoteList notes={warnings} /> : undefined,
      size: warnings.length > 0 ? "wide" : "default",
      confirmText: "Update",
      cancelText: "Review first",
    })
    if (!confirmed) return
    setUpdating(true)
    setError(null)
    try {
      const data = await post({ action: "update", ...params, fingerprint: target.fingerprint })
      setPreview({ ...target, saved: true })
      popup.success(`${label}: running balance updated for ${data.updated} transaction(s) in ${data.summary.accountsToUpdate} account(s).`)
    } catch (e) {
      if (e instanceof ApiError && e.code === "STALE_PREVIEW") setPreview(null)
      setError(e instanceof Error ? e.message : "Failed to update running balances")
    } finally {
      setUpdating(false)
    }
  }

  const filtered = useMemo(() => {
    if (!preview) return []
    const q = search.trim().toLowerCase()
    if (!q) return preview.rows
    return preview.rows.filter(
      (r) => r.accountNumber.toLowerCase().includes(q) || r.branchId.includes(q) || formatDate(r.date).includes(q)
    )
  }, [preview, search])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const pageRows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const showBranch = preview?.params.branch === "ALL"
  const s = preview?.summary

  const notes = preview ? notesFor(preview) : []
  const moduleLabel = preview ? moduleLabelOf(preview) : ""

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
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
              <ListOrdered className="h-6 w-6 text-primary" />
            </div>
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-foreground">Update Running Balance</h2>
              <p className="text-muted-foreground">Recalculate the running balance of transactions, one module at a time</p>
            </div>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Selection</CardTitle>
            <CardDescription>
              Calculate works out the running balance of every account in the selected module and, once you confirm, saves
              it. Only verified vouchers are counted. Each account starts from its running balance before the From Date. Only
              the running balance is changed; amounts, vouchers and account balances stay the same.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-6">
            <BranchScopeField scope={branchScope} onChange={resetPreview} disabled={busy} invalid={!branch && !!error} />
            <div className="space-y-2">
              <Label htmlFor="module">
                Module <span className="text-destructive">*</span>
              </Label>
              <Select
                value={moduleId}
                onValueChange={(v) => {
                  resetPreview()
                  setModuleId(v)
                }}
                disabled={busy}
              >
                <SelectTrigger id="module" className="w-56" aria-invalid={!moduleId && !!error}>
                  <SelectValue placeholder="Select module" />
                </SelectTrigger>
                <SelectContent>
                  {RUNNING_BALANCE_MODULES.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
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
            <Button onClick={handleCalculate} disabled={busy}>
              {calculating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Calculator className="mr-2 h-4 w-4" />}
              Calculate
            </Button>
          </CardContent>
        </Card>

        {preview && s && (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
              <div>
                <CardTitle>
                  {preview.saved ? "Updated" : "Preview"} — {moduleLabel}, {branchLabel}
                </CardTitle>
                <CardDescription>
                  {formatDate(preview.params.fromDate)} to {formatDate(preview.params.toDate)}.{" "}
                  {preview.saved ? "The new running balances below have been saved." : "Nothing has been saved yet."}
                </CardDescription>
              </div>
              {!preview.saved && s.toUpdate > 0 && (
                <Button onClick={() => confirmAndUpdate(preview)} disabled={busy}>
                  {updating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  Update Running Balance
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {(
                  [
                    [`${moduleLabel} accounts`, s.moduleAccounts],
                    ["With verified transactions", s.accounts],
                    ["Verified transactions", s.transactions],
                    [preview.saved ? "Updated" : "To update", s.toUpdate],
                    ["Already correct", s.unchanged],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="rounded-md border p-3">
                    <div className="text-xs text-muted-foreground">{label}</div>
                    <div className="text-xl font-semibold tabular-nums">{value}</div>
                  </div>
                ))}
              </div>

              {notes.length > 0 && (
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>
                    <NoteList notes={notes} />
                  </AlertDescription>
                </Alert>
              )}

              {s.toUpdate === 0 ? (
                <p className="py-12 text-center text-muted-foreground">
                  {s.transactions === 0
                    ? "No verified transactions in this date range, so there is nothing to update."
                    : "All running balances in this date range are already correct."}
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="relative w-full sm:w-80">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        placeholder="Search account or date"
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value)
                          setPage(0)
                        }}
                        className="pl-9"
                        aria-label="Search preview"
                      />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {preview.rows.length < s.toUpdate
                        ? `Showing the first ${preview.rows.length} of ${s.toUpdate} changes. The update covers all of them.`
                        : "Only transactions whose balance changes are listed."}
                    </p>
                  </div>

                  <div className="max-h-[60vh] overflow-auto rounded-md border">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 bg-background">
                        <TableRow>
                          {showBranch && <TableHead>Branch</TableHead>}
                          <TableHead>Account No</TableHead>
                          <TableHead>Transaction Date</TableHead>
                          <TableHead className="text-right">Opening for Period</TableHead>
                          <TableHead className="text-right">Debit</TableHead>
                          <TableHead className="text-right">Credit</TableHead>
                          <TableHead className="text-right">Old Running Balance</TableHead>
                          <TableHead className="text-right">New Running Balance</TableHead>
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
                        {pageRows.map((r) => (
                          <TableRow key={r.id}>
                            {showBranch && <TableCell className="tabular-nums">{r.branchId}</TableCell>}
                            <TableCell className="tabular-nums">{r.accountNumber}</TableCell>
                            <TableCell className="tabular-nums">{formatDate(r.date)}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatCurrency(r.opening)}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatCurrency(r.debit)}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatCurrency(r.credit)}</TableCell>
                            <TableCell className="text-right tabular-nums text-muted-foreground">
                              {r.stored === null ? "-" : formatCurrency(r.stored)}
                            </TableCell>
                            <TableCell
                              className={`text-right font-medium tabular-nums ${r.calculated < 0 ? "text-destructive" : ""}`}
                            >
                              {formatCurrency(r.calculated)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {pageCount > 1 && (
                    <div className="flex items-center justify-end gap-2 text-sm">
                      <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                        Previous
                      </Button>
                      <span className="text-muted-foreground">
                        Page {page + 1} of {pageCount} ({filtered.length} rows)
                      </span>
                      <Button variant="outline" size="sm" disabled={page >= pageCount - 1} onClick={() => setPage(page + 1)}>
                        Next
                      </Button>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </DashboardWrapper>
  )
}
