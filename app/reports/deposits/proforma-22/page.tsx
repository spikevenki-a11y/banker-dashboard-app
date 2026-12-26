"use client"

import { Suspense, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, ArrowLeft, Eye, FileDown, FileSpreadsheet, Loader2, Printer, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LensInput } from "@/components/lens-input"
import { DepositAccountLookupDialog } from "@/components/lookups/deposit-account-lookup"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import { P22_NOTATION, P22_TITLE, P22_TOTAL_LABEL, amt, dmy, proforma22FileTitle, schemeHeadings, type Proforma22Data } from "@/lib/print/proforma-22"
import { outputProforma22 } from "@/lib/print/print-proforma-22"
import { buildProforma22Workbook } from "@/lib/reports/proforma-22-excel"
import { boxRows } from "@/lib/reports/proforma-22"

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
const pl = "border border-slate-300 px-2 py-1 text-xs font-semibold text-left align-top"
const ALL = "all"

type Scheme = { id: string; name: string }

function RegisterContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const now = new Date()
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  const [scheme, setScheme] = useState(ALL)
  const [account, setAccount] = useState("")
  const [accountSearchOpen, setAccountSearchOpen] = useState(false)
  const [schemes, setSchemes] = useState<Scheme[]>([])
  const [data, setData] = useState<Proforma22Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  useEffect(() => {
    fetch("/api/reports/deposits/proforma-22?schemes=1", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.schemes && setSchemes(j.schemes))
      .catch(() => {})
  }, [])

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    if (account.trim() && !/^\d{1,16}$/.test(account.trim())) return "F.D. No. must contain digits only"
    return ""
  }

  const query = () => {
    const qs = new URLSearchParams({ from: fromDate, to: toDate })
    if (scheme !== ALL) qs.set("scheme", scheme)
    if (account.trim()) qs.set("account", account.trim())
    return qs.toString()
  }

  const [loadedQuery, setLoadedQuery] = useState("")

  async function load(): Promise<Proforma22Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const q = query()
      const res = await fetch(`/api/reports/deposits/proforma-22?${q}`, { credentials: "include", cache: "no-store" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to load report")
      setData(json)
      setLoadedQuery(q)
      if (Array.isArray(json.schemes)) setSchemes(json.schemes)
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
      await outputProforma22({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma22Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma22FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const R = data?.register
  const heads = data ? schemeHeadings(data) : []

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Monthly Interest Payment Register – Fixed Deposits</h1>
            <p className="text-sm text-muted-foreground">Proforma 22 · interest paid on monthly-interest fixed deposits, deposit by deposit</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Interest payments made from the Interest Payment screen and passed in Verify Vouchers, on deposits whose scheme pays
              interest monthly. Pending and rejected payments, closure / maturity interest and Day End accrual are not included.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form className="grid gap-4 md:grid-cols-5" onSubmit={(e) => { e.preventDefault(); load() }}>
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
                <Label>Scheme</Label>
                <Select value={scheme} onValueChange={setScheme}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All monthly-interest schemes</SelectItem>
                    {schemes.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p22-acc">F.D. No. (optional)</Label>
                <LensInput id="p22-acc" value={account} inputMode="numeric" autoComplete="off" placeholder="All deposits" className="font-mono" onChange={(e) => setAccount(e.target.value)} onLensClick={() => setAccountSearchOpen(true)} lensLabel="Search deposit account" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p22-from">From Date</Label>
                <Input id="p22-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p22-to">To Date</Label>
                <Input id="p22-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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

            {schemes.length === 0 && (
              <p className="text-xs text-muted-foreground">No deposit scheme of this branch is set to pay interest monthly.</p>
            )}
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
              <div className="text-sm font-semibold">{P22_TITLE}</div>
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
                  <AlertTitle>{R.reconciled ? "About this register" : "The register does not agree with the ledger"}</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-1 pl-4">{R.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}

              {R.accounts.length === 0 && (
                <p className="text-sm italic text-muted-foreground">No monthly interest payment on fixed deposits was passed in this period.</p>
              )}

              {R.accounts.map((acc, i) => (
                <div key={acc.accountNo} className="space-y-2">
                  {heads[i] && <div className="text-sm font-semibold">Scheme : {acc.schemeName}</div>}
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] table-fixed border-collapse">
                      <colgroup>{Array.from({ length: 6 }, (_, k) => <col key={k} style={{ width: `${100 / 6}%` }} />)}</colgroup>
                      <tbody>
                        {boxRows(acc).map(([l1, v1, l2, v2]) => (
                          <tr key={l1}>
                            <th className={pl}>{l1}</th>
                            <td className={v1.kind === "number-text" ? `${tdR} font-mono` : td}>{v1.text}</td>
                            <th className={pl}>{l2}</th>
                            <td colSpan={3} className={v2.kind === "number-text" ? `${tdR} font-mono` : td}>{v2.text}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="text-xs font-semibold">Record of Interest paid:</div>
                  <table className="w-full max-w-[480px] table-fixed border-collapse">
                    <thead>
                      <tr><th className={th}>Date</th><th className={th}>Interest paid (Rs.)</th><th className={th}>Initials</th></tr>
                      <tr><th className={th}>1</th><th className={th}>2</th><th className={th}>3</th></tr>
                    </thead>
                    <tbody>
                      {acc.payments.map((p) => (
                        <tr key={p.id}>
                          <td className={td}>{dmy(p.date)}</td>
                          <td className={tdR}>{amt(p.amount)}</td>
                          <td className={td}>{p.initials}</td>
                        </tr>
                      ))}
                      <tr className="font-semibold">
                        <td className={td}>Total</td>
                        <td className={tdR}>{amt(acc.total)}</td>
                        <td className={td} />
                      </tr>
                    </tbody>
                  </table>
                </div>
              ))}

              <table className="w-full max-w-[480px] table-fixed border-collapse">
                <tbody>
                  <tr className="font-semibold">
                    <td className={td}>{P22_TOTAL_LABEL}</td>
                    <td className={tdR}>{amt(R.totalInterestPaid)}</td>
                    <td className={`${td} text-muted-foreground`}>
                      {R.paymentCount} payment{R.paymentCount === 1 ? "" : "s"}, {R.accounts.length} deposit{R.accounts.length === 1 ? "" : "s"}
                    </td>
                  </tr>
                </tbody>
              </table>
              <p className="text-xs">{P22_NOTATION}</p>
              <p className="text-xs text-muted-foreground">
                Credit to and Savings Account No. are taken from the savings account the payment voucher credited; Date of Transfer is the
                first passed interest payment of the deposit credited to a savings account. F.D. No. is the deposit account number (deposit
                receipt numbers are not recorded).
              </p>
            </CardContent>
          </Card>
        )}
      </main>
      {/* Select only fills the F.D. No., the same as typing it */}
      <DepositAccountLookupDialog
        open={accountSearchOpen}
        onOpenChange={setAccountSearchOpen}
        typedAccountNo={account}
        onSelect={(row) => setAccount(String(row.account_number))}
      />
    </DashboardWrapper>
  )
}

export default function MonthlyInterestRegisterPage() {
  return (
    <Suspense>
      <RegisterContent />
    </Suspense>
  )
}
