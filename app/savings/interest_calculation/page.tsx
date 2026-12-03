"use client"

// Savings Management › Interest Calculation
// Pick the interest frequency (from the schemes' configuration) and a period, Calculate
// to see interest worked out account by account, review it and the posting preview,
// then Save & Post. Calculating never writes. Posting creates one PENDING voucher
// (Dr Interest Paid GL, Cr each savings account) and an interest transaction per
// account; balances are credited when the voucher is verified. A run whose voucher was
// rejected can be cancelled (with a reason) so the period can be posted again.
// See /api/savings/interest-calculation.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { formatDate, formatDateTime } from "@/lib/date-format"
import { formatAmount, formatCount, formatCurrency } from "@/lib/number-format"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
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
import {
  AlertCircle,
  ArrowLeft,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  Loader2,
  RefreshCw,
  Save,
  Search,
  XCircle,
} from "lucide-react"

// ── Types ──────────────────────────────────────────────────────────────────

type Period = { from: string; to: string; label: string }
type FrequencyOption = { frequency: string; label: string; periods: Period[] }
type SchemeOption = {
  schemeId: number
  schemeName: string
  frequency: string | null
  configuredFrequency: string
  rate: number
  method: string
  activeAccounts: number
}
type SavedRun = {
  runId: number
  frequency: string
  schemeId: number | null
  schemeName: string | null
  periodFrom: string
  periodTo: string
  businessDate: string
  status: "CALCULATED" | "POSTED" | "CANCELLED"
  processed: number
  calculated: number
  excluded: number
  totalInterest: number
  createdByName: string | null
  createdAt: string
  cancelledByName: string | null
  cancelledAt: string | null
  cancelReason: string | null
  batchId: number | null
  voucherNo: number | null
  postedAt: string | null
  voucherStatus: "PENDING" | "COMPLETED" | "REJECTED" | string | null
}
type Options = {
  branchId: string
  branchName: string
  businessDate: string
  schemes: SchemeOption[]
  frequencies: FrequencyOption[]
  runs: SavedRun[]
  setupError: string | null
}
type MonthRow = { label: string; from: string; to: string; days: number; basis: number; interest: number }
type CalcRow = {
  accountNumber: string
  membershipNo: string | null
  memberName: string
  schemeId: number
  schemeName: string
  method: string
  rate: number
  rounding: string
  fromDate: string | null
  toDate: string | null
  days: number
  eligibleBalance: number
  rawInterest: number
  interest: number
  status: "CALCULATED" | "EXCLUDED" | "POSTED" | "CANCELLED"
  reason: string | null
  months: MonthRow[]
}
type Summary = { processed: number; calculated: number; excluded: number; totalInterest: number }
type GlLine = { glCode: string; glName: string; schemes: string[]; accounts: number; amount: number }
type PostingPreview = {
  accounts: number
  debitLines: GlLine[]
  creditLines: GlLine[]
  totalDebit: number
  totalCredit: number
  balanced: boolean
  configErrors: string[]
}
type CalcResult = {
  params: { frequency: string; periodFrom: string; periodTo: string; schemeId: number | null }
  schemesIncluded: { schemeId: number; schemeName: string; frequency: string }[]
  schemesOtherFrequency: { schemeId: number; schemeName: string; frequency: string }[]
  rows: CalcRow[]
  summary: Summary
  posting: PostingPreview
  fingerprint: string
}
// What the review table is showing: a fresh calculation, or a saved run (read-only)
type View = { kind: "calculation"; result: CalcResult } | { kind: "saved"; run: SavedRun; rows: CalcRow[] }

const ALL = "ALL"
const PAGE_SIZES = [25, 50, 100] as const
const METHOD_LABELS: Record<string, string> = {
  DAILY_BALANCE: "Daily balance",
  MINIMUM_BALANCE: "Minimum balance",
  MONTHLY_BALANCE: "Monthly average balance",
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    CALCULATED: "border-green-300 bg-green-50 text-green-700",
    EXCLUDED: "border-amber-300 bg-amber-50 text-amber-700",
    POSTED: "border-blue-300 bg-blue-50 text-blue-700",
    CANCELLED: "border-gray-300 bg-gray-50 text-gray-600",
  }
  return (
    <Badge variant="outline" className={`text-[10px] ${map[status] || ""}`}>
      {status}
    </Badge>
  )
}

