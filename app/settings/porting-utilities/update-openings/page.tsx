"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, PenLine, Save, Search } from "lucide-react"
import { DashboardWrapper } from "../../../_components/dashboard-wrapper"
import { BranchScopeField, useBranchScope } from "../_components/branch-scope"
import { formatMoney, parseAmountInput, sub, sum, ZERO_PAISE, type Paise } from "@/lib/money"
import { formatDate } from "@/lib/date-format"
import {
  financialYearLabel,
  financialYearOf,
  financialYearStartDate,
  openingBalanceDate,
} from "@/lib/financial-year"

// Settings → Porting Utilities → Update Openings.
// Pick a branch (admins: any branch or All Branches; other users: their own branch only)
// and a financial year. Opening balances for every GL account are saved against the
// previous year's closing date (FY start − 1 day, e.g. FY 2024–2025 → 31-03-2024).
// Saving upserts one day_end_balances row per (branch, account) for that date.
// The branch restriction is also enforced by the API.

// Current financial year (from today's local calendar date) plus the 20 before it.
function financialYearOptions(): number[] {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
  const current = financialYearOf(today)
  return Array.from({ length: 21 }, (_, i) => current - i)
}

type Account = {
  branchId: string
  branchName: string
  accountCode: number
  accountName: string
  accountTypeCode: number
  accountTypeLabel: string
  isGroup: boolean
  hasExisting: boolean
  debit: number
  credit: number
}

type Entry = { debit: string; credit: string }

type RowCheck = { debit: Paise; credit: Paise; error: string | null }

type BranchTotal = { branchId: string; branchName: string; debit: Paise; credit: Paise; difference: Paise }

const rowKey = (a: { branchId: string; accountCode: number }) => `${a.branchId}:${a.accountCode}`

const toInput = (n: number) => (n ? String(n) : "")

function checkEntry(entry: Entry | undefined): RowCheck {
  const raw = { debit: entry?.debit.trim() ?? "", credit: entry?.credit.trim() ?? "" }
  const debit = raw.debit === "" ? ZERO_PAISE : parseAmountInput(raw.debit)
  const credit = raw.credit === "" ? ZERO_PAISE : parseAmountInput(raw.credit)
  if (debit === null || credit === null) return { debit: ZERO_PAISE, credit: ZERO_PAISE, error: "Invalid amount" }
  if (debit < 0 || credit < 0) return { debit: ZERO_PAISE, credit: ZERO_PAISE, error: "Negative amounts are not allowed" }
  if (debit > 0 && credit > 0) return { debit, credit, error: "Enter either Debit or Credit, not both" }
  return { debit, credit, error: null }
}

