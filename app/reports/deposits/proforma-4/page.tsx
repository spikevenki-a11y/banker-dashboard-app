"use client"

import { Suspense, useState } from "react"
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
import { LIEN_HEADINGS, P4_COLS, amt, p4Title, dmy, proforma4FileTitle, summaryItems, type Proforma4Data } from "@/lib/print/proforma-4"
import { outputProforma4 } from "@/lib/print/print-proforma-4"
import { buildProforma4Workbook } from "@/lib/reports/proforma-4-excel"
import { nomineeRows, particularsRows, type P4BoxValue } from "@/lib/reports/proforma-4"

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
const pv = "border border-slate-300 px-2 py-1 text-xs align-top whitespace-pre-line"
const a = (v: number | null | undefined) => (v === null || v === undefined ? "" : amt(v))
const colgroup = (n: number) => (
  <colgroup>
    {P4_COLS.slice(0, n).map((w, i) => (
      <col key={i} style={{ width: `${(w / P4_COLS.slice(0, n).reduce((s, x) => s + x, 0)) * 100}%` }} />
    ))}
  </colgroup>
)

function BoxValue({ v, hasPhoto }: { v: P4BoxValue; hasPhoto: boolean }) {
  if (v.kind === "photo") return <>{hasPhoto ? "Photo on file (printed with the ledger)" : v.text}</>
  if (v.kind === "amount") return <>{a(v.value as number | null)}</>
  if (v.kind === "rate") return <>{v.value === null || v.value === undefined ? "" : String(Number(Number(v.value).toFixed(2)))}</>
  return <>{v.text}</>
}
const isRight = (v: P4BoxValue) => v.kind === "amount" || v.kind === "rate"

function LedgerContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  // ?kind=reinvestment: the Reinvestment Deposit ledger (the server accepts reinvestment deposits only)
  const reinvestment = searchParams.get("kind") === "reinvestment"
  const branchInfo = useBranchInfo()

  const now = new Date()
  const [accountNo, setAccountNo] = useState(searchParams.get("account") ?? "")
  const [accountSearchOpen, setAccountSearchOpen] = useState(false)
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  const [data, setData] = useState<Proforma4Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  function validate(): string {
    if (!accountNo.trim()) return "Please enter the Deposit Account Number"
    if (!/^\d{1,16}$/.test(accountNo.trim())) return "Deposit Account Number must contain digits only"
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<Proforma4Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ account: accountNo.trim(), from: fromDate, to: toDate })
      if (reinvestment) qs.set("kind", "reinvestment")
      const res = await fetch(`/api/reports/deposits/proforma-4?${qs}`, { credentials: "include", cache: "no-store" })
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
      await outputProforma4({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma4Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma4FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const L = data?.ledger
  const I = L?.interest

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{reinvestment ? "Deposit Ledger – Reinvestment Deposit" : "Deposit Ledger"}</h1>
            <p className="text-sm text-muted-foreground">
              {reinvestment
                ? "Proforma 4 · passed transactions of one reinvestment (cumulative) deposit, with balances, liens, nominee and progressive interest"
                : "Proforma 4 · passed transactions of one term or recurring deposit, with balances, liens, nominee and progressive interest"}
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Only transactions passed in Verify Vouchers are shown; pending and rejected entries are left out. The opening balance is the
              principal at the end of the day before the From date.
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
                <Label htmlFor="p4-acc">Deposit Account Number</Label>
                <LensInput id="p4-acc" value={accountNo} inputMode="numeric" autoComplete="off" placeholder={reinvestment ? "Reinvestment deposit account number" : "Term / recurring deposit account number"} className="font-mono" onChange={(e) => setAccountNo(e.target.value)} onLensClick={() => setAccountSearchOpen(true)} lensLabel="Search deposit account" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p4-from">From Date</Label>
                <Input id="p4-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p4-to">To Date</Label>
                <Input id="p4-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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

        {data && L && I && (
          <Card>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.societyName}</div>
              <div className="text-sm font-semibold">{p4Title(data.account)}</div>
              <div className="pt-2 text-right text-xs">From Date : {dmy(data.from)}</div>
              <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                <span className="text-left font-semibold">Scheme :</span>
                <span className="font-semibold">{data.account.schemeName}</span>
                <span className="text-right">To : {dmy(data.to)}</span>
              </div>
              <div className="text-left text-xs text-muted-foreground">
                A/c No. <span className="font-mono">{data.account.accountNo}</span> · Membership No.{" "}
                <span className="font-mono">{data.account.membershipNo || "-"}</span> · Status {data.account.status}
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {!L.reconciled && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>The ledger does not reconcile</AlertTitle>
                  <AlertDescription>Closing balance differs from Opening + Deposited − Withdrawn. Please report this.</AlertDescription>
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

              {/* Particulars */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] table-fixed border-collapse">
                  {colgroup(7)}
                  <tbody>
                    {particularsRows(data.account).map(([l1, v1, l2, v2], i) => (
                      <tr key={i}>
                        <th className={pl}>{l1}</th>
                        <td className={`${pv} ${isRight(v1) ? "text-right tabular-nums" : ""}`}><BoxValue v={v1} hasPhoto={!!data.account.photoId} /></td>
                        <th className={pl}>{l2}</th>
                        <td colSpan={4} className={`${pv} ${isRight(v2) ? "text-right tabular-nums" : ""}`}><BoxValue v={v2} hasPhoto={!!data.account.photoId} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Particulars of lien */}
              <div className="space-y-1">
                <div className="text-xs font-semibold">PARTICULARS OF LIEN</div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] max-w-[60%] table-fixed border-collapse">
                    {colgroup(4)}
                    <thead>
                      <tr>{LIEN_HEADINGS.map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {data.account.liens.map((l) => (
                        <tr key={l.loanNo}>
                          <td className={`${td} text-right font-mono`}>{l.loanNo}</td>
                          <td className={td}>{l.sanctionDate ? dmy(l.sanctionDate) : ""}</td>
                          <td className={td}>{l.releaseDate ? dmy(l.releaseDate) : ""}</td>
                          <td className={td}>{l.initials}</td>
                        </tr>
                      ))}
                      {data.account.liens.length === 0 && (
                        <tr><td colSpan={4} className={`${td} text-center text-muted-foreground`}>No lien recorded against this deposit.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Nominee */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] table-fixed border-collapse">
                  {colgroup(7)}
                  <tbody>
                    {nomineeRows(data.account).map(([l, v]) => (
                      <tr key={l}>
                        <th colSpan={3} className={pl}>{l}</th>
                        <td colSpan={4} className={pv}>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Transactions */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] table-fixed border-collapse">
                  {colgroup(6)}
                  <thead>
                    <tr>
                      <th rowSpan={3} className={th}>DATE</th>
                      <th rowSpan={3} className={th}>PARTICULARS/<br />Instalment</th>
                      <th colSpan={2} className={th}>AMOUNT</th>
                      <th className={th}>BALANCE</th>
                      <th rowSpan={3} className={th}>Initials of authorized person/s</th>
                    </tr>
                    <tr>
                      <th className={th}>DEPOSITED</th>
                      <th className={th}>WITHDRAWN</th>
                      <th rowSpan={2} className={th}>Rs. P.</th>
                    </tr>
                    <tr>
                      <th className={th}>Rs. P.</th>
                      <th className={th}>Rs. P.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {L.lines.map((l, i) => (
                      <tr key={i} className={l.kind === "opening" ? "bg-slate-50/60" : undefined}>
                        <td className={`${td} whitespace-nowrap`}>{dmy(l.date)}</td>
                        <td className={td}>{l.particulars}</td>
                        <td className={tdR}>{a(l.deposited)}</td>
                        <td className={tdR}>{a(l.withdrawn)}</td>
                        <td className={tdR}>{a(l.balance)}</td>
                        <td className={td}>{l.initials}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold">
                      <td className={td} />
                      <td className={td}>Total</td>
                      <td className={tdR}>{a(L.totalDeposited)}</td>
                      <td className={tdR}>{a(L.totalWithdrawn)}</td>
                      <td className={td} />
                      <td className={td} />
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Interest payment / accrual */}
              <div className="space-y-1">
                <div className="text-xs font-semibold">INTEREST PAYMENT / ACCRUAL</div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] table-fixed border-collapse">
                    {colgroup(7)}
                    <thead>
                      <tr>
                        <th rowSpan={2} className={th}>Date of Payment</th>
                        <th colSpan={2} className={th}>Period</th>
                        <th className={th}>Product</th>
                        <th className={th}>Interest</th>
                        <th rowSpan={2} className={th}>Progressive total</th>
                        <th rowSpan={2} className={th}>Initials of authorised person/s</th>
                      </tr>
                      <tr>
                        <th className={th}>From</th>
                        <th className={th}>To</th>
                        <th className={th}>Rs. P.</th>
                        <th className={th}>Rs. P.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {I.rows.map((r, i) => (
                        <tr key={i}>
                          <td className={`${td} whitespace-nowrap`}>{dmy(r.paymentDate)}</td>
                          <td className={`${td} whitespace-nowrap`}>{dmy(r.from)}</td>
                          <td className={`${td} whitespace-nowrap`}>{dmy(r.to)}</td>
                          <td className={tdR}>{a(r.product)}</td>
                          <td className={tdR}>{a(r.interest)}</td>
                          <td className={tdR}>{a(r.progressive)}</td>
                          <td className={td}>{r.initials}</td>
                        </tr>
                      ))}
                      {I.rows.length === 0 && (
                        <tr><td colSpan={7} className={`${td} text-center italic text-muted-foreground`}>No interest accrual is recorded for this period.</td></tr>
                      )}
                      <tr className="font-semibold">
                        <td className={td}>Total</td>
                        <td className={td} />
                        <td className={td} />
                        <td className={tdR}>{a(I.totalProduct)}</td>
                        <td className={tdR}>{a(I.totalInterest)}</td>
                        <td className={td} />
                        <td className={td} />
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Summary */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] table-fixed border-collapse">
                  <tbody>
                    <tr>{summaryItems(data).map(([l]) => <th key={l} className={th}>{l}</th>)}</tr>
                    <tr>{summaryItems(data).map(([l, v]) => <td key={l} className={tdR}>{a(v)}</td>)}</tr>
                  </tbody>
                </table>
              </div>

              {L.payouts.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold">Interest paid out in this period (reduces interest due, not the principal)</div>
                  <table className="w-full max-w-xl table-fixed border-collapse">
                    <thead>
                      <tr><th className={th}>Date</th><th className={th}>Amount Rs. P.</th><th className={th}>Initials</th></tr>
                    </thead>
                    <tbody>
                      {L.payouts.map((p, i) => (
                        <tr key={i}>
                          <td className={td}>{dmy(p.date)}</td>
                          <td className={tdR}>{a(p.amount)}</td>
                          <td className={td}>{p.initials}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {L.txnCount === 0 && (
                <p className="text-xs text-muted-foreground">No passed transactions in this period; the balance is carried forward unchanged.</p>
              )}
              <p className="text-xs text-muted-foreground">
                Progressive interest is the interest accrued by Day End (principal × rate ÷ 36500 a day), grouped by month; it is not
                added to the balance. Joint holders, payment instructions (E or S / F or S), guardian and the deposit receipt number are
                not recorded in the application, so those items are blank.
              </p>
            </CardContent>
          </Card>
        )}
      </main>
      {/* Select only fills the account number, the same as typing it */}
      <DepositAccountLookupDialog
        open={accountSearchOpen}
        onOpenChange={setAccountSearchOpen}
        typedAccountNo={accountNo}
        onSelect={(row) => setAccountNo(String(row.account_number))}
      />
    </DashboardWrapper>
  )
}

export default function DepositLedgerPage() {
  return (
    <Suspense>
      <LedgerContent />
    </Suspense>
  )
}
