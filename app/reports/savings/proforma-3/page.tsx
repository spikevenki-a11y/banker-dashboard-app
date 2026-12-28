"use client"

import { Suspense, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, ArrowLeft, Eye, FileDown, FileSpreadsheet, Loader2, Printer, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LensInput } from "@/components/lens-input"
import { SavingsAccountLookupDialog } from "@/components/lookups/savings-account-lookup"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import { P3_HEADINGS, P3_TITLE, P3_WIDTHS, amt, dmy, proforma3FileTitle, summaryItems, type Proforma3Data } from "@/lib/print/proforma-3"
import { outputProforma3 } from "@/lib/print/print-proforma-3"
import { buildProforma3Workbook } from "@/lib/reports/proforma-3-excel"
import { particularsRows } from "@/lib/reports/proforma-3"

const isoDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function saveFile(content: string, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const th = "border border-slate-400 bg-slate-50 px-2 py-1 text-center text-xs font-semibold align-middle"
const td = "border border-slate-300 px-2 py-1 text-xs align-top"
const tdR = `${td} text-right tabular-nums whitespace-nowrap`
const pl = "border border-slate-300 px-2 py-1 text-xs font-semibold text-left align-middle"
const pv = "border border-slate-300 px-2 py-1 text-xs align-middle"
const a = (v: number | null) => (v === null ? "" : amt(v))

function LedgerContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const now = new Date()
  const [accountNo, setAccountNo] = useState(searchParams.get("account") ?? "")
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  const [data, setData] = useState<Proforma3Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")
  const [accountSearchOpen, setAccountSearchOpen] = useState(false)

  function validate(): string {
    if (!accountNo.trim()) return "Please enter the Account Number"
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<Proforma3Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ account: accountNo.trim(), from: fromDate, to: toDate })
      const res = await fetch(`/api/reports/savings/proforma-3?${qs}`, { credentials: "include", cache: "no-store" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to load report")
      setData(json)
      return json
    } catch (e) {
      setData(null)
      setError(e instanceof Error ? e.message : "Failed to load report")
      return null
    } finally {
      setLoading(false)
    }
  }

  // Prints and exports always use the records for the filters on screen (reloaded if they changed)
  const current = () =>
    data && data.account.accountNo === accountNo.trim() && data.from === fromDate && data.to === toDate ? Promise.resolve(data) : load()

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputProforma3({ ...d, generatedOn: new Date() }, mode, win)
    } catch (e) {
      win?.close()
      setError(e instanceof Error ? e.message : "Failed to prepare the report")
    } finally {
      setBusy("")
    }
  }

  async function exportExcel() {
    setBusy("excel")
    try {
      const d = await current()
      if (!d) return
      saveFile(buildProforma3Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma3FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const L = data?.ledger
  const colgroup = (
    <colgroup>{P3_WIDTHS.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
  )

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Savings Account Ledger</h1>
            <p className="text-sm text-muted-foreground">Proforma 3 · passed transactions of one savings account, with balances, monthly minimum balance and interest</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Only transactions passed in Verify Vouchers are shown; pending and rejected entries are left out. The opening balance is the
              balance at the end of the day before the From date.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="grid gap-4 md:grid-cols-4"
              onSubmit={(e) => { e.preventDefault(); load() }}
            >
              <div className="space-y-1.5">
                <Label>Branch</Label>
                {/* Reports are limited to the signed-in branch, as everywhere in the app */}
                <Select value="session" disabled>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="session">{branchInfo?.branch_name || "Your branch"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p3-acc">Account Number</Label>
                <LensInput
                  id="p3-acc"
                  value={accountNo}
                  placeholder="Savings account number"
                  className="font-mono"
                  autoComplete="off"
                  onChange={(e) => setAccountNo(e.target.value)}
                  onLensClick={() => setAccountSearchOpen(true)}
                  lensLabel="Search savings account"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p3-from">From Date</Label>
                <Input id="p3-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p3-to">To Date</Label>
                <Input id="p3-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
              </div>
              <button type="submit" hidden />
            </form>

            {/* Lens popup: Select only fills the field, the same as typing the number */}
            <SavingsAccountLookupDialog
              open={accountSearchOpen}
              onOpenChange={setAccountSearchOpen}
              typedAccountNo={accountNo}
              onSelect={(row) => setAccountNo(String(row.account_number))}
            />

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => load()} disabled={loading || !!busy} className="gap-2">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                View Report
              </Button>
              <Button variant="outline" className="gap-2 bg-transparent" onClick={() => output("preview")} disabled={loading || !!busy}>
                {busy === "preview" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
                Print Preview
              </Button>
              <Button variant="outline" className="gap-2 bg-transparent" onClick={() => output("print")} disabled={loading || !!busy}>
                {busy === "print" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                Print
              </Button>
              <Button variant="outline" className="gap-2 bg-transparent" onClick={() => output("pdf")} disabled={loading || !!busy}>
                {busy === "pdf" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                Export PDF
              </Button>
              <Button variant="outline" className="gap-2 bg-transparent" onClick={exportExcel} disabled={loading || !!busy}>
                {busy === "excel" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
                Export Excel
              </Button>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>

        {data && L && (
          <Card>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.societyName}</div>
              <div className="text-sm font-semibold">{P3_TITLE}</div>
              <div className="pt-2 text-right text-xs">From Date : {dmy(data.from)}</div>
              <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                <span className="text-left font-semibold">Scheme :</span>
                <span className="font-semibold">{data.account.schemeName}</span>
                <span className="text-right">To : {dmy(data.to)}</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {!L.reconciled && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>The ledger does not reconcile</AlertTitle>
                  <AlertDescription>Closing balance differs from Opening + Deposited + Interest − Withdrawn. Please report this.</AlertDescription>
                </Alert>
              )}

              {L.notes?.length > 0 && (
                <Alert>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>About this account's records</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-1 pl-4">{L.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] table-fixed border-collapse">
                  {colgroup}
                  <tbody>
                    {particularsRows(data.account).map(([l1, v1, l2, v2], i) => (
                      <tr key={i}>
                        <th colSpan={2} className={pl}>{l1}</th>
                        <td colSpan={2} className={`${pv} ${i <= 1 ? "text-right font-mono" : ""}`}>{v1}</td>
                        <th colSpan={2} className={pl}>{l2}</th>
                        <td colSpan={3} className={pv}>{i === 0 ? (data.account.photoId ? "Photo on file (printed with the ledger)" : "(Affix Photo)") : v2}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] table-fixed border-collapse">
                  {colgroup}
                  <thead>
                    <tr>{P3_HEADINGS.map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                    <tr>{P3_HEADINGS.map((_, i) => <th key={i} className={th}>{i + 1}</th>)}</tr>
                  </thead>
                  <tbody>
                    {L.lines.map((l, i) => (
                      <tr key={i} className={l.kind === "opening" ? "bg-slate-50/60" : l.kind === "month" ? "bg-amber-50/40" : undefined}>
                        <td className={`${td} whitespace-nowrap`}>{dmy(l.date)}</td>
                        <td className={td}>{l.particulars}</td>
                        <td className={tdR}>{a(l.withdrawn)}</td>
                        <td className={tdR}>{a(l.deposited)}</td>
                        <td className={tdR}>{a(l.balance)}</td>
                        <td className={td}>{l.initials}</td>
                        <td className={tdR}>{a(l.monthlyMin)}</td>
                        <td className={tdR}>{a(l.interest)}</td>
                        <td className={td}>{l.remarks}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold">
                      <td className={td} />
                      <td className={td}>Total</td>
                      <td className={tdR}>{a(L.totalWithdrawn)}</td>
                      <td className={tdR}>{a(L.totalDeposited)}</td>
                      <td className={td} />
                      <td className={td} />
                      <td className={td} />
                      <td className={tdR}>{a(L.totalInterest)}</td>
                      <td className={td} />
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] table-fixed border-collapse">
                  <tbody>
                    <tr>{summaryItems(data).map(([l]) => <th key={l} className={th}>{l}</th>)}</tr>
                    <tr>{summaryItems(data).map(([l, v]) => <td key={l} className={tdR}>{a(v)}</td>)}</tr>
                  </tbody>
                </table>
              </div>

              {L.txnCount === 0 && (
                <p className="text-xs text-muted-foreground">No passed transactions in this period; the balance is carried forward unchanged.</p>
              )}
              <p className="text-xs text-muted-foreground">
                Interest credited is shown in column 8 only (not in Amount Deposited). Monthly minimum balance is the lowest end-of-day balance
                from the 10th to the end of the month, as in the savings interest calculation. Standing instructions, guardian and authorised
                signatories are not recorded in the application, so those items are blank.
              </p>
            </CardContent>
          </Card>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function SavingsLedgerPage() {
  return (
    <Suspense>
      <LedgerContent />
    </Suspense>
  )
}
