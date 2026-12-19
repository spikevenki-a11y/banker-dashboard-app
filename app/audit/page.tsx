"use client"

import { useCallback, useEffect, useState } from "react"
import { ClipboardCheck, Download, Loader2, RefreshCw } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { formatAmount } from "@/lib/number-format"
import { toCsv } from "@/lib/audit/csv"

// Audit module: read-only audit trails for the session's branch. Visible to and
// callable by Auditors and Admins only (lib/auth/role-access.ts, enforced by the proxy
// and by each /api/audit route).

type Row = Record<string, any>

interface Column {
  key: string
  label: string
  render?: (row: Row) => React.ReactNode
  csv?: (row: Row) => string | number | null
  align?: "right"
}

const fmtDateTime = (v: unknown) => (v ? new Date(String(v)).toLocaleString("en-IN") : "-")
const fmtDate = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString("en-IN") : "-")
const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString().slice(0, 10)
}

const USER_ADMIN_COLUMNS: Column[] = [
  { key: "created_at", label: "When", render: (r) => fmtDateTime(r.created_at), csv: (r) => r.created_at },
  { key: "action", label: "Event" },
  { key: "actor", label: "By", render: (r) => r.actor_name || r.actor_username || "-", csv: (r) => r.actor_username },
  { key: "target", label: "User", render: (r) => r.target_name || r.target_username || "-", csv: (r) => r.target_username },
  { key: "target_role", label: "Current role" },
  { key: "ip_address", label: "IP address" },
]

const LOGIN_COLUMNS: Column[] = [
  { key: "login_time", label: "When", render: (r) => fmtDateTime(r.login_time), csv: (r) => r.login_time },
  { key: "username", label: "Username" },
  { key: "full_name", label: "Name" },
  { key: "role", label: "Role" },
  {
    key: "success",
    label: "Result",
    render: (r) =>
      r.success ? <Badge variant="outline">Success</Badge> : <Badge variant="destructive">Failed</Badge>,
    csv: (r) => (r.success ? "Success" : "Failed"),
  },
  { key: "failure_reason", label: "Reason" },
  { key: "ip_address", label: "IP address" },
]

const VOUCHER_COLUMNS: Column[] = [
  { key: "business_date", label: "Business date", render: (r) => fmtDate(r.business_date), csv: (r) => r.business_date },
  { key: "batch_id", label: "Batch #" },
  { key: "voucher_id", label: "Voucher #" },
  { key: "voucher_type", label: "Type" },
  {
    key: "status",
    label: "Status",
    render: (r) => (
      <span className="flex items-center gap-1">
        <Badge variant={r.status === "REJECTED" ? "destructive" : "outline"}>{r.status}</Badge>
        {r.self_verified && <Badge variant="destructive">Self-verified</Badge>}
      </span>
    ),
  },
  { key: "maker", label: "Maker", render: (r) => r.maker_name || r.maker_code || "-", csv: (r) => r.maker_code },
  { key: "created_at", label: "Created", render: (r) => fmtDateTime(r.created_at), csv: (r) => r.created_at },
  { key: "checker", label: "Checker", render: (r) => r.checker_name || r.checker_code || "-", csv: (r) => r.checker_code },
  { key: "approved_at", label: "Verified", render: (r) => fmtDateTime(r.approved_at), csv: (r) => r.approved_at },
  { key: "total_debit", label: "Debit", align: "right", render: (r) => formatAmount(r.total_debit) },
  { key: "total_credit", label: "Credit", align: "right", render: (r) => formatAmount(r.total_credit) },
]

