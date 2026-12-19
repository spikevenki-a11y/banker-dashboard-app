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
import { reportBackHref } from "../_components/report-origin"
import { useBranchInfo } from "../_components/use-branch-info"
import {
  EXCEPTION_HEADINGS,
  FOLIO_NOTE,
  REGISTER_TITLE,
  dmy,
  registerFileTitle,
  summaryHeadings,
  type AccountsRegisterData,
} from "@/lib/print/accounts-register"
import { outputRegister } from "@/lib/print/print-accounts-register"
import { buildRegisterWorkbook } from "@/lib/reports/accounts-register-excel"
import {
  REGISTER_MODULES,
  dayBefore,
  foliosWithLines,
  isRegisterModule,
  type RegisterFolio,
  type RegisterModule,
} from "@/lib/reports/accounts-register"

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
const td = "border border-slate-300 px-2 py-1 text-xs align-middle"
const tdR = `${td} text-right tabular-nums whitespace-nowrap`
// Counts as plain whole numbers, as on the printed register ("1288")
const n = (v: number) => String(v)

/** One folio as on the printed register: the reference's eight columns, then the type's subtotals. */
function Folio({ d, f }: { d: AccountsRegisterData; f: RegisterFolio }) {
  const info = REGISTER_MODULES[d.module]
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[auto_1fr_auto] items-baseline gap-4 text-sm">
        <span className="font-semibold">{info.typeLabel} :</span>
        <span className="text-center font-semibold">{f.typeName}</span>
        <span />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] table-fixed border-collapse">
          <colgroup>
            <col className="w-[6.5%]" /><col className="w-[13%]" /><col className="w-[22%]" /><col className="w-[10%]" />
            <col className="w-[10%]" /><col className="w-[9%]" /><col className="w-[15.5%]" /><col className="w-[14%]" />
          </colgroup>
          <thead>
            <tr>
              <th rowSpan={2} className={th}>S. No.</th>
              <th rowSpan={2} className={th}>Account Number</th>
              <th rowSpan={2} className={th}>Name of the Account Holder</th>
              <th colSpan={2} className={th}>Date of</th>
              <th rowSpan={2} className={th}>Total No. of Accounts subsisting</th>
              <th rowSpan={2} className={th}>Remarks</th>
              <th rowSpan={2} className={th}>Initials</th>
            </tr>
            <tr>
              <th className={th}>Opening</th>
              <th className={th}>Closure / Transfer</th>
            </tr>
            <tr>{[1, 2, 3, 4, 5, 6, 7, 8].map((i) => <th key={i} className={th}>{i}</th>)}</tr>
          </thead>
          <tbody>
            {f.lines.map((l) => (
              <tr key={`${l.event}-${l.accountNo}`} className={l.event === "close" ? "bg-rose-50/40" : undefined}>
                <td className={tdR}>{l.sNo}</td>
                <td className={`${tdR} break-all`}>{l.accountNo}</td>
                <td className={td}>{l.holderName}</td>
                <td className={`${td} whitespace-nowrap`}>{dmy(l.openDate)}</td>
                <td className={`${td} whitespace-nowrap`}>{l.closeDate ? dmy(l.closeDate) : ""}</td>
                <td className={tdR}>{n(l.subsisting)}</td>
                <td className={td}>{l.remarks}</td>
                <td className={td}>{l.initials}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <span className="font-semibold">Total – {f.typeName}</span>
        <span><b>Subsisting as on {dmy(dayBefore(d.from))} :</b> {n(f.broughtForward)}</span>
        <span><b>Opened :</b> {n(f.opened)}</span>
        <span><b>Closed :</b> {n(f.closed)}</span>
        <span><b>Subsisting as on {dmy(d.to)} :</b> {n(f.subsisting)}</span>
      </div>
    </div>
  )
}

function RegisterContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()
  const initialModule = searchParams.get("module")

  const now = new Date()
  const [module, setModule] = useState<RegisterModule>(isRegisterModule(initialModule) ? initialModule : "savings")
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  const [data, setData] = useState<AccountsRegisterData | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")
  const info = REGISTER_MODULES[module]

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<AccountsRegisterData | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ module, from: fromDate, to: toDate })
      const res = await fetch(`/api/reports/accounts-register?${qs}`, { credentials: "include", cache: "no-store" })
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
    data && data.module === module && data.from === fromDate && data.to === toDate ? Promise.resolve(data) : load()

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputRegister({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildRegisterWorkbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${registerFileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const folios = data ? foliosWithLines(data) : []
  const sh = data ? summaryHeadings(data) : []

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Accounts Opened and Closed Register</h1>
            <p className="text-sm text-muted-foreground">Proforma 23 · {info.name} accounts opened and closed in the period, {info.typeLabel.toLowerCase()}-wise</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Accounts whose recorded opening or closure date falls between the From and To dates, one folio per {info.typeLabel.toLowerCase()},
              with the number of accounts subsisting after each entry and the totals at the end.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label>Module</Label>
                <Select value={module} onValueChange={(v) => isRegisterModule(v) && setModule(v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(REGISTER_MODULES) as RegisterModule[]).map((m) => (
                      <SelectItem key={m} value={m}>{REGISTER_MODULES[m].name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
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
                <Label htmlFor="p23-from">From Date</Label>
                <Input id="p23-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p23-to">To Date</Label>
                <Input id="p23-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
              </div>
            </div>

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

        {data && (
          <Card>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.societyName}</div>
              <div className="text-sm font-semibold">{REGISTER_TITLE}</div>
              <div className="pt-2 text-right text-xs">
                <div>From Date : {dmy(data.from)}</div>
                <div>To : {dmy(data.to)}</div>
              </div>
            </CardHeader>
            <CardContent className="space-y-8">
              {folios.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No {REGISTER_MODULES[data.module].name.toLowerCase()} accounts were opened or closed in this period.
                </p>
              ) : (
                folios.map((f) => <Folio key={f.typeKey || f.typeName} d={data} f={f} />)
              )}
              <p className="text-xs text-muted-foreground">{FOLIO_NOTE}</p>

              <div className="space-y-2">
                <div className="text-sm font-semibold">Summary of Accounts Opened and Closed – {REGISTER_MODULES[data.module].name}</div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse">
                    <thead><tr>{sh.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {data.folios.map((f, i) => (
                        <tr key={f.typeKey || f.typeName}>
                          <td className={tdR}>{i + 1}</td>
                          <td className={td}>{f.typeName}</td>
                          <td className={tdR}>{n(f.broughtForward)}</td>
                          <td className={tdR}>{n(f.opened)}</td>
                          <td className={tdR}>{n(f.closed)}</td>
                          <td className={tdR}>{n(f.subsisting)}</td>
                        </tr>
                      ))}
                      <tr className="font-semibold">
                        <td className={td} />
                        <td className={td}>Grand Total</td>
                        <td className={tdR}>{n(data.total.broughtForward)}</td>
                        <td className={tdR}>{n(data.total.opened)}</td>
                        <td className={tdR}>{n(data.total.closed)}</td>
                        <td className={tdR}>{n(data.total.subsisting)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {data.exceptions.length > 0 && (
                <Alert>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>{data.exceptions.length} {data.exceptions.length === 1 ? "account is" : "accounts are"} not included in the register or the totals</AlertTitle>
                  <AlertDescription>
                    <p className="mb-2">Their opening or closure date is not recorded (or not consistent), so they cannot be placed in a period. Correct the record to include them.</p>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] border-collapse">
                        <thead><tr>{EXCEPTION_HEADINGS.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                        <tbody>
                          {data.exceptions.map((x, i) => (
                            <tr key={`${x.accountNo}-${i}`}>
                              <td className={tdR}>{i + 1}</td>
                              <td className={tdR}>{x.accountNo}</td>
                              <td className={td}>{x.holderName}</td>
                              <td className={td}>{x.typeName}</td>
                              <td className={td}>{x.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </AlertDescription>
                </Alert>
              )}

              <p className="text-xs text-muted-foreground">
                Column 5 shows closures. The application has no branch-transfer workflow and records no transfers, so none are shown.
              </p>
            </CardContent>
          </Card>
        )}
      </main>
    </DashboardWrapper>
  )
}

export default function AccountsRegisterPage() {
  return (
    <Suspense>
      <RegisterContent />
    </Suspense>
  )
}
