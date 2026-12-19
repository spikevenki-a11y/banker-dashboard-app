"use client"

// Borrowing Accounts → Repayments → Repayment Chart for the selected account.
// Data: GET /api/borrowings/repayment-chart (schedule derived from the account's
// settings, matched with its posted repayments — see lib/borrowing-repayment-chart).

import { useEffect, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AlertCircle, CalendarClock, Loader2, RefreshCw } from "lucide-react"
import { formatDate } from "@/lib/date-format"
import { formatAmount, formatCurrency } from "@/lib/number-format"
import type { ChartRow, ChartSummary } from "@/lib/borrowing-repayment-chart"

type ChartResponse =
  | { ok: true; rows: ChartRow[]; summary: ChartSummary; businessDate: string; ledgerBalance: number; repaymentsCount: number }
  | { ok: false; reason: string; businessDate: string; ledgerBalance: number; repaymentsCount: number }

const PAGE_SIZES = [12, 24, 60] as const

const STATUS: Record<ChartRow["status"], { label: string; cls: string }> = {
  PAID: { label: "Paid", cls: "border-green-300 bg-green-50 text-green-700" },
  PARTIALLY_PAID: { label: "Partially Paid", cls: "border-blue-300 bg-blue-50 text-blue-700" },
  PENDING: { label: "Pending", cls: "border-gray-300 bg-gray-50 text-gray-600" },
  OVERDUE: { label: "Overdue", cls: "border-red-300 bg-red-50 text-red-700" },
}

function SummaryItem({ label, value, tone, hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-sm font-semibold ${tone || "text-foreground"}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function BorrowingRepaymentChart({ accountNumber }: { accountNumber: string | null }) {
  const [data, setData] = useState<ChartResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<(typeof PAGE_SIZES)[number]>(12)
  const [reloadKey, setReloadKey] = useState(0)

  // Reload whenever the selected account changes (and on Refresh)
  useEffect(() => {
    setData(null)
    setError("")
    setPage(1)
    if (!accountNumber) return
    let cancelled = false
    setLoading(true)
    fetch(`/api/borrowings/repayment-chart?accountNumber=${encodeURIComponent(accountNumber)}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok) setError(body.error || "Failed to load the repayment chart")
        else setData(body)
      })
      .catch(() => !cancelled && setError("Network error. Please try again."))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [accountNumber, reloadKey])

  const rows = data?.ok ? data.rows : []
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, pageCount)
  const pageRows = rows.slice((current - 1) * pageSize, current * pageSize)
  const s = data?.ok ? data.summary : null

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5" />
            Repayment Chart
          </CardTitle>
          <CardDescription>
            {accountNumber
              ? `Instalments of account ${accountNumber}, with repayments recorded against them (oldest due first).`
              : "Select a borrowing account above to see its repayment chart."}
          </CardDescription>
        </div>
        {accountNumber && (
          <Button variant="outline" size="sm" className="bg-transparent" onClick={() => setReloadKey((k) => k + 1)} disabled={loading}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Refresh
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {!accountNumber ? null : loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading repayment chart…
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : data && !data.ok ? (
          <div className="rounded-lg border border-dashed py-10 text-center">
            <p className="text-sm font-medium text-foreground">No repayment chart for this account</p>
            <p className="mt-1 text-sm text-muted-foreground">{data.reason}</p>
          </div>
        ) : s ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SummaryItem label="Total Borrowing Amount" value={formatCurrency(s.sanctioned)} hint="Sanctioned" />
              <SummaryItem label="Total Scheduled Principal" value={formatCurrency(s.scheduledPrincipal)} />
              <SummaryItem label="Total Scheduled Interest" value={formatCurrency(s.scheduledInterest)} />
              <SummaryItem label="Total Scheduled Repayment" value={formatCurrency(s.scheduledTotal)} />
              <SummaryItem
                label="Total Amount Repaid"
                value={formatCurrency(s.totalRepaid)}
                tone="text-green-700"
                hint={`Principal ${formatCurrency(s.principalRepaid)} · Interest ${formatCurrency(s.interestRepaid)}${
                  s.otherChargesRepaid > 0 ? ` · Charges ${formatCurrency(s.otherChargesRepaid)}` : ""
                }`}
              />
              <SummaryItem
                label="Remaining Principal"
                value={formatCurrency(s.remainingPrincipal)}
                tone="text-orange-600"
                hint={`Ledger balance ${formatCurrency(data!.ledgerBalance)}`}
              />
              <SummaryItem label="Outstanding Interest" value={formatCurrency(s.outstandingInterest)} tone="text-orange-600" />
              <SummaryItem
                label="Next Repayment Due"
                value={s.nextDueDate ? formatDate(s.nextDueDate) : "Fully repaid"}
                tone={s.overdueInstallments > 0 ? "text-red-700" : undefined}
                hint={
                  s.overdueInstallments > 0
                    ? `${s.overdueInstallments} overdue · ${formatCurrency(s.overdueAmount)}`
                    : s.nextDueAmount !== null
                      ? formatCurrency(s.nextDueAmount)
                      : undefined
                }
              />
            </div>

            {(s.excessPrincipal > 0 || s.excessInterest > 0) && (
              <Alert>
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  Repaid beyond the schedule: principal {formatCurrency(s.excessPrincipal)}, interest{" "}
                  {formatCurrency(s.excessInterest)}.
                </AlertDescription>
              </Alert>
            )}

            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Inst. No.</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead className="text-right">Principal</TableHead>
                    <TableHead className="text-right">Interest</TableHead>
                    <TableHead className="text-right">Total Repayment</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.map((r) => (
                    <TableRow key={r.installmentNo}>
                      <TableCell className="font-mono text-xs">
                        {r.installmentNo}
                        {r.type === "GESTATION_INTEREST" && (
                          <span className="ml-1 text-[10px] text-muted-foreground">(gestation interest)</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{formatDate(r.dueDate)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatAmount(r.principal)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatAmount(r.interest)}</TableCell>
                      <TableCell className="text-right font-mono text-sm font-medium">{formatAmount(r.total)}</TableCell>
                      <TableCell className="text-right font-mono text-sm text-green-700">{formatAmount(r.paid)}</TableCell>
                      <TableCell className="text-right font-mono text-sm text-orange-600">{formatAmount(r.outstanding)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-[10px] ${STATUS[r.status].cls}`}>
                          {STATUS[r.status].label}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow className="font-semibold">
                    <TableCell colSpan={2}>Total ({rows.length} instalments)</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatAmount(s.scheduledPrincipal)}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatAmount(s.scheduledInterest)}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatAmount(s.scheduledTotal)}</TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatAmount(rows.reduce((t, r) => t + r.paid, 0))}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm">
                      {formatAmount(rows.reduce((t, r) => t + r.outstanding, 0))}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableFooter>
              </Table>
            </div>

            {rows.length > PAGE_SIZES[0] && (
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
                    Page {current} of {pageCount}
                  </span>
                  <Button variant="outline" size="sm" className="bg-transparent" disabled={current <= 1} onClick={() => setPage(current - 1)}>
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="bg-transparent"
                    disabled={current >= pageCount}
                    onClick={() => setPage(current + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}
