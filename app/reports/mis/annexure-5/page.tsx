"use client"

import { Suspense, useEffect, useState } from "react"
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
import { A5_AMT_NOTE, A5_NOTE, A5_TITLE, a5FileTitle, amt, cellAmt, cellNo, dmy, extraNotes, type A5Data } from "@/lib/print/mis-annexure-5"
import { outputA5 } from "@/lib/print/print-mis-annexure-5"
import { buildA5Workbook } from "@/lib/reports/mis-annexure-5-excel"
import { A5_CELLS, A5_ROW_LABEL, fyStart, type A5Loan } from "@/lib/reports/mis-annexure-5"

type Scheme = { schemeId: number; schemeName: string; loanType: string; term?: "MT" | "LT" }
type ReportData = A5Data & {
  scheme: string
  schemes: Scheme[]
  purposeMapping: { purposeId: number; purposeName: string; active: boolean; row: string | null }[]
}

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
const td = "border border-slate-300 px-1.5 py-1 text-xs align-top"
const tdR = `${td} text-right tabular-nums whitespace-nowrap align-bottom`
const ALL = "ALL"
const yesNo = (v: boolean | null) => (v === null ? "Not recorded" : v ? "Yes" : "No")

function LoanTable({ loans, extra }: { loans: (A5Loan & { why?: string })[]; extra?: "why" }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] border-collapse">
        <thead>
          <tr>
            <th className={th}>Loan No.</th>
            <th className={th}>Member No.</th>
            <th className={th}>Borrower</th>
            <th className={th}>Scheme</th>
            <th className={th}>Purpose</th>
            <th className={th}>{extra === "why" ? "Why not classified" : "Annexure row"}</th>
            <th className={th}>First disbursed</th>
            <th className={th}>Amount (Rs.)</th>
            <th className={th}>Counted in No.</th>
            <th className={th}>SC/ST</th>
            <th className={th}>Minority</th>
            <th className={th}>Woman</th>
          </tr>
        </thead>
        <tbody>
          {loans.map((l) => (
            <tr key={l.loanNo}>
              <td className={`${td} font-mono`}>{l.loanNo}</td>
              <td className={`${td} font-mono`}>{l.membershipNo}</td>
              <td className={td}>{l.borrowerName}</td>
              <td className={td}>{l.schemeName} ({l.term})</td>
              <td className={td}>{l.purpose || "—"}</td>
              <td className={td}>{extra === "why" ? l.why : l.row ? A5_ROW_LABEL[l.row] : ""}</td>
              <td className={td}>{l.firstPassedDate ? dmy(l.firstPassedDate) : ""}</td>
              <td className={tdR}>{amt(l.paise / 100)}</td>
              <td className={td}>{l.counted ? "Yes" : "No (first disbursed earlier)"}</td>
              <td className={td}>{yesNo(l.scst)}</td>
              <td className={td}>{yesNo(l.minority)}</td>
              <td className={td}>{yesNo(l.woman)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AnnexureContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const [d0, d1] = defaultPeriod()
  const [fromDate, setFromDate] = useState(d0)
  const [toDate, setToDate] = useState(d1)
  const [scheme, setScheme] = useState(ALL)
  const [schemes, setSchemes] = useState<Scheme[]>([])
  const [data, setData] = useState<ReportData | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")
  const [loadedQuery, setLoadedQuery] = useState("")

  useEffect(() => {
    fetch("/api/reports/mis/annexure-5?list=schemes", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setSchemes(Array.isArray(j.schemes) ? j.schemes : []))
      .catch(() => setSchemes([]))
  }, [])

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  const query = () => new URLSearchParams({ from: fromDate, to: toDate, scheme }).toString()

  async function load(): Promise<ReportData | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const q = query()
      const res = await fetch(`/api/reports/mis/annexure-5?${q}`, { credentials: "include", cache: "no-store" })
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
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputA5({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildA5Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${a5FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const R = data?.report
  const excludedLabel = { PENDING: "Awaiting voucher verification", REJECTED: "Voucher rejected", NO_VOUCHER: "No disbursement voucher found" } as const

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">MIS Annexure V – MT and LT Loans Issued by Category of Borrowers</h1>
            <p className="text-sm text-muted-foreground">Medium and long term loans disbursed in the period, purpose-wise, with SC/ST, minority and women borrowers</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              MT / LT follows the loan type of the scheme (Loan Scheme configuration). Amounts are disbursements whose voucher has been
              passed in Verify Vouchers, by disbursement date; a loan is counted in No. once, in the period of its first disbursement.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form className="grid gap-4 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); load() }}>
              <div className="space-y-1.5">
                <Label>Branch</Label>
                <Select value="session" disabled>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="session">{branchInfo?.branch_name || "Your branch"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Scheme</Label>
                <Select value={scheme} onValueChange={setScheme}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All MT / LT loan schemes</SelectItem>
                    <SelectItem value="MT">Medium Term loan schemes</SelectItem>
                    <SelectItem value="LT">Long Term loan schemes</SelectItem>
                    {schemes.map((s) => (
                      <SelectItem key={s.schemeId} value={String(s.schemeId)}>
                        {s.schemeName} ({s.loanType})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a5-from">From Date</Label>
                <Input id="a5-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a5-to">To Date</Label>
                <Input id="a5-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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
              <div className="text-sm font-semibold">{A5_TITLE}</div>
              <div className="pt-2 text-right text-xs">{data.periodText}</div>
              <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                <span className="text-left font-semibold">Scheme :</span>
                <span className="font-semibold">{data.schemeName}</span>
                <span className="text-right">{A5_AMT_NOTE}</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {R.notes.length > 0 && (
                <Alert variant={R.reconciled ? "default" : "destructive"}>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>{R.reconciled ? "About this report" : "The Annexure totals do not reconcile"}</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-1 pl-4">{R.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[1100px] table-fixed border-collapse">
                  <colgroup>
                    <col style={{ width: "3%" }} />
                    <col style={{ width: "19%" }} />
                    {A5_CELLS.flatMap((c) => [<col key={`${c.key}n`} style={{ width: "4%" }} />, <col key={`${c.key}a`} style={{ width: "5.75%" }} />])}
                  </colgroup>
                  <thead>
                    <tr>
                      <th rowSpan={3} className={th}>S.No</th>
                      <th rowSpan={3} className={th}>Purpose</th>
                      {A5_CELLS.slice(0, 3).map((c) => <th key={c.key} colSpan={2} rowSpan={2} className={th}>{c.label}</th>)}
                      <th colSpan={10} className={th}>Of the Total</th>
                    </tr>
                    <tr>{A5_CELLS.slice(3).map((c) => <th key={c.key} colSpan={2} className={th}>{c.label}</th>)}</tr>
                    <tr>{A5_CELLS.flatMap((c) => [<th key={`${c.key}n`} className={th}>No.</th>, <th key={`${c.key}a`} className={th}>Amt.</th>])}</tr>
                    <tr>{Array.from({ length: 18 }, (_, i) => <th key={i} className={th}>{i + 1}</th>)}</tr>
                  </thead>
                  <tbody>
                    {R.lines.map((l, i) =>
                      l.kind === "section" ? (
                        <tr key={i} className="font-semibold">
                          <td className={td}>{l.no}</td>
                          <td className={td}>{l.label}</td>
                          {Array.from({ length: 16 }, (_, k) => <td key={k} className={td} />)}
                        </tr>
                      ) : (
                        <tr key={i} className={l.kind === "total" ? "font-semibold" : ""}>
                          <td className={td}>{l.no}</td>
                          <td className={td}>{l.label}</td>
                          {A5_CELLS.flatMap((c) => [
                            <td key={`${c.key}n`} className={`${tdR} ${l.cells[c.key] ? "" : "text-muted-foreground"}`}>{cellNo(l.cells[c.key])}</td>,
                            <td key={`${c.key}a`} className={`${tdR} ${l.cells[c.key] ? "" : "text-muted-foreground"}`}>{cellAmt(l.cells[c.key])}</td>,
                          ])}
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>

              <div className="space-y-1 text-xs">
                <p>{A5_NOTE}</p>
                {extraNotes(R).map((n) => <p key={n}>{n}</p>)}
              </div>

              <div className="grid gap-2 text-xs sm:grid-cols-3">
                <div className="rounded border p-2">Passed MT / LT disbursements in the period: <b>{amt(R.control.paise / 100)}</b> ({R.control.no} loan(s) counted)</div>
                <div className="rounded border p-2">Total (A + B) + not classified: <b>{amt(R.loans.concat(R.unclassified).reduce((t, l) => t + l.paise, 0) / 100)}</b></div>
                <div className={`rounded border p-2 ${R.reconciled ? "text-emerald-700" : "text-destructive"}`}>{R.reconciled ? "Reconciled" : "Not reconciled"}</div>
              </div>

              {R.loans.length > 0 && (
                <div className="space-y-2">
                  <div className="text-sm font-semibold">Loans in the Annexure</div>
                  <LoanTable loans={R.loans} />
                </div>
              )}

              {R.unclassified.length > 0 && (
                <div className="space-y-2">
                  <div className="text-sm font-semibold">Not classified (purpose missing or not mapped – not in any purpose row)</div>
                  <LoanTable loans={R.unclassified} extra="why" />
                </div>
              )}

              {R.excluded.length > 0 && (
                <div className="space-y-2">
                  <div className="text-sm font-semibold">Disbursements left out (voucher not passed)</div>
                  <table className="w-full max-w-[760px] border-collapse">
                    <thead>
                      <tr>
                        <th className={th}>Loan No.</th>
                        <th className={th}>Date</th>
                        <th className={th}>Voucher No.</th>
                        <th className={th}>Amount (Rs.)</th>
                        <th className={th}>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {R.excluded.map((e, i) => (
                        <tr key={`${e.loanNo}-${i}`}>
                          <td className={`${td} font-mono`}>{e.loanNo}</td>
                          <td className={td}>{dmy(e.date)}</td>
                          <td className={td}>{e.voucherNo ?? ""}</td>
                          <td className={tdR}>{amt(e.paise / 100)}</td>
                          <td className={td}>{excludedLabel[e.reason]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <details className="rounded border p-3 text-xs">
                <summary className="cursor-pointer text-sm font-semibold">Classification used</summary>
                <div className="mt-3 grid gap-4 md:grid-cols-2">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr><th className={th}>Loan purpose (master)</th><th className={th}>Annexure V row</th></tr>
                    </thead>
                    <tbody>
                      {data.purposeMapping.map((p) => (
                        <tr key={p.purposeId}>
                          <td className={td}>{p.purposeName}{p.active ? "" : " (inactive)"}</td>
                          <td className={`${td} ${p.row ? "" : "text-muted-foreground"}`}>{p.row ?? "Not mapped – reported as not classified"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <ul className="list-disc space-y-1 pl-4">
                    <li>Schemes included: {data.schemes.length ? data.schemes.map((s) => `${s.schemeName} (${s.loanType})`).join(", ") : "none – no scheme of this branch has loan type Medium Term or Long Term"}.</li>
                    <li>SC/ST: member&apos;s caste category SC or ST.</li>
                    <li>Minorities: member&apos;s religion Christianity, Islam, Buddhism or Sikhism.</li>
                    <li>Women: member&apos;s gender female.</li>
                    <li>N.A.: SF/MF (and so Others), share cropper / oral lessee / tenant farmer and SHG status, and the SGSY / Government-sponsored programme of a loan are not recorded anywhere in the application, so they are not reported.</li>
                  </ul>
                </div>
              </details>
            </CardContent>
          </Card>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function MisAnnexure5Page() {
  return (
    <Suspense>
      <AnnexureContent />
    </Suspense>
  )
}
