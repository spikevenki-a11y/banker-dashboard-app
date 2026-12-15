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
import { P5_FROM, P5_HEAD, P5_NIL, P5_OTHER, P5_PURPOSE, P5_TITLE, amt, dmy, headTotalText, proforma5FileTitle, type Proforma5Data } from "@/lib/print/proforma-5"
import { outputProforma5 } from "@/lib/print/print-proforma-5"
import { buildProforma5Workbook } from "@/lib/reports/proforma-5-excel"
import type { P5Ledger, P5Totals } from "@/lib/reports/proforma-5"

type Head = { code: string; name: string }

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
const REASON = { PENDING: "voucher awaiting verification", REJECTED: "rejected", NO_VOUCHER: "no GL voucher", NO_ACCOUNT: "account not in the borrowing master" } as const

function TotalRow({ label, t }: { label: string; t: P5Totals }) {
  return (
    <tr className="font-semibold">
      <td className={td} />
      <td className={td}>{label}</td>
      <td className={tdR}>{amt(t.debit)}</td>
      <td className={tdR}>{amt(t.credit)}</td>
      <td className={td} />
      <td className={td} />
      <td className={td} />
      <td className={tdR}>{amt(t.products)}</td>
      <td className={tdR}>{amt(t.interestDue)}</td>
      <td className={tdR}>{amt(t.interestPaid)}</td>
      <td className={td} />
    </tr>
  )
}

