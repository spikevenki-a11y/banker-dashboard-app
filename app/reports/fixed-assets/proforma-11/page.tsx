"use client"

import { Fragment, Suspense, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Eye, FileDown, FileSpreadsheet, Loader2, Printer, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import { P11_HEADINGS, PROFORMA11_TITLE, amt, dmy, proforma11FileTitle, type Proforma11Data } from "@/lib/print/proforma-11"
import { outputProforma11 } from "@/lib/print/print-proforma-11"
import { buildProforma11Workbook } from "@/lib/reports/proforma-11-excel"
import { rateText, type P11Amounts } from "@/lib/reports/proforma-11"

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

// Same column layout as the printed chart; amounts right-aligned in Indian format
const th = "border border-slate-400 bg-slate-50 px-1.5 py-1 text-center text-xs font-semibold align-middle"
const td = "border border-slate-300 px-1.5 py-1 text-xs align-top"
const tdR = `${td} text-right font-mono whitespace-nowrap`

function AmountCells({ a, rate, bold = false }: { a: P11Amounts; rate: string; bold?: boolean }) {
  const cls = bold ? `${tdR} font-semibold` : tdR
  return (
    <>
      <td className={cls}>{amt(a.openingCost)}</td>
      <td className={cls}>{amt(a.openingWdv)}</td>
      <td className={cls}>{amt(a.additions)}</td>
      <td className={cls}>{amt(a.soldWdv)}</td>
      <td className={cls}>{amt(a.bookValue)}</td>
      <td className={cls}>{rate}</td>
      <td className={cls}>{amt(a.accumulatedOpening)}</td>
      <td className={cls}>{amt(a.depreciation)}</td>
      <td className={cls}>{amt(a.accumulatedClosing)}</td>
      <td className={cls}>{amt(a.closingWdv)}</td>
    </>
  )
}

function ChartTable({ data }: { data: Proforma11Data }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1200px] border-collapse">
        <thead>
          <tr>
            {P11_HEADINGS.map((h, i) => (
              <th key={i} className={`${th} ${i === 0 ? "w-48" : ""}`}>{h}</th>
            ))}
          </tr>
          <tr>
            {P11_HEADINGS.map((_, i) => <th key={i} className={th}>{i + 1}</th>)}
          </tr>
        </thead>
        <tbody>
          {data.groups.map((g) => (
            <Fragment key={g.key}>
              <tr className="bg-slate-100">
                <td colSpan={11} className={`${td} font-semibold`}>{g.name}</td>
              </tr>
              {g.rows.map((r) => (
                <tr key={r.unitId} className="hover:bg-muted/30">
                  <td className={`${td} pl-4`}>{r.label}</td>
                  <AmountCells a={r} rate={rateText(r.rate)} />
                </tr>
              ))}
              <tr>
                <td className={`${td} font-semibold`}>Sub Total – {g.name}</td>
                <AmountCells a={g.subtotal} rate={g.rateLabel} bold />
              </tr>
            </Fragment>
          ))}
          <tr className="border-t-2 border-slate-500">
            <td className={`${td} font-bold`}>Grand Total</td>
            <AmountCells a={data.total} rate="" bold />
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function Proforma11Content() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const now = new Date()
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  const [data, setData] = useState<Proforma11Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<Proforma11Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ from: fromDate, to: toDate })
      const res = await fetch(`/api/reports/fixed-assets/proforma-11?${qs}`, { credentials: "include", cache: "no-store" })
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

  // Exports always use the figures for the filters on screen (reloaded if the filters changed)
  const current = () => (data && data.from === fromDate && data.to === toDate ? Promise.resolve(data) : load())

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputProforma11({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma11Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma11FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const assetCount = data ? data.groups.reduce((s, g) => s + g.rows.length, 0) : 0

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Depreciation Chart</h1>
            <p className="text-sm text-muted-foreground">Proforma 11 · cost, written down value and depreciation of fixed assets, by asset group</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>Depreciation is as posted in Fixed Assets › Depreciation; nothing is recalculated.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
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
                <Label htmlFor="p11-from">From Date</Label>
                <Input id="p11-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p11-to">To Date</Label>
                <Input id="p11-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => load()} disabled={loading || !!busy} className="gap-2">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                Generate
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
                Download PDF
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

        {data && (
          <Card>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.societyName}</div>
              <div className="text-sm font-semibold">{PROFORMA11_TITLE}</div>
              <div className="pt-2 text-right text-xs">
                <div>From Date : {dmy(data.from)}</div>
                <div>To : {dmy(data.to)}</div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {assetCount === 0 && (
                <p className="text-sm text-muted-foreground">No fixed assets were held or bought in this period.</p>
              )}
              <ChartTable data={data} />
            </CardContent>
          </Card>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function Proforma11Page() {
  return (
    <Suspense>
      <Proforma11Content />
    </Suspense>
  )
}