function AuditLog({
  endpoint,
  columns,
  fileName,
  filter,
}: {
  endpoint: string
  columns: Column[]
  fileName: string
  filter?: { param: string; label: string; options: { value: string; label: string }[] }
}) {
  const [from, setFrom] = useState(daysAgo(30))
  const [to, setTo] = useState(today())
  const [filterValue, setFilterValue] = useState(filter?.options[0]?.value ?? "")
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ from, to })
      if (filter && filterValue && filterValue !== "all") qs.set(filter.param, filterValue)
      const res = await fetch(`${endpoint}?${qs}`, { credentials: "include", cache: "no-store" })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "Failed to load")
      setRows(Array.isArray(data?.data) ? data.data : [])
    } catch (e) {
      setRows([])
      setError(e instanceof Error ? e.message : "Failed to load")
    } finally {
      setLoading(false)
    }
  }, [endpoint, from, to, filter, filterValue])

  useEffect(() => {
    load()
    // Load once on open; later loads are explicit (Refresh) so typing a date doesn't refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const exportCsv = () => {
    const csv = toCsv(
      columns.map((c) => c.label),
      rows.map((r) => columns.map((c) => (c.csv ? c.csv(r) : r[c.key]))),
    )
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `${fileName}_${from}_to_${to}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor={`${fileName}-from`}>From</Label>
          <Input id={`${fileName}-from`} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${fileName}-to`}>To</Label>
          <Input id={`${fileName}-to`} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </div>
        {filter && (
          <div className="space-y-1">
            <Label>{filter.label}</Label>
            <Select value={filterValue} onValueChange={setFilterValue}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {filter.options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <Button onClick={load} disabled={loading} className="gap-2">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Load
        </Button>
        <Button variant="outline" onClick={exportCsv} disabled={loading || rows.length === 0} className="gap-2">
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
        <span className="text-xs text-muted-foreground">{rows.length} records</span>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.key} className={c.align === "right" ? "text-right" : undefined}>
                  {c.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="py-8 text-center text-sm text-muted-foreground">
                  {loading ? "Loading…" : "No records for this period."}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r, i) => (
                <TableRow key={r.id ?? `${r.batch_id}-${i}`}>
                  {columns.map((c) => (
                    <TableCell key={c.key} className={c.align === "right" ? "text-right font-mono text-xs" : "text-xs"}>
                      {c.render ? c.render(r) : (r[c.key] ?? "-")}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

const VOUCHER_STATUS_FILTER = {
  param: "status",
  label: "Status",
  options: [
    { value: "all", label: "All statuses" },
    { value: "PENDING", label: "Pending" },
    { value: "COMPLETED", label: "Completed" },
    { value: "APPROVED", label: "Approved" },
    { value: "POSTED", label: "Posted" },
    { value: "REJECTED", label: "Rejected" },
  ],
}

const LOGIN_RESULT_FILTER = {
  param: "result",
  label: "Result",
  options: [
    { value: "all", label: "All attempts" },
    { value: "success", label: "Successful" },
    { value: "failed", label: "Failed" },
  ],
}

export default function AuditPage() {
  return (
    <DashboardWrapper>
      <div className="space-y-6">
        <div>
          <h1 className="flex items-center gap-3 text-3xl font-bold tracking-tight text-foreground">
            <ClipboardCheck className="h-8 w-8 text-blue-600" />
            Audit
          </h1>
          <p className="text-muted-foreground">Read-only audit trails for this branch.</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Audit trails</CardTitle>
            <CardDescription>Choose a period, load, and export to CSV if needed.</CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="vouchers">
              <TabsList>
                <TabsTrigger value="vouchers">Voucher trail</TabsTrigger>
                <TabsTrigger value="logins">Login log</TabsTrigger>
                <TabsTrigger value="users">User administration</TabsTrigger>
              </TabsList>
              <TabsContent value="vouchers" className="pt-4">
                <AuditLog
                  endpoint="/api/audit/voucher-trail"
                  columns={VOUCHER_COLUMNS}
                  fileName="voucher_trail"
                  filter={VOUCHER_STATUS_FILTER}
                />
              </TabsContent>
              <TabsContent value="logins" className="pt-4">
                <AuditLog
                  endpoint="/api/audit/login-log"
                  columns={LOGIN_COLUMNS}
                  fileName="login_log"
                  filter={LOGIN_RESULT_FILTER}
                />
              </TabsContent>
              <TabsContent value="users" className="pt-4">
                <AuditLog endpoint="/api/audit/user-admin-log" columns={USER_ADMIN_COLUMNS} fileName="user_admin_log" />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </DashboardWrapper>
  )
}