function LedgerCard({ l }: { l: P5Ledger }) {
  return (
    <Card>
      <CardHeader className="space-y-2">
        <div className="grid grid-cols-[2fr_2fr_2fr_5fr] border border-slate-400 text-xs">
          <div className="px-2 py-1 font-semibold">{P5_FROM}</div>
          <div className="border-l border-slate-400 px-2 py-1">{l.headName}</div>
          <div className="border-l border-slate-400 px-2 py-1 font-semibold">{P5_OTHER}</div>
          <div className="border-l border-slate-400 px-2 py-1">{l.head}{l.types ? ` - ${l.types}` : ""}</div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {l.loans.length > 0 && (
          <div className="overflow-x-auto">
            <table className="min-w-[640px] border-collapse">
              <thead>
                <tr><th className={th}>{P5_PURPOSE.head}</th>{l.loans.map((_, i) => <th key={i} className={th}>{i + 1}</th>)}</tr>
              </thead>
              <tbody>
                {([
                  [P5_PURPOSE.loanNo, (x) => x.loanNo],
                  [P5_PURPOSE.date, (x) => (x.date ? dmy(x.date) : "-")],
                  [P5_PURPOSE.amount, (x) => amt(x.amount)],
                  [P5_PURPOSE.dueDates, (x) => x.dueDates],
                  [P5_PURPOSE.rate, (x) => x.rate],
                  [P5_PURPOSE.crop, (x) => x.crop],
                ] as [string, (x: P5Ledger["loans"][number]) => string][]).map(([label, f]) => (
                  <tr key={label}><td className={`${td} font-medium`}>{label}</td>{l.loans.map((x) => <td key={x.loanNo} className={td}>{f(x)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] table-fixed border-collapse">
            <thead>
              <tr>
                {[P5_HEAD.date, P5_HEAD.particulars, P5_HEAD.debit, P5_HEAD.credit, P5_HEAD.balance, P5_HEAD.initials, P5_HEAD.days, P5_HEAD.products].map((h) => <th key={h} className={th} rowSpan={2}>{h}</th>)}
                <th className={th} colSpan={2}>{P5_HEAD.interest}</th>
                <th className={th} rowSpan={2}>{P5_HEAD.remarks}</th>
              </tr>
              <tr><th className={th}>{P5_HEAD.due}</th><th className={th}>{P5_HEAD.paid}</th></tr>
              <tr>{Array.from({ length: 11 }, (_, i) => <th key={i} className={th}>{i + 1}</th>)}</tr>
            </thead>
            <tbody>
              {l.rows.map((r, i) => (
                <tr key={i} className={r.kind === "INTEREST_DUE" ? "text-muted-foreground" : ""}>
                  <td className={td}>{dmy(r.date)}</td>
                  <td className={td}>{r.particulars}</td>
                  <td className={tdR}>{r.debit === null ? "" : amt(r.debit)}</td>
                  <td className={tdR}>{r.credit === null ? "" : amt(r.credit)}</td>
                  <td className={tdR}>{amt(r.balance)}</td>
                  <td className={td}>{r.initials}</td>
                  <td className={tdR}>{r.days ?? ""}</td>
                  <td className={tdR}>{r.products === null ? "" : amt(r.products)}</td>
                  <td className={tdR}>{r.interestDue === null ? "" : amt(r.interestDue)}</td>
                  <td className={tdR}>{r.interestPaid === null ? "" : amt(r.interestPaid)}</td>
                  <td className={td}>{r.remarks}</td>
                </tr>
              ))}
              <TotalRow label="Total" t={l.totals} />
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Opening {amt(l.opening)} − debit {amt(l.totals.debit)} + credit {amt(l.totals.credit)} = closing {amt(l.closing)}
          {l.totals.otherCharges > 0 && <> · charges, IOD and penal interest paid {amt(l.totals.otherCharges)}</>}
        </p>
        {l.notes.length > 0 && (
          <ul className="list-disc space-y-1 pl-4 text-xs text-amber-700">{l.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        )}
      </CardContent>
    </Card>
  )
}

function LedgerContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const [m0, m1] = lastMonth()
  const [fromDate, setFromDate] = useState(m0)
  const [toDate, setToDate] = useState(m1)
  const [scheme, setScheme] = useState(ALL)
  const [heads, setHeads] = useState<Head[]>([])
  const [data, setData] = useState<Proforma5Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")
  const [loadedQuery, setLoadedQuery] = useState("")

  useEffect(() => {
    fetch("/api/reports/borrowings/proforma-5?list=schemes", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setHeads(Array.isArray(j.schemes) ? j.schemes : []))
      .catch(() => setHeads([]))
  }, [])

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  const query = () => new URLSearchParams({ from: fromDate, to: toDate, scheme }).toString()

  async function load(): Promise<Proforma5Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const q = query()
      const res = await fetch(`/api/reports/borrowings/proforma-5?${q}`, { credentials: "include", cache: "no-store" })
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
      await outputProforma5({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma5Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma5FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const rep = data?.report

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Borrowings Ledger</h1>
            <p className="text-sm text-muted-foreground">Proforma 5 · drawals, repayments, balances and interest on the society&apos;s borrowings</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              One ledger per borrowing type (the borrowing head of the accounts). Drawals are credited and principal repaid is debited; only
              transactions whose voucher has been passed in Verify Vouchers are counted. Interest due comes from each account&apos;s repayment schedule.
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
                <Label>Borrowing Type</Label>
                <Select value={scheme} onValueChange={setScheme}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All borrowings</SelectItem>
                    {heads.map((h) => <SelectItem key={h.code} value={h.code}>{h.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p5-from">From Date</Label>
                <Input id="p5-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p5-to">To Date</Label>
                <Input id="p5-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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

        {data && rep && (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              {[
                ["Total Debit (principal repaid)", rep.grand.debit],
                ["Total Credit (drawals)", rep.grand.credit],
                ["Total Interest Due", rep.grand.interestDue],
                ["Total Interest Paid", rep.grand.interestPaid],
              ].map(([k, v]) => (
                <Card key={k as string}><CardContent className="p-4"><div className="text-xs text-muted-foreground">{k}</div><div className="text-2xl font-bold tabular-nums">{amt(v as number)}</div></CardContent></Card>
              ))}
            </div>

            {rep.notes.length > 0 && (
              <Alert variant={rep.reconciled ? "default" : "destructive"}>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>{rep.reconciled ? "About this ledger" : "The ledger does not agree with the books"}</AlertTitle>
                <AlertDescription><ul className="list-disc space-y-1 pl-4">{rep.notes.map((n) => <li key={n}>{n}</li>)}</ul></AlertDescription>
              </Alert>
            )}

            <Card>
              <CardHeader className="space-y-1 text-center">
                <div className="text-base font-bold">{data.societyName}</div>
                <div className="text-sm font-semibold">{P5_TITLE}</div>
                <div className="pt-2 text-right text-xs">From Date : {dmy(data.from)}</div>
                <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                  <span className="text-left font-semibold">Scheme :</span>
                  <span className="font-semibold">{data.schemeName}</span>
                  <span className="text-right">To : {dmy(data.to)}</span>
                </div>
              </CardHeader>
              {rep.ledgers.length === 0 && <CardContent><p className="text-sm italic text-muted-foreground">{P5_NIL}</p></CardContent>}
            </Card>

            {rep.ledgers.map((l) => <LedgerCard key={l.head} l={l} />)}

            {rep.ledgers.length > 1 && (
              <Card>
                <CardHeader><CardTitle className="text-base">Borrowing type subtotals</CardTitle></CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="w-full min-w-[1000px] table-fixed border-collapse">
                    <tbody>
                      {rep.ledgers.map((l) => <TotalRow key={l.head} label={headTotalText(l.headName)} t={l.totals} />)}
                      <TotalRow label="Grand Total" t={rep.grand} />
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            )}

            {rep.excluded.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Not counted: {rep.excluded.slice(0, 20).map((e) => `${e.type} of ${e.accountNumber} on ${dmy(e.date)} ₹${amt(e.amount)} (${REASON[e.reason]})`).join("; ")}
                {rep.excluded.length > 20 ? `; and ${rep.excluded.length - 20} more` : ""}
              </p>
            )}
            <div className="text-right text-xs">Generated By : {data.generatedBy || "-"}</div>
          </>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function BorrowingsLedgerPage() {
  return (
    <Suspense>
      <LedgerContent />
    </Suspense>
  )
}
