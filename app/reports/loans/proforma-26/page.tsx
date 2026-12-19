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
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import {
  P26_AS_ON,
  P26_DECLARATION,
  P26_FOOTNOTE,
  P26_HEAD,
  P26_NIL,
  P26_TITLE,
  amt,
  dmy,
  proforma26FileTitle,
  subtotalText,
  type Proforma26Data,
} from "@/lib/print/proforma-26"
import { outputProforma26 } from "@/lib/print/print-proforma-26"
import { buildProforma26Workbook } from "@/lib/reports/proforma-26-excel"
import { asOnDateFor } from "@/lib/reports/proforma-26"

type Scheme = { schemeId: number; schemeName: string; loanType: string; typeKey: string }
type LoanTypeOption = { key: string; label: string }

const isoDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
/** The last completed month. */
function lastMonth(today = new Date()): [string, string] {
  return [isoDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)), isoDate(new Date(today.getFullYear(), today.getMonth(), 0))]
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
const REASON = { PENDING: "voucher awaiting verification", REJECTED: "voucher rejected" } as const

function RegisterContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const [m0, m1] = lastMonth()
  const [fromDate, setFromDate] = useState(m0)
  const [toDate, setToDate] = useState(m1)
  const [scheme, setScheme] = useState(ALL)
  const [schemes, setSchemes] = useState<Scheme[]>([])
  const [types, setTypes] = useState<LoanTypeOption[]>([])
  const [data, setData] = useState<Proforma26Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")
  const [loadedQuery, setLoadedQuery] = useState("")

  useEffect(() => {
    fetch("/api/reports/loans/proforma-26?list=schemes", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        setSchemes(Array.isArray(j.schemes) ? j.schemes : [])
        setTypes(Array.isArray(j.types) ? j.types : [])
      })
      .catch(() => {
        setSchemes([])
        setTypes([])
      })
  }, [])

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  const query = () => new URLSearchParams({ from: fromDate, to: toDate, scheme }).toString()

  async function load(): Promise<Proforma26Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const q = query()
      const res = await fetch(`/api/reports/loans/proforma-26?${q}`, { credentials: "include", cache: "no-store" })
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

  const current = () => (data && loadedQuery === query() ? Promise.resolve(data) : load())

  async function output(mode: "print" | "preview" | "pdf") {
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputProforma26({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma26Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma26FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const g = data?.register
  const asOnPreview = toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? dmy(asOnDateFor(toDate)) : ""

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Register for Acknowledgement of Debt</h1>
            <p className="text-sm text-muted-foreground">Proforma 26 · loans outstanding at the end of the financial year, for the members&apos; signatures</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              The register lists every loan with principal outstanding on the As on date — the 31 March on or before the To Date
              {asOnPreview && <> (here {asOnPreview})</>} — worked out from the passed disbursements and collections. The borrower and surety sign
              against each loan on the printed register.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form className="grid gap-4 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); load() }}>
              <div className="space-y-1.5">
                <Label>Branch</Label>
                <Select value="session" disabled>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="session">{branchInfo?.branch_name || "Your branch"}</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Scheme</Label>
                <Select value={scheme} onValueChange={setScheme}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All loans</SelectItem>
                    {types.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>Loan type</SelectLabel>
                        {types.map((t) => <SelectItem key={t.key} value={`T-${t.key}`}>{t.label}</SelectItem>)}
                      </SelectGroup>
                    )}
                    {schemes.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>Scheme</SelectLabel>
                        {schemes.map((s) => <SelectItem key={s.schemeId} value={String(s.schemeId)}>{s.schemeName}</SelectItem>)}
                      </SelectGroup>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p26-from">From Date</Label>
                <Input id="p26-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p26-to">To Date</Label>
                <Input id="p26-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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

            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          </CardContent>
        </Card>

        {data && g && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                ["As on date", dmy(data.asOn)],
                ["Loans outstanding", g.count.toLocaleString("en-IN")],
                ["Total outstanding", amt(g.total)],
              ].map(([k, v]) => (
                <Card key={k}><CardContent className="p-4"><div className="text-xs text-muted-foreground">{k}</div><div className="text-2xl font-bold tabular-nums">{v}</div></CardContent></Card>
              ))}
            </div>

            {g.notes.length > 0 && (
              <Alert variant={g.reconciled && !g.mismatch.length ? "default" : "destructive"}>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>{g.reconciled && !g.mismatch.length ? "About this register" : "Check these differences"}</AlertTitle>
                <AlertDescription><ul className="list-disc space-y-1 pl-4">{g.notes.map((n) => <li key={n}>{n}</li>)}</ul></AlertDescription>
              </Alert>
            )}

            <Card>
              <CardHeader className="space-y-1 text-center">
                <div className="text-base font-bold">{data.societyName}</div>
                <div className="text-sm font-semibold">{P26_TITLE}</div>
                <div className="pt-2 text-right text-xs">From Date : {dmy(data.from)}</div>
                <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                  <span className="text-left font-semibold">Scheme :</span>
                  <span className="font-semibold">{data.schemeName}</span>
                  <span className="text-right">To : {dmy(data.to)}</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 border border-slate-400 text-xs">
                  <div className="px-2 py-1 font-semibold">{P26_AS_ON}</div>
                  <div className="border-l border-slate-400 px-2 py-1">{dmy(data.asOn)}</div>
                </div>
                <p className="text-xs font-semibold">{P26_DECLARATION}</p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] table-fixed border-collapse">
                    <colgroup>{[10, 11, 24, 11, 16, 14, 16, 16].map((w, i) => <col key={i} style={{ width: `${(w / 118) * 100}%` }} />)}</colgroup>
                    <thead>
                      <tr>
                        {[P26_HEAD.sno, P26_HEAD.mno, P26_HEAD.name, P26_HEAD.loanNo, P26_HEAD.type, P26_HEAD.outstanding].map((h) => (
                          <th key={h} className={th} rowSpan={2}>{h}</th>
                        ))}
                        <th className={th} colSpan={2}>{P26_HEAD.sign}</th>
                      </tr>
                      <tr><th className={th}>{P26_HEAD.borrower}</th><th className={th}>{P26_HEAD.surety}</th></tr>
                      <tr>{[1, 2, 3, 4, 5, 6, 7, 8].map((i) => <th key={i} className={th}>{i}</th>)}</tr>
                    </thead>
                    <tbody>
                      {g.count === 0 && (
                        <tr className="italic"><td className={td} /><td className={td} colSpan={5}>{P26_NIL}</td><td className={td} /><td className={td} /></tr>
                      )}
                      {g.groups.map((grp) => (
                        <GroupRows key={grp.key} rows={grp.rows} subtotal={g.groups.length > 1 ? { label: subtotalText(grp.label), total: grp.total } : null} />
                      ))}
                      <tr className="font-semibold">
                        <td className={td} /><td className={td} />
                        <td className={td}>Total</td>
                        <td className={td} /><td className={td} />
                        <td className={tdR}>{amt(g.total)}</td>
                        <td className={td} /><td className={td} />
                      </tr>
                    </tbody>
                  </table>
                </div>
                {g.migratedLoans > 0 && (
                  <p className="text-xs text-muted-foreground">* The balance includes migrated transactions that have no GL voucher (shown on screen only).</p>
                )}
                {g.excluded.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Not counted: {g.excluded.slice(0, 20).map((e) => `${e.type === "DISBURSEMENT" ? "disbursement" : "collection"} of loan ${e.loanNo} on ${dmy(e.date)} ₹${amt(e.amount)} (${REASON[e.reason]})`).join("; ")}
                    {g.excluded.length > 20 ? `; and ${g.excluded.length - 20} more` : ""}
                  </p>
                )}
                <p className="text-xs">{P26_FOOTNOTE}</p>
                <div className="text-right text-xs">Generated By : {data.generatedBy || "-"}</div>
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </DashboardWrapper>
  )
}

function GroupRows({ rows, subtotal }: { rows: Proforma26Data["register"]["groups"][number]["rows"]; subtotal: { label: string; total: number } | null }) {
  return (
    <>
      {rows.map((r) => (
        <tr key={r.loanNo}>
          <td className={tdR}>{r.sno}</td>
          <td className={`${tdR} whitespace-normal break-all`}>{r.membershipNo}</td>
          <td className={td}>{r.borrower || <span className="text-muted-foreground">Name not found</span>}</td>
          <td className={tdR}>{r.loanNo}</td>
          <td className={td}>{r.typeOfLoan}</td>
          <td className={tdR}>{amt(r.outstanding)}{r.migrated ? " *" : ""}</td>
          <td className={td} />
          <td className={td} />
        </tr>
      ))}
      {subtotal && (
        <tr className="font-semibold">
          <td className={td} /><td className={td} />
          <td className={td}>{subtotal.label}</td>
          <td className={td} /><td className={td} />
          <td className={tdR}>{amt(subtotal.total)}</td>
          <td className={td} /><td className={td} />
        </tr>
      )}
    </>
  )
}

export default function AcknowledgementOfDebtPage() {
  return (
    <Suspense>
      <RegisterContent />
    </Suspense>
  )
}
