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
import { A1_NOT_RECORDED_NOTE, A1_SCHEME, a1Count, a1FileTitle, a1PeriodLines, type A1Data } from "@/lib/print/mis-annexure-1"
import { outputA1 } from "@/lib/print/print-mis-annexure-1"
import { buildA1Workbook } from "@/lib/reports/mis-annexure-1-excel"
import { A1_CELLS, annexure1Title } from "@/lib/reports/mis-annexure-1"
import { fyStart } from "@/lib/reports/mis-annexure-5"

const isoDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** The last completed month: its end, and the start of its financial year. */
function defaultPeriod(today = new Date()): [string, string] {
  const to = isoDate(new Date(today.getFullYear(), today.getMonth(), 0))
  return [fyStart(to), to]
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

const th = "border border-slate-400 bg-slate-200 px-1.5 py-1 text-center text-xs font-semibold align-middle"
const td = "border border-slate-300 px-1.5 py-1 text-xs align-bottom"
const tdR = `${td} text-right tabular-nums whitespace-nowrap`

function AnnexureContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const [d0, d1] = defaultPeriod()
  const [fromDate, setFromDate] = useState(d0)
  const [toDate, setToDate] = useState(d1)
  const [data, setData] = useState<A1Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<A1Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ from: fromDate, to: toDate })
      const res = await fetch(`/api/reports/mis/annexure-1?${qs}`, { credentials: "include", cache: "no-store" })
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

  // Prints and exports always use the records for the dates on screen (reloaded if they changed)
  const current = () => (data && data.from === fromDate && data.to === toDate ? Promise.resolve(data) : load())

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputA1({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildA1Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${a1FileTitle(d)}.xls`)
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
            <h1 className="text-2xl font-bold tracking-tight text-foreground">MIS Annexure I – Coverage of Membership</h1>
            <p className="text-sm text-muted-foreground">Members at the beginning and end of the period, admitted, ceased, borrowing members and defaulters, with SC/ST, minority and women members</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              &quot;Beginning of the year&quot; is the From Date (normally 1 April) and &quot;end of the month&quot; the To Date. Borrowing members have a loan
              with a principal balance from verified disbursements and collections; defaulters have an instalment overdue on the To Date.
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
                <Label htmlFor="a1-from">From Date</Label>
                <Input id="a1-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a1-to">To Date</Label>
                <Input id="a1-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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
              <div className="text-sm font-semibold">{annexure1Title(data.from, data.to)}</div>
              <div className="pt-2 text-right text-xs">
                {a1PeriodLines(data).map((l) => <div key={l}>{l}</div>)}
              </div>
              <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                <span className="text-left font-semibold">Scheme :</span>
                <span className="font-semibold">{A1_SCHEME}</span>
                <span />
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
                <table className="w-full min-w-[960px] table-fixed border-collapse">
                  <colgroup>
                    <col style={{ width: "4%" }} />
                    <col style={{ width: "32%" }} />
                    {A1_CELLS.map((c) => <col key={c.key} style={{ width: c.key === "sharecroppers" ? "11%" : "7.57%" }} />)}
                  </colgroup>
                  <thead>
                    <tr>
                      <th rowSpan={2} className={th}>Sr.</th>
                      <th rowSpan={2} className={th}>Particulars</th>
                      {A1_CELLS.slice(0, 3).map((c) => <th key={c.key} rowSpan={2} className={th}>{c.label}</th>)}
                      <th colSpan={5} className={th}>Of the Total</th>
                    </tr>
                    <tr>{A1_CELLS.slice(3).map((c) => <th key={c.key} className={th}>{c.label}</th>)}</tr>
                    <tr>{Array.from({ length: 10 }, (_, i) => <th key={i} className={th}>{i + 1}</th>)}</tr>
                  </thead>
                  <tbody>
                    {R.lines.map((l) => (
                      <tr key={l.key} className={l.bold ? "font-semibold" : ""}>
                        <td className={td}>{l.no}</td>
                        <td className={td}>{l.label}</td>
                        {A1_CELLS.map((c) => (
                          <td key={c.key} className={`${tdR} ${l.cells[c.key] === null ? "text-muted-foreground" : ""}`}>{a1Count(l.cells[c.key])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-xs">{A1_NOT_RECORDED_NOTE}</p>

              <details className="rounded border p-3 text-xs">
                <summary className="cursor-pointer text-sm font-semibold">How the figures are worked out</summary>
                <ul className="mt-3 list-disc space-y-1 pl-4">
                  <li>Members: memberships of this branch by join date and close date. Beginning of the year = joined before the From Date and not closed before it; end = joined by the To Date and not closed by it.</li>
                  <li>Borrowing members: a loan with a principal balance (verified disbursements − verified principal collections) at the start of the From Date (row 7) or the end of the To Date (row 8). Indebted members (row 6) are the same as row 8.</li>
                  <li>Defaulters: borrowing members with an instalment (principal or interest) unpaid past its due date on the To Date, by the Loan Collection calculation.</li>
                  <li>SC/ST: member&apos;s caste category SC or ST. Minorities: religion Christianity, Islam, Buddhism, Sikhism, Jainism or Zoroastrianism. Women: gender female.</li>
                  <li>A member with several loans is counted once in each row.</li>
                </ul>
              </details>
            </CardContent>
          </Card>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function MisAnnexure1Page() {
  return (
    <Suspense>
      <AnnexureContent />
    </Suspense>
  )
}