const VOUCHER_STATUS: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Awaiting verification", cls: "border-yellow-300 bg-yellow-50 text-yellow-700" },
  COMPLETED: { label: "Credited", cls: "border-green-300 bg-green-50 text-green-700" },
  REJECTED: { label: "Voucher rejected", cls: "border-red-300 bg-red-50 text-red-700" },
}

function VoucherBadge({ status }: { status: string | null }) {
  if (!status) return null
  const v = VOUCHER_STATUS[status] ?? { label: status, cls: "" }
  return (
    <Badge variant="outline" className={`text-[10px] ${v.cls}`}>
      {v.label}
    </Badge>
  )
}

/** A run can be cancelled only while nothing was credited: never posted, or its voucher was rejected */
const canCancelRun = (run: SavedRun) =>
  run.status === "CALCULATED" || (run.status === "POSTED" && run.voucherStatus === "REJECTED")

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-lg font-bold ${tone || "text-foreground"}`}>{value}</p>
    </div>
  )
}

/** Dr Interest Paid GL vs Cr savings, with totals and the balance check */
function PostingPreviewPanel({ posting, compact = false }: { posting: PostingPreview; compact?: boolean }) {
  return (
    <div className="space-y-2 rounded-lg border p-3">
      {!compact && <p className="text-sm font-medium text-foreground">Posting preview</p>}
      {posting.configErrors.length > 0 && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            <p className="font-medium">Interest cannot be posted until the configuration is fixed:</p>
            <ul className="mt-1 list-disc pl-4">
              {posting.configErrors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground">
            <th className="py-1 text-left font-medium">Account</th>
            <th className="py-1 text-right font-medium">Debit</th>
            <th className="py-1 text-right font-medium">Credit</th>
          </tr>
        </thead>
        <tbody>
          {posting.debitLines.map((d) => (
            <tr key={`dr-${d.glCode}`} className="border-t">
              <td className="py-1">
                <span className="font-medium text-foreground">Interest Paid: {d.glName || "—"}</span>
                <span className="text-muted-foreground"> ({d.glCode})</span>
              </td>
              <td className="py-1 text-right font-mono">{formatAmount(d.amount)}</td>
              <td className="py-1 text-right font-mono">{formatAmount(0)}</td>
            </tr>
          ))}
          {posting.creditLines.map((c) => (
            <tr key={`cr-${c.glCode}`} className="border-t">
              <td className="py-1">
                {c.glName || "—"} <span className="text-muted-foreground">({c.glCode})</span>
                <span className="text-muted-foreground"> · {formatCount(c.accounts)} savings account(s)</span>
              </td>
              <td className="py-1 text-right font-mono">{formatAmount(0)}</td>
              <td className="py-1 text-right font-mono">{formatAmount(c.amount)}</td>
            </tr>
          ))}
          <tr className="border-t-2 font-semibold">
            <td className="py-1">Total</td>
            <td className="py-1 text-right font-mono">{formatAmount(posting.totalDebit)}</td>
            <td className="py-1 text-right font-mono">{formatAmount(posting.totalCredit)}</td>
          </tr>
        </tbody>
      </table>
      {posting.configErrors.length === 0 &&
        (posting.totalDebit === posting.totalCredit ? (
          <p className="flex items-center gap-1 text-xs text-green-700">
            <CheckCircle2 className="h-3 w-3" /> Debit and credit totals match ({formatCurrency(posting.totalDebit)}).
          </p>
        ) : (
          <p className="flex items-center gap-1 text-xs text-red-700">
            <XCircle className="h-3 w-3" /> Debit and credit totals do not match. Posting is blocked.
          </p>
        ))}
    </div>
  )
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function SavingsInterestCalculationPage() {
  const router = useRouter()

  const [options, setOptions] = useState<Options | null>(null)
  const [loadingOptions, setLoadingOptions] = useState(true)

  const [frequency, setFrequency] = useState("")
  const [periodKey, setPeriodKey] = useState("")
  const [schemeId, setSchemeId] = useState<string>(ALL)

  const [view, setView] = useState<View | null>(null)
  const [calculating, setCalculating] = useState(false)
  const [loadingRunId, setLoadingRunId] = useState<number | null>(null)

  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

  const [confirmSave, setConfirmSave] = useState(false)
  const [saving, setSaving] = useState(false)

  const [cancelRun, setCancelRun] = useState<SavedRun | null>(null)
  const [cancelReason, setCancelReason] = useState("")
  const [cancelling, setCancelling] = useState(false)

  // Review table state
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>(ALL)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<(typeof PAGE_SIZES)[number]>(25)
  const [expanded, setExpanded] = useState<string | null>(null)

  const loadOptions = useCallback(async () => {
    setLoadingOptions(true)
    try {
      const res = await fetch("/api/savings/interest-calculation", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Failed to load interest calculation options")
        return
      }
      setOptions(data)
      setFrequency((cur) => cur || data.frequencies[0]?.frequency || "")
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setLoadingOptions(false)
    }
  }, [])

  useEffect(() => {
    loadOptions()
  }, [loadOptions])

  const frequencyOption = options?.frequencies.find((f) => f.frequency === frequency) ?? null
  const periods = frequencyOption?.periods ?? []
  const period = periods.find((p) => `${p.from}_${p.to}` === periodKey) ?? null
  const schemesForFrequency = (options?.schemes ?? []).filter((s) => s.frequency === frequency)

  // Default to the most recent period whenever the frequency changes
  useEffect(() => {
    setPeriodKey(periods[0] ? `${periods[0].from}_${periods[0].to}` : "")
    setSchemeId(ALL)
  }, [frequency]) // eslint-disable-line react-hooks/exhaustive-deps

  // Changing the parameters invalidates an unsaved calculation
  const clearCalculation = () => {
    if (view?.kind === "calculation") setView(null)
    setSuccess("")
  }

  const resetTable = () => {
    setSearch("")
    setStatusFilter(ALL)
    setPage(1)
    setExpanded(null)
  }

  const handleCalculate = async () => {
    if (!period) return
    setCalculating(true)
    setError("")
    setSuccess("")
    try {
      const qs = new URLSearchParams({
        frequency,
        periodFrom: period.from,
        periodTo: period.to,
        schemeId,
      })
      const res = await fetch(`/api/savings/interest-calculation/calculate?${qs}`, { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Failed to calculate interest")
        setView(null)
        return
      }
      resetTable()
      setView({ kind: "calculation", result: data })
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setCalculating(false)
    }
  }

  const handleSave = async () => {
    if (view?.kind !== "calculation") return
    setSaving(true)
    setError("")
    try {
      const { params, fingerprint } = view.result
      const res = await fetch("/api/savings/interest-calculation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...params, schemeId: params.schemeId ?? ALL, fingerprint }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Failed to save interest calculation")
        return
      }
      setSuccess(data.message)
      setView(null)
      await loadOptions()
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setSaving(false)
      setConfirmSave(false)
    }
  }

  const handleViewRun = async (run: SavedRun) => {
    setLoadingRunId(run.runId)
    setError("")
    setSuccess("")
    try {
      const res = await fetch(`/api/savings/interest-calculation/runs/${run.runId}`, { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Failed to load saved calculation")
        return
      }
      resetTable()
      setView({ kind: "saved", run: data.run ?? run, rows: data.rows })
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setLoadingRunId(null)
    }
  }

  const handleCancelRun = async () => {
    if (!cancelRun) return
    setCancelling(true)
    setError("")
    try {
      const res = await fetch(`/api/savings/interest-calculation/runs/${cancelRun.runId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", reason: cancelReason }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Failed to cancel saved calculation")
        return
      }
      setSuccess(data.message)
      if (view?.kind === "saved" && view.run.runId === cancelRun.runId) setView(null)
      setCancelRun(null)
      setCancelReason("")
      await loadOptions()
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setCancelling(false)
    }
  }

  // ── Review table data ────────────────────────────────────────────────────
  const rows: CalcRow[] = view ? (view.kind === "calculation" ? view.result.rows : view.rows) : []
  const summary: Summary | null = useMemo(() => {
    if (!view) return null
    if (view.kind === "calculation") return view.result.summary
    const live = view.rows.filter((r) => r.status === "CALCULATED" || r.status === "POSTED")
    return {
      processed: view.run.processed,
      calculated: view.run.calculated,
      excluded: view.run.excluded,
      totalInterest: view.run.status === "CANCELLED" ? view.run.totalInterest : live.reduce((s, r) => s + r.interest, 0),
    }
  }, [view])

  const statuses = useMemo(() => Array.from(new Set(rows.map((r) => r.status))), [rows])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (statusFilter !== ALL && r.status !== statusFilter) return false
      if (!q) return true
      return (
        (r.membershipNo ?? "").toLowerCase().includes(q) ||
        r.memberName.toLowerCase().includes(q) ||
        r.accountNumber.toLowerCase().includes(q)
      )
    })
  }, [rows, search, statusFilter])

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const canSave =
    view?.kind === "calculation" &&
    view.result.summary.calculated > 0 &&
    view.result.posting.configErrors.length === 0 &&
    view.result.posting.balanced &&
    !options?.setupError

  const viewTitle =
    view?.kind === "saved"
      ? `Interest run #${view.run.runId}`
      : view?.kind === "calculation"
        ? "Calculated interest (not posted)"
        : ""
  const viewPeriod =
    view?.kind === "saved"
      ? `${formatDate(view.run.periodFrom)} to ${formatDate(view.run.periodTo)}`
      : view?.kind === "calculation"
        ? `${formatDate(view.result.params.periodFrom)} to ${formatDate(view.result.params.periodTo)}`
        : ""

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <DashboardWrapper>
      <main className="flex-1 overflow-y-auto bg-background p-6">
        <div className="mb-6 flex items-center gap-4">
          <Button variant="outline" size="icon" onClick={() => router.push("/savings")} className="h-10 w-10 bg-transparent">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">Savings Interest Calculation</h1>
            <p className="text-muted-foreground">
              Calculate interest account by account, review it, then save and post it to the savings accounts.
            </p>
          </div>
        </div>

        {error && (
          <Alert variant="destructive" className="mb-4">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {success && (
          <Alert className="mb-4 border-green-300 bg-green-50 text-green-800">
            <CheckCircle2 className="h-4 w-4" />
            <AlertDescription>{success}</AlertDescription>
          </Alert>
        )}
        {options?.setupError && (
          <Alert variant="destructive" className="mb-4">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{options.setupError}</AlertDescription>
          </Alert>
        )}

        {/* Parameters */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-lg">Calculation Period</CardTitle>
            <CardDescription>
              Periods follow each scheme&apos;s configured interest frequency (financial year April–March).
              {options && <> Business date: <strong>{formatDate(options.businessDate)}</strong>.</>}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loadingOptions && !options ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading…
              </div>
            ) : options && options.frequencies.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No savings scheme in this branch has a supported interest frequency (Monthly, Quarterly, Half-yearly or
                Yearly). Set it in Scheme Maintenance.
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-4">
                <div className="space-y-2">
                  <Label>Branch</Label>
                  <Input value={options ? `${options.branchName || ""} (${options.branchId})` : ""} disabled />
                </div>
                <div className="space-y-2">
                  <Label>Interest Frequency</Label>
                  <Select
                    value={frequency}
                    onValueChange={(v) => {
                      setFrequency(v)
                      clearCalculation()
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select frequency" />
                    </SelectTrigger>
                    <SelectContent>
                      {options?.frequencies.map((f) => (
                        <SelectItem key={f.frequency} value={f.frequency}>
                          {f.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Interest Period</Label>
                  <Select
                    value={periodKey}
                    onValueChange={(v) => {
                      setPeriodKey(v)
                      clearCalculation()
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select period" />
                    </SelectTrigger>
                    <SelectContent>
                      {periods.map((p) => (
                        <SelectItem key={`${p.from}_${p.to}`} value={`${p.from}_${p.to}`}>
                          {p.label} ({formatDate(p.from)} – {formatDate(p.to)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Scheme</Label>
                  <Select
                    value={schemeId}
                    onValueChange={(v) => {
                      setSchemeId(v)
                      clearCalculation()
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All {frequencyOption?.label.toLowerCase()} schemes</SelectItem>
                      {schemesForFrequency.map((s) => (
                        <SelectItem key={s.schemeId} value={String(s.schemeId)}>
                          {s.schemeName} ({s.schemeId})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {schemesForFrequency.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {(schemeId === ALL ? schemesForFrequency : schemesForFrequency.filter((s) => String(s.schemeId) === schemeId)).map(
                  (s) => (
                    <Badge key={s.schemeId} variant="outline" className="font-normal">
                      {s.schemeName}: {formatAmount(s.rate)}% · {METHOD_LABELS[String(s.method).toUpperCase()] || s.method} ·{" "}
                      {formatCount(s.activeAccounts)} active
                    </Badge>
                  )
                )}
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <Button onClick={handleCalculate} disabled={!period || calculating || loadingOptions}>
                {calculating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Calculator className="mr-2 h-4 w-4" />}
                Calculate Interest
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Review */}
        {view && summary && (
          <Card className="mb-6">
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  {viewTitle}
                  {view.kind === "saved" && <StatusBadge status={view.run.status} />}
                  {view.kind === "saved" && view.run.status !== "CANCELLED" && <VoucherBadge status={view.run.voucherStatus} />}
                </CardTitle>
                <CardDescription>
                  Interest period {viewPeriod}.{" "}
                  {view.kind === "calculation"
                    ? "Review the account-wise amounts and the posting below, then Save & Post. Nothing has been saved or posted yet."
                    : `Posted by ${view.run.createdByName || "—"} on ${formatDateTime(view.run.createdAt)}${
                        view.run.voucherNo ? ` in voucher ${view.run.voucherNo} (batch ${view.run.batchId})` : ""
                      }.`}
                  {view.kind === "saved" && view.run.status === "CANCELLED" && (
                    <> Cancelled by {view.run.cancelledByName || "—"}: {view.run.cancelReason}</>
                  )}
                </CardDescription>
              </div>
              {view.kind === "calculation" ? (
                <Button onClick={() => setConfirmSave(true)} disabled={!canSave || saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Save &amp; Post
                </Button>
              ) : (
                <Button variant="outline" className="bg-transparent" onClick={() => setView(null)}>
                  Close
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 md:grid-cols-4">
                <Stat label="Accounts processed" value={formatCount(summary.processed)} />
                <Stat label="Interest calculated" value={formatCount(summary.calculated)} tone="text-green-700" />
                <Stat label="Excluded" value={formatCount(summary.excluded)} tone="text-amber-700" />
                <Stat label="Total calculated interest" value={formatCurrency(summary.totalInterest)} tone="text-indigo-700" />
              </div>

              {view.kind === "calculation" && view.result.schemesOtherFrequency.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Not included (different interest frequency):{" "}
                  {view.result.schemesOtherFrequency.map((s) => `${s.schemeName} (${s.frequency || "not set"})`).join(", ")}.
                </p>
              )}
              {view.kind === "calculation" && view.result.summary.calculated === 0 && (
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>No account has interest to post for this period. See the reasons below.</AlertDescription>
                </Alert>
              )}

              {view.kind === "calculation" && view.result.summary.calculated > 0 && (
                <PostingPreviewPanel posting={view.result.posting} />
              )}

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-[260px] flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    placeholder="Search membership no, member name or account no"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value)
                      setPage(1)
                    }}
                  />
                </div>
                <Select
                  value={statusFilter}
                  onValueChange={(v) => {
                    setStatusFilter(v)
                    setPage(1)
                  }}
                >
                  <SelectTrigger className="w-[180px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All statuses</SelectItem>
                    {statuses.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s.charAt(0) + s.slice(1).toLowerCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-sm text-muted-foreground">{formatCount(filtered.length)} shown</span>
              </div>

              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8" />
                      <TableHead>Membership No</TableHead>
                      <TableHead>Member Name</TableHead>
                      <TableHead>Account No</TableHead>
                      <TableHead>Scheme</TableHead>
                      <TableHead>Interest Period</TableHead>
                      <TableHead className="text-right">Rate</TableHead>
                      <TableHead className="text-right">Eligible Balance</TableHead>
                      <TableHead className="text-right">Calculated Interest</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} className="py-8 text-center text-sm text-muted-foreground">
                          No accounts match.
                        </TableCell>
                      </TableRow>
                    ) : (
                      pageRows.map((r) => {
                        const open = expanded === r.accountNumber
                        return (
                          <Fragment key={r.accountNumber}>
                            <TableRow
                              className={r.months.length ? "cursor-pointer" : ""}
                              onClick={() => r.months.length && setExpanded(open ? null : r.accountNumber)}
                            >
                              <TableCell>
                                {r.months.length > 0 &&
                                  (open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />)}
                              </TableCell>
                              <TableCell className="font-mono text-xs">{r.membershipNo || "—"}</TableCell>
                              <TableCell className="text-sm">{r.memberName || "—"}</TableCell>
                              <TableCell className="font-mono text-xs">{r.accountNumber}</TableCell>
                              <TableCell className="text-sm">{r.schemeName}</TableCell>
                              <TableCell className="whitespace-nowrap text-xs">
                                {r.fromDate && r.toDate ? (
                                  <>
                                    {formatDate(r.fromDate)} – {formatDate(r.toDate)}
                                    <span className="text-muted-foreground"> · {r.days}d</span>
                                  </>
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                              <TableCell className="text-right text-sm">{formatAmount(r.rate)}%</TableCell>
                              <TableCell className="text-right font-mono text-sm">{formatAmount(r.eligibleBalance)}</TableCell>
                              <TableCell className="text-right font-mono text-sm font-semibold">
                                {formatAmount(r.interest)}
                              </TableCell>
                              <TableCell className="max-w-[280px]">
                                <div className="flex flex-col gap-1">
                                  <StatusBadge status={r.status} />
                                  {r.reason && <span className="text-xs text-muted-foreground">{r.reason}</span>}
                                </div>
                              </TableCell>
                            </TableRow>
                            {open && (
                              <TableRow className="bg-muted/30 hover:bg-muted/30">
                                <TableCell />
                                <TableCell colSpan={9}>
                                  <p className="mb-2 text-xs text-muted-foreground">
                                    {METHOD_LABELS[r.method] || r.method} · rounding {r.rounding} · before rounding{" "}
                                    {formatCurrency(r.rawInterest)}
                                  </p>
                                  <table className="w-full max-w-2xl text-xs">
                                    <thead>
                                      <tr className="text-muted-foreground">
                                        <th className="py-1 text-left font-medium">Month</th>
                                        <th className="py-1 text-left font-medium">Days</th>
                                        <th className="py-1 text-right font-medium">
                                          {r.method === "DAILY_BALANCE" ? "Balance product" : "Balance"}
                                        </th>
                                        <th className="py-1 text-right font-medium">Interest</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {r.months.map((m) => (
                                        <tr key={m.from}>
                                          <td className="py-0.5">{m.label}</td>
                                          <td className="py-0.5">{m.days}</td>
                                          <td className="py-0.5 text-right font-mono">{formatAmount(m.basis)}</td>
                                          <td className="py-0.5 text-right font-mono">{formatAmount(m.interest)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        )
                      })
                    )}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">Rows per page</span>
                  <Select
                    value={String(pageSize)}
                    onValueChange={(v) => {
                      setPageSize(Number(v) as (typeof PAGE_SIZES)[number])
                      setPage(1)
                    }}
                  >
                    <SelectTrigger className="h-8 w-[80px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAGE_SIZES.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {n}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">
                    Page {currentPage} of {pageCount}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="bg-transparent"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="bg-transparent"
                    disabled={currentPage >= pageCount}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Saved calculations */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-lg">Posted Interest</CardTitle>
              <CardDescription>
                Interest runs for this branch and their vouchers. Interest is credited when the voucher is verified in
                Verify Vouchers. If a voucher is rejected, cancel its run to calculate and post the period again.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" className="bg-transparent" onClick={loadOptions} disabled={loadingOptions}>
              {loadingOptions ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Refresh
            </Button>
          </CardHeader>
          <CardContent>
            {!options || options.runs.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No interest has been posted yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Frequency</TableHead>
                      <TableHead>Scheme</TableHead>
                      <TableHead className="text-right">Accounts</TableHead>
                      <TableHead className="text-right">Total Interest</TableHead>
                      <TableHead>Voucher</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Posted</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {options.runs.map((run) => (
                      <TableRow key={run.runId}>
                        <TableCell className="font-mono text-xs">{run.runId}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs">
                          {formatDate(run.periodFrom)} – {formatDate(run.periodTo)}
                        </TableCell>
                        <TableCell className="text-xs">{run.frequency}</TableCell>
                        <TableCell className="text-xs">{run.schemeName || (run.schemeId ? run.schemeId : "All")}</TableCell>
                        <TableCell className="text-right text-xs">
                          {formatCount(run.calculated)} / {formatCount(run.processed)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatAmount(run.totalInterest)}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs">
                          {run.voucherNo ? (
                            <>
                              {run.voucherNo}
                              <span className="text-muted-foreground"> · batch {run.batchId}</span>
                            </>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge status={run.status} />
                            {run.status !== "CANCELLED" && <VoucherBadge status={run.voucherStatus} />}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {run.createdByName || "—"}
                          <br />
                          {formatDateTime(run.createdAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="bg-transparent"
                              onClick={() => handleViewRun(run)}
                              disabled={loadingRunId === run.runId}
                            >
                              {loadingRunId === run.runId ? (
                                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                              ) : (
                                <Eye className="mr-1 h-3 w-3" />
                              )}
                              View
                            </Button>
                            {canCancelRun(run) && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="bg-transparent text-red-700 hover:text-red-800"
                                onClick={() => {
                                  setCancelRun(run)
                                  setCancelReason("")
                                }}
                              >
                                <XCircle className="mr-1 h-3 w-3" />
                                Cancel
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Save confirmation */}
        <AlertDialog open={confirmSave} onOpenChange={(o) => !saving && setConfirmSave(o)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Save and post savings interest?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-3 text-sm">
                  {view?.kind === "calculation" && (
                    <>
                      <p>
                        Interest for {formatDate(view.result.params.periodFrom)} to {formatDate(view.result.params.periodTo)}{" "}
                        will be posted to <strong>{formatCount(view.result.posting.accounts)}</strong> savings account(s).
                      </p>
                      <PostingPreviewPanel posting={view.result.posting} compact />
                    </>
                  )}
                  <p>
                    One voucher is created for verification. Each account&apos;s balance is credited, and the GL accounts
                    updated, when a different user verifies the voucher in Verify Vouchers. The server recalculates first
                    and posts nothing if anything changed since you reviewed it.
                  </p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={saving}>Back</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  e.preventDefault()
                  handleSave()
                }}
                disabled={saving}
              >
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save &amp; Post
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Cancel saved run */}
        <AlertDialog open={!!cancelRun} onOpenChange={(o) => !o && !cancelling && setCancelRun(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel interest run #{cancelRun?.runId}?</AlertDialogTitle>
              <AlertDialogDescription>
                {cancelRun?.voucherNo
                  ? `Voucher ${cancelRun.voucherNo} was rejected, so no interest was credited. `
                  : ""}
                The run for {cancelRun && formatDate(cancelRun.periodFrom)} to{" "}
                {cancelRun && formatDate(cancelRun.periodTo)} is kept for audit but marked cancelled, so the period can be
                calculated and posted again.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="cancel-reason">Reason</Label>
              <Textarea
                id="cancel-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Why is this calculation being cancelled?"
                maxLength={500}
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={cancelling}>Back</AlertDialogCancel>
              <AlertDialogAction
                className="bg-red-600 hover:bg-red-700"
                onClick={(e) => {
                  e.preventDefault()
                  handleCancelRun()
                }}
                disabled={cancelling || cancelReason.trim().length < 5}
              >
                {cancelling && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Cancel calculation
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </main>
    </DashboardWrapper>
  )
}