export default function UpdateOpeningsPage() {
  const router = useRouter()
  const branchScope = useBranchScope()
  const { branch, isAll, label: branchLabel } = branchScope

  // ── Financial year ────────────────────────────────────────────────────────
  const [financialYear, setFinancialYear] = useState("") // start year, e.g. "2024"
  const fyOptions = useMemo(financialYearOptions, [])
  const fyStart = financialYear ? financialYearStartDate(Number(financialYear)) : ""
  const openingDate = financialYear ? openingBalanceDate(Number(financialYear)) : ""

  const [accounts, setAccounts] = useState<Account[]>([])
  const [entries, setEntries] = useState<Record<string, Entry>>({})
  const [existingCount, setExistingCount] = useState(0)
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const ready = !!branch && !!financialYear

  useEffect(() => {
    if (branchScope.error) setError(branchScope.error)
  }, [branchScope.error])

  // Load the GL accounts of the selected branch scope, with balances already stored for
  // the opening date prefilled
  const loadAccounts = useCallback(async (b: string, fy: string) => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ branch: b, fy })
      const res = await fetch(`/api/settings/porting-utilities/update-openings?${qs}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to load GL accounts")
      const list: Account[] = data.accounts
      setAccounts(list)
      setExistingCount(data.existingCount || 0)
      setEntries(Object.fromEntries(list.map((a) => [rowKey(a), { debit: toInput(a.debit), credit: toInput(a.credit) }])))
    } catch (e) {
      setAccounts([])
      setEntries({})
      setError(e instanceof Error ? e.message : "Failed to load GL accounts")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!ready) {
      setAccounts([])
      setEntries({})
      setExistingCount(0)
      return
    }
    loadAccounts(branch, financialYear)
  }, [ready, branch, financialYear, loadAccounts])

  const checks = useMemo(() => {
    const map = new Map<string, RowCheck>()
    for (const a of accounts) {
      // Group heads are always saved as 0, so they never count towards the totals
      map.set(rowKey(a), a.isGroup ? { debit: ZERO_PAISE, credit: ZERO_PAISE, error: null } : checkEntry(entries[rowKey(a)]))
    }
    return map
  }, [accounts, entries])

  // Each branch keeps its own books, so Debit must equal Credit per branch
  const branchTotals = useMemo<BranchTotal[]>(() => {
    const by = new Map<string, { branchName: string; debits: Paise[]; credits: Paise[] }>()
    for (const a of accounts) {
      const c = checks.get(rowKey(a))
      if (!c) continue
      const t = by.get(a.branchId) ?? { branchName: a.branchName, debits: [], credits: [] }
      t.debits.push(c.debit)
      t.credits.push(c.credit)
      by.set(a.branchId, t)
    }
    return [...by].map(([branchId, t]) => {
      const debit = sum(t.debits)
      const credit = sum(t.credits)
      return { branchId, branchName: t.branchName, debit, credit, difference: sub(debit, credit) }
    })
  }, [accounts, checks])

  const totals = useMemo(() => {
    const debit = sum(branchTotals.map((t) => t.debit))
    const credit = sum(branchTotals.map((t) => t.credit))
    return { debit, credit, difference: sub(debit, credit) }
  }, [branchTotals])

  const unbalancedBranches = branchTotals.filter((t) => t.difference !== 0)
  const balanced = unbalancedBranches.length === 0
  const rowErrorCount = useMemo(() => [...checks.values()].filter((c) => c.error).length, [checks])
  const branchCount = branchTotals.length
  const entryAccountCount = accounts.filter((a) => !a.isGroup).length

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return accounts
    return accounts.filter(
      (a) =>
        String(a.accountCode).includes(q) ||
        a.accountName.toLowerCase().includes(q) ||
        a.accountTypeLabel.toLowerCase().includes(q) ||
        a.branchName.toLowerCase().includes(q) ||
        a.branchId.includes(q)
    )
  }, [accounts, search])

  const canSave = ready && !loading && !saving && accounts.length > 0 && rowErrorCount === 0 && balanced

  const setSide = (key: string, side: keyof Entry, value: string) => {
    setSuccessMessage(null)
    setEntries((prev) => ({ ...prev, [key]: { ...(prev[key] ?? { debit: "", credit: "" }), [side]: value } }))
  }

  const describeDifference = (t: { branchName: string; difference: Paise }) =>
    `${isAll ? `${t.branchName}: ` : ""}Difference ${formatMoney(t.difference)} (${
      t.difference > 0 ? "Debit exceeds Credit" : "Credit exceeds Debit"
    })`

  const handleSaveClick = () => {
    setSuccessMessage(null)
    if (!branch) {
      setError("Branch is required")
      return
    }
    if (!financialYear) {
      setError("Financial Year is required")
      return
    }
    if (rowErrorCount > 0) {
      setError(`Fix the ${rowErrorCount} highlighted row(s) before saving`)
      return
    }
    if (!balanced) {
      setError(`Total Debit and Total Credit must be equal. ${unbalancedBranches.map(describeDifference).join("; ")}`)
      return
    }
    setError(null)
    setConfirmOpen(true)
  }

  const handleConfirm = async () => {
    setConfirmOpen(false)
    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/settings/porting-utilities/update-openings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branch,
          financialYear: Number(financialYear),
          entries: accounts
            .filter((a) => !a.isGroup)
            .map((a) => ({
              branchId: a.branchId,
              accountCode: a.accountCode,
              debit: entries[rowKey(a)]?.debit.trim() || "0",
              credit: entries[rowKey(a)]?.credit.trim() || "0",
            })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to update opening balances")
      setSuccessMessage(
        `Opening balances for FY ${data.financialYearLabel} saved as on ${formatDate(data.openingBalanceDate)} ` +
          `for ${data.accountsProcessed} GL accounts in ${isAll ? `${data.branchesProcessed} branches` : branchLabel} ` +
          `(${data.updated} updated, ${data.inserted} inserted).`
      )
      await loadAccounts(branch, financialYear)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update opening balances")
    } finally {
      setSaving(false)
    }
  }

  const columnCount = isAll ? 6 : 5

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
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-50">
              <PenLine className="h-6 w-6 text-blue-600" />
            </div>
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-foreground">Update Openings</h2>
              <p className="text-muted-foreground">Enter opening balances carried over from the previous system</p>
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
            <CardTitle>Branch and Financial Year</CardTitle>
            <CardDescription>
              Opening balances are saved against the closing date of the previous financial year (Financial Year Start
              Date − 1 day).
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-6">
            <BranchScopeField
              scope={branchScope}
              onChange={() => {
                setSuccessMessage(null)
                setSearch("")
              }}
              disabled={saving}
              invalid={!branch && !!error}
            />
            <div className="space-y-2">
              <Label htmlFor="financial-year">
                Financial Year <span className="text-destructive">*</span>
              </Label>
              <Select
                value={financialYear}
                onValueChange={(v) => {
                  setSuccessMessage(null)
                  setFinancialYear(v)
                }}
                disabled={saving}
              >
                <SelectTrigger id="financial-year" className="w-56" aria-invalid={!financialYear && !!error}>
                  <SelectValue placeholder="Select financial year" />
                </SelectTrigger>
                <SelectContent>
                  {fyOptions.map((y) => (
                    <SelectItem key={y} value={String(y)}>
                      {financialYearLabel(y)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Financial Year Start Date</Label>
              <div className="flex h-9 w-40 items-center rounded-md border bg-muted px-3 text-sm tabular-nums">
                {fyStart ? formatDate(fyStart) : "—"}
              </div>
            </div>
            <div className="space-y-2">
              <Label>Opening Balance Date</Label>
              <div className="flex h-9 w-40 items-center rounded-md border border-blue-200 bg-blue-50 px-3 text-sm font-semibold tabular-nums text-blue-800">
                {openingDate ? formatDate(openingDate) : "—"}
              </div>
            </div>
            {ready && !loading && accounts.length > 0 && (
              <p className="pb-2 text-sm text-muted-foreground">
                {existingCount > 0
                  ? `${existingCount} account(s) already have balances for this date; they are shown below and will be updated.`
                  : "No balances are stored for this date yet; saving will create them."}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 space-y-0">
            <div>
              <CardTitle>GL Accounts{ready && branchLabel ? ` — ${branchLabel}` : ""}</CardTitle>
              <CardDescription>
                Enter a Debit or a Credit amount for each account. Group accounts take their balance from the accounts
                under them.
              </CardDescription>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder={isAll ? "Search branch, code, name or type" : "Search code, name or type"}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
                aria-label="Search GL accounts"
                disabled={!ready}
              />
            </div>
          </CardHeader>
          <CardContent>
            {!ready ? (
              <p className="py-16 text-center text-muted-foreground">
                {!branch ? "Select a branch" : "Select a financial year"} to load GL accounts.
              </p>
            ) : loading ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading GL accounts…
              </div>
            ) : accounts.length === 0 ? (
              <p className="py-16 text-center text-muted-foreground">
                No GL accounts found in the chart of accounts for {branchLabel}.
              </p>
            ) : (
              <div className="max-h-[60vh] overflow-auto rounded-md border">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-background">
                    <TableRow>
                      {isAll && <TableHead className="w-44">Branch</TableHead>}
                      <TableHead className="w-36">GL Account Code</TableHead>
                      <TableHead>GL Account Name</TableHead>
                      <TableHead className="w-32">Account Type</TableHead>
                      <TableHead className="w-48 text-right">Debit Opening Balance</TableHead>
                      <TableHead className="w-48 text-right">Credit Opening Balance</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={columnCount} className="py-8 text-center text-muted-foreground">
                          No accounts match “{search}”.
                        </TableCell>
                      </TableRow>
                    )}
                    {filtered.map((a) => {
                      const key = rowKey(a)
                      const entry = entries[key] ?? { debit: "", credit: "" }
                      const rowError = checks.get(key)?.error ?? null
                      return (
                        <TableRow key={key} className={a.isGroup ? "bg-muted/40" : undefined}>
                          {isAll && (
                            <TableCell className="text-sm">
                              <div>{a.branchName}</div>
                              <div className="font-mono text-xs text-muted-foreground">{a.branchId}</div>
                            </TableCell>
                          )}
                          <TableCell className="font-mono text-sm">{a.accountCode}</TableCell>
                          <TableCell>
                            <div className={a.isGroup ? "font-semibold" : undefined}>{a.accountName}</div>
                            {a.isGroup && (
                              <Badge variant="outline" className="mt-1 text-xs">
                                Group
                              </Badge>
                            )}
                            {rowError && <p className="mt-1 text-xs text-destructive">{rowError}</p>}
                          </TableCell>
                          <TableCell className="text-sm">{a.accountTypeLabel}</TableCell>
                          {a.isGroup ? (
                            <TableCell colSpan={2} className="text-right text-sm text-muted-foreground">
                              —
                            </TableCell>
                          ) : (
                            <>
                              <TableCell>
                                <Input
                                  type="amount"
                                  className="text-right"
                                  value={entry.debit}
                                  onChange={(e) => setSide(key, "debit", e.target.value)}
                                  placeholder="0.00"
                                  aria-label={`Debit opening balance for ${a.accountName}${isAll ? `, ${a.branchName}` : ""}`}
                                  aria-invalid={!!rowError}
                                  disabled={saving}
                                />
                              </TableCell>
                              <TableCell>
                                <Input
                                  type="amount"
                                  className="text-right"
                                  value={entry.credit}
                                  onChange={(e) => setSide(key, "credit", e.target.value)}
                                  placeholder="0.00"
                                  aria-label={`Credit opening balance for ${a.accountName}${isAll ? `, ${a.branchName}` : ""}`}
                                  aria-invalid={!!rowError}
                                  disabled={saving}
                                />
                              </TableCell>
                            </>
                          )}
                        </TableRow>
                      )
                    })}
                  </TableBody>
                  <TableFooter className="sticky bottom-0 bg-muted">
                    <TableRow>
                      <TableCell colSpan={columnCount - 2} className="font-semibold">
                        Total ({entryAccountCount} accounts{isAll ? `, ${branchCount} branches` : ""})
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatMoney(totals.debit)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatMoney(totals.credit)}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            )}

            {ready && isAll && branchTotals.length > 0 && !loading && (
              <div className="mt-4 rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Branch</TableHead>
                      <TableHead className="text-right">Total Debit</TableHead>
                      <TableHead className="text-right">Total Credit</TableHead>
                      <TableHead className="text-right">Difference</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {branchTotals.map((t) => (
                      <TableRow key={t.branchId}>
                        <TableCell className="text-sm">
                          {t.branchName} <span className="font-mono text-xs text-muted-foreground">({t.branchId})</span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(t.debit)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMoney(t.credit)}</TableCell>
                        <TableCell
                          className={`text-right tabular-nums ${t.difference === 0 ? "text-green-700" : "font-medium text-destructive"}`}
                        >
                          {t.difference === 0 ? "Balanced" : formatMoney(t.difference)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
              <div className="text-sm">
                {!ready || accounts.length === 0 ? null : balanced ? (
                  <span className="inline-flex items-center gap-1 text-green-700">
                    <CheckCircle2 className="h-4 w-4" />
                    {isAll ? "Debit and Credit totals match in every branch" : "Debit and Credit totals match"}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-destructive">
                    <AlertCircle className="h-4 w-4" />
                    {isAll
                      ? `${unbalancedBranches.length} branch(es) not balanced — see the branch totals above`
                      : describeDifference(unbalancedBranches[0])}
                  </span>
                )}
              </div>
              <Button onClick={handleSaveClick} disabled={!canSave}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save / Update Openings
              </Button>
            </div>
          </CardContent>
        </Card>

        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Update opening balances?</AlertDialogTitle>
              <AlertDialogDescription>
                This saves the opening balance of {accounts.length} GL accounts for <strong>{branchLabel}</strong>
                {isAll ? ` (${branchCount} branches)` : ""} as on <strong>{formatDate(openingDate)}</strong>, the closing
                date before FY {financialYear && financialYearLabel(Number(financialYear))}. Balances already stored for
                this date are updated; balances for other dates and other branches are not changed.
                <br />
                <br />
                Total Debit: <strong>{formatMoney(totals.debit)}</strong> · Total Credit:{" "}
                <strong>{formatMoney(totals.credit)}</strong>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleConfirm}>Update Openings</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </DashboardWrapper>
  )
}
