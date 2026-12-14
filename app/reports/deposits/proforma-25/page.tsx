"use client"

import { Fragment, Suspense, useState } from "react"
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
import { P25_FOOTNOTES, P25_HEADINGS, P25_MATURING_LABEL, P25_NIL, P25_TITLE, amt, dmy, proforma25FileTitle, type Proforma25Data } from "@/lib/print/proforma-25"
import { outputProforma25 } from "@/lib/print/print-proforma-25"
import { buildProforma25Workbook } from "@/lib/reports/proforma-25-excel"
import { P25_TYPES } from "@/lib/reports/proforma-25"

const isoDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** The financial-year quarter (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar) containing a date. */
function quarterOf(d: Date): [string, string] {
  const start = new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1)
  const end = new Date(start.getFullYear(), start.getMonth() + 3, 0)
  return [isoDate(start), isoDate(end)]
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
const ALL = "ALL"

function RegisterContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const [q0, q1] = quarterOf(new Date())
  const [fromDate, setFromDate] = useState(q0)
  const [toDate, setToDate] = useState(q1)
  const [type, setType] = useState(ALL)
  const [data, setData] = useState<Proforma25Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  const query = () => {
    const qs = new URLSearchParams({ from: fromDate, to: toDate })
    if (type !== ALL) qs.set("type", type)
    return qs.toString()
  }

  const [loadedQuery, setLoadedQuery] = useState("")

  async function load(): Promise<Proforma25Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const q = query()
      const res = await fetch(`/api/reports/deposits/proforma-25?${q}`, { credentials: "include", cache: "no-store" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to load report")
      setData(json)
      setLoadedQuery(q)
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
  const current = () => (data && loadedQuery === query() ? Promise.resolve(data) : load())

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputProforma25({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma25Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma25FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const R = data?.register
  const typeLabel = (k: string) => P25_TYPES.find((t) => t.key === k)?.single ?? k

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Maturity Register – Term, Recurring and Reinvestment Deposits</h1>
            <p className="text-sm text-muted-foreground">Proforma 25 · deposits whose contractual maturity date falls in the period, with the maturity payment made</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Deposit type follows the scheme category (Term = Non-Cumulative and Locker deposits, Reinvestment = Cumulative). Amount paid
              is the maturity payment passed in Verify Vouchers through Deposit Closure; interest payments and accrual are not counted.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form className="grid gap-4 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); load() }}>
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
                <Label>Deposit type</Label>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All (Term, Recurring, Reinvestment)</SelectItem>
                    {P25_TYPES.map((t) => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p25-from">From Date</Label>
                <Input id="p25-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p25-to">To Date</Label>
                <Input id="p25-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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

        {data && R && (
          <Card>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.societyName}</div>
              <div className="text-sm font-semibold">{P25_TITLE}</div>
              <div className="pt-2 text-right text-xs">From Date : {dmy(data.from)}</div>
              <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                <span className="text-left font-semibold">Scheme :</span>
                <span className="font-semibold">{data.schemeName}</span>
                <span className="text-right">To : {dmy(data.to)}</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {R.notes?.length > 0 && (
                <Alert variant={R.reconciled ? "default" : "destructive"}>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>{R.reconciled ? "About this register" : "The register totals do not reconcile"}</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-1 pl-4">{R.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] table-fixed border-collapse">
                  <colgroup>{Array.from({ length: 6 }, (_, k) => <col key={k} style={{ width: `${100 / 6}%` }} />)}</colgroup>
                  <tbody>
                    <tr>
                      <th colSpan={3} className={`${td} text-left font-semibold`}>{P25_MATURING_LABEL}</th>
                      <td colSpan={3} className={td}>{data.periodLabel}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] table-fixed border-collapse">
                  <colgroup>{Array.from({ length: 6 }, (_, k) => <col key={k} style={{ width: `${100 / 6}%` }} />)}</colgroup>
                  <thead>
                    <tr>{P25_HEADINGS.map((h) => <th key={h} className={`${th} h-12`}>{h}</th>)}</tr>
                    <tr>{P25_HEADINGS.map((h, i) => <th key={h} className={th}>{i + 1}</th>)}</tr>
                  </thead>
                  <tbody>
                    {R.groups.map((g) => (
                      <Fragment key={g.key}>
                        <tr className="bg-slate-50 font-semibold"><td colSpan={6} className={td}>{g.label}</td></tr>
                        {g.rows.length === 0 && <tr><td colSpan={6} className={`${td} italic text-muted-foreground`}>{P25_NIL}</td></tr>}
                        {g.rows.map((r) => (
                          <tr key={r.accountNo} title={`${r.depositorName}${r.schemeName ? ` · ${r.schemeName}` : ""}${r.paidDate ? ` · paid ${dmy(r.paidDate)}` : ""}`}>
                            <td className={td}>{r.depositDate ? dmy(r.depositDate) : ""}</td>
                            <td className={`${tdR} font-mono`}>{r.accountNo}</td>
                            <td className={td}>{dmy(r.maturityDate)}</td>
                            <td className={tdR}>{amt(r.payable)}</td>
                            <td className={tdR}>{r.paid === null ? "" : amt(r.paid)}</td>
                            <td className={tdR}>{amt(r.balance)}</td>
                          </tr>
                        ))}
                        <tr className="font-semibold">
                          <td colSpan={3} className={td}>Subtotal – {g.label}</td>
                          <td className={tdR}>{amt(g.subtotal.payable)}</td>
                          <td className={tdR}>{amt(g.subtotal.paid)}</td>
                          <td className={tdR}>{amt(g.subtotal.balance)}</td>
                        </tr>
                      </Fragment>
                    ))}
                    <tr className="font-bold">
                      <td className={td}>Total</td>
                      <td className={td} />
                      <td className={td} />
                      <td className={tdR}>{amt(R.total.payable)}</td>
                      <td className={tdR}>{amt(R.total.paid)}</td>
                      <td className={tdR}>{amt(R.total.balance)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {P25_FOOTNOTES.map((n) => <p key={n} className="text-xs">{n}</p>)}

              {R.premature.length > 0 && (
                <div className="space-y-2">
                  <div className="text-sm font-semibold">Premature closures (not part of the register totals)</div>
                  <table className="w-full max-w-[760px] table-fixed border-collapse">
                    <thead>
                      <tr>
                        <th className={th}>Deposit No.</th>
                        <th className={th}>Deposit type</th>
                        <th className={th}>Date of Maturity</th>
                        <th className={th}>Closed on</th>
                        <th className={th}>Amount paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {R.premature.map((p) => (
                        <tr key={p.accountNo}>
                          <td className={`${tdR} font-mono`}>{p.accountNo}</td>
                          <td className={td}>{typeLabel(p.type)}</td>
                          <td className={td}>{dmy(p.maturityDate)}</td>
                          <td className={td}>{p.closeDate ? dmy(p.closeDate) : ""}</td>
                          <td className={tdR}>{p.paid === null ? "" : amt(p.paid)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function MaturityRegisterPage() {
  return (
    <Suspense>
      <RegisterContent />
    </Suspense>
  )
}
