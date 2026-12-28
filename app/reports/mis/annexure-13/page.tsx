"use client"

import { Suspense, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, ArrowLeft, Eye, FileDown, FileSpreadsheet, Loader2, Printer, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import { A13_AMT_NOTE, A13_NA_NOTE, A13_SCHEME, A13_TITLE, a13Cells, a13FileTitle, type A13Data } from "@/lib/print/mis-annexure-13"
import { outputA13 } from "@/lib/print/print-mis-annexure-13"
import { buildA13Workbook } from "@/lib/reports/mis-annexure-13-excel"
import { A13_HEADINGS, a13PeriodText } from "@/lib/reports/mis-annexure-13"

const isoDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** End of the last completed month. */
const lastMonthEnd = (today = new Date()) => isoDate(new Date(today.getFullYear(), today.getMonth(), 0))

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

const th = "border border-slate-400 bg-slate-200 px-1.5 py-1 text-center text-xs font-semibold align-middle"
const td = "border border-slate-300 px-1.5 py-1 text-xs align-bottom"
const tdR = `${td} text-right tabular-nums whitespace-nowrap`

function AnnexureContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const [toDate, setToDate] = useState(lastMonthEnd())
  const [data, setData] = useState<A13Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  async function load(): Promise<A13Data | null> {
    if (!toDate) { setError("Please select the month end date"); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ to: toDate })
      const res = await fetch(`/api/reports/mis/annexure-13?${qs}`, { credentials: "include", cache: "no-store" })
      if (res.status === 401) { router.push("/login"); return null }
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

  // Prints and exports always use the records for the date on screen (reloaded if it changed)
  const current = () => (data && data.to === toDate ? Promise.resolve(data) : load())

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputA13({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildA13Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${a13FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const R = data?.report

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">MIS Annexure XIII – Growth in Share Capital</h1>
            <p className="text-sm text-muted-foreground">Members and share capital up to the previous month, additions and reductions during the month, and the totals at its end</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              The month is the month of the date chosen: &quot;upto previous month&quot; is everything before its first day. Share capital counts approved
              (completed) share transactions, as the Share Capital Ledger.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form className="grid gap-4 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); load() }}>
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
                <Label htmlFor="a13-to">Month Ended</Label>
                <Input id="a13-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </div>
              <button type="submit" hidden />
            </form>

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

        {loading && !data && (
          <Card>
            <CardContent className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Preparing the Annexure…
            </CardContent>
          </Card>
        )}

        {data && R && (
          <Card>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.societyName}</div>
              <div className="text-sm font-semibold">{A13_TITLE}</div>
              <div className="grid grid-cols-[1fr_2fr_1fr] items-end pt-2 text-xs">
                <span className="text-left font-semibold">Scheme :</span>
                <span className="font-semibold">{A13_SCHEME}</span>
                <span className="text-right">
                  <span className="block">{a13PeriodText(data.to)}</span>
                  <span className="block">{A13_AMT_NOTE}</span>
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {R.notes.length > 0 && (
                <Alert variant={R.reconciled ? "default" : "destructive"}>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>{R.reconciled ? "About this report" : "The member figures do not reconcile"}</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-1 pl-4">{R.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[1000px] table-fixed border-collapse">
                  <colgroup>
                    <col style={{ width: "5%" }} />
                    <col style={{ width: "19%" }} />
                    {Array.from({ length: 9 }, (_, i) => <col key={i} style={{ width: "8.44%" }} />)}
                  </colgroup>
                  <thead>
                    <tr>
                      <th rowSpan={2} className={th}>S.No.</th>
                      <th rowSpan={2} className={th}>Description</th>
                      <th colSpan={4} className={th}>{A13_HEADINGS.members}</th>
                      <th colSpan={4} className={th}>{A13_HEADINGS.capital}</th>
                      <th rowSpan={2} className={th}>{A13_HEADINGS.cols[8]}</th>
                    </tr>
                    <tr>{A13_HEADINGS.cols.slice(0, 8).map((h, i) => <th key={i} className={th}>{h}</th>)}</tr>
                    <tr>{Array.from({ length: 11 }, (_, i) => <th key={i} className={th}>{i + 1}</th>)}</tr>
                  </thead>
                  <tbody>
                    {R.lines.map((l) => (
                      <tr key={l.key} className={l.key === "total" ? "font-semibold" : ""}>
                        <td className={td}>{l.no ?? ""}</td>
                        <td className={td}>{l.label}</td>
                        {a13Cells(l).map((v, i) => (
                          <td key={i} className={`${tdR} ${i === 8 && l.planPercent === null ? "text-muted-foreground" : ""}`}>{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-xs">{A13_NA_NOTE}</p>

              <details className="rounded border p-3 text-xs">
                <summary className="cursor-pointer text-sm font-semibold">How the figures are worked out</summary>
                <ul className="mt-3 list-disc space-y-1 pl-4">
                  <li>No. of members: memberships of this branch by join date and close date, as MIS Annexure I.</li>
                  <li>Share capital: approved share deposits (addition) and withdrawals (reduction); upto previous month = deposits − withdrawals before the month.</li>
                  <li>Rows: member type Individual → Regular Members - individuals; any other member type → Others. No member type marks State Government.</li>
                  <li>Amounts in Rs. thousands.</li>
                </ul>
              </details>
            </CardContent>
          </Card>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function MisAnnexure13Page() {
  return (
    <Suspense>
      <AnnexureContent />
    </Suspense>
  )
}
