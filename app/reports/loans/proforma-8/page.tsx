"use client"

import { Suspense, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, ArrowLeft, Eye, FileDown, FileSpreadsheet, Info, Loader2, Printer, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LensInput } from "@/components/lens-input"
import { MemberLookupDialog } from "@/components/lookups/member-lookup"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import { P8_LABELS, P8_LEDGER_NUMBERS, P8_NIL, P8_NONE, P8_TITLE, amt, dmy, gsrEntryText, proforma8FileTitle, rate, wt, type Proforma8Data } from "@/lib/print/proforma-8"
import { outputProforma8 } from "@/lib/print/print-proforma-8"
import { buildProforma8Workbook } from "@/lib/reports/proforma-8-excel"
import { P8_NOT_RECORDED, depositTypeLabel, type P8Loan } from "@/lib/reports/proforma-8"

type Scheme = { schemeId: number; schemeName: string; loanType: string; scope: "ST" | "GOLD" }
type Loan = { loanNo: string; membershipNo: string; name: string; schemeName: string }
type ReportData = Proforma8Data & { skipped: number }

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
const tdL = `${td} font-semibold bg-slate-50`
const tdR = `${td} text-right tabular-nums whitespace-nowrap`
const ALL = "ALL"
const val = (v: number | null | undefined) => (v === null || v === undefined ? "" : amt(v))
const day = (v: string | null | undefined) => (v ? dmy(v) : "")
const missing = <span className="text-muted-foreground">Not recorded</span>

function LoanView({ l }: { l: P8Loan }) {
  const p = l.particulars
  const L = P8_LABELS
  const g = l.gold
  const kv: Array<[string, string, string, string]> = [
    [L.mNo, p.membershipNo, L.loanNo, p.loanNo],
    [L.name, p.name, L.sanctioned, val(p.sanctionedAmount)],
    [L.share, val(p.shareCapital), L.category, p.borrowerCategory],
    [L.maxBorrowing, val(p.maxBorrowingPower), L.sanctionDate, day(p.sanctionDate)],
    [L.rate, rate(p.interestRate), L.dueDate, day(p.dueDate)],
    ...l.deposits.map((x): [string, string, string, string] => [L.depType, `${depositTypeLabel(x.type)}${x.accountNo ? ` (${x.accountNo})` : ""} · ${val(x.amount)}`, L.depDue, `${day(x.maturityDate)}${x.interestRate !== null ? ` · ${rate(x.interestRate)}%` : ""}`]),
  ]
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold">Loan No. {l.loanNo} – {p.name}</span>
        <span className="text-xs text-muted-foreground">{l.schemeName} ({l.scope === "GOLD" ? "Jewel Loan" : "Short Term"})</span>
      </div>
      {l.notes.length > 0 && (
        <Alert variant={l.ledger.reconciled ? "default" : "destructive"}>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{l.ledger.reconciled ? "About this ledger" : "This ledger does not reconcile"}</AlertTitle>
          <AlertDescription><ul className="list-disc space-y-1 pl-4">{l.notes.map((n) => <li key={n}>{n}</li>)}</ul></AlertDescription>
        </Alert>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] table-fixed border-collapse">
          <tbody>
            {kv.map(([a, b, c, d], i) => (
              <tr key={i}>
                <td className={tdL}>{a}</td>
                <td className={td}>{b || missing}</td>
                <td className={tdL}>{c}</td>
                <td className={td}>{d || missing}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {g && (
        <div className="grid gap-3 lg:grid-cols-[1fr_2fr]">
          <table className="w-full table-fixed border-collapse">
            <thead><tr><th className={th}>Sl. No.</th><th className={`${th} w-1/2`}>Particulars</th><th className={th}>Nos.</th></tr></thead>
            <tbody>
              {g.lines.map((x) => <tr key={x.sno}><td className={tdR}>{x.sno}</td><td className={td}>{x.particulars}</td><td className={tdR}>{x.nos}</td></tr>)}
              <tr className="font-semibold"><td className={td} /><td className={td}>{L.totalItems}</td><td className={tdR}>{g.totalItems}</td></tr>
            </tbody>
          </table>
          <div className="grid content-start gap-2 text-xs sm:grid-cols-2">
            <div className="rounded border p-2">Bags (Gold Stock Register): <b>{g.bags}</b> · {gsrEntryText(l)}</div>
            <div className="rounded border p-2">Gross / Net weight: <b>{wt(g.gross)} / {wt(g.net) || "–"} gms</b> · Value <b>{val(g.value) || "–"}</b></div>
            <div className="rounded border p-2">{L.goldSafe}: <b>{day(g.lodged) || "not lodged by the To Date"}</b></div>
            <div className="rounded border p-2">Released: <b>{day(g.released) || "still in the safe on the To Date"}</b></div>
            <div className="rounded border p-2 sm:col-span-2">Verified by: {g.verifiedBy.length ? g.verifiedBy.map((v) => `${v.name} (Appraiser)${v.date ? `, ${dmy(v.date)}` : ""}`).join("; ") : missing}</div>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px] table-fixed border-collapse">
          <thead>
            <tr>
              {["Date", "Particulars", "Debit", "Credit", "Balance", "No. of days", "Initials", "Products"].map((h) => <th key={h} rowSpan={2} className={th}>{h}</th>)}
              <th colSpan={2} className={th}>Interest</th>
              <th rowSpan={2} className={th}>Initials</th>
            </tr>
            <tr><th className={th}>Due</th><th className={th}>Recd</th></tr>
            <tr>{P8_LEDGER_NUMBERS.map((n, i) => <th key={i} className={th}>{n}</th>)}</tr>
          </thead>
          <tbody>
            {l.ledger.rows.length === 0 && <tr><td className={td} /><td colSpan={10} className={`${td} italic text-muted-foreground`}>{P8_NIL}</td></tr>}
            {l.ledger.rows.map((r, i) => (
              <tr key={i} className={r.kind === "OPENING" ? "italic" : ""}>
                <td className={td}>{dmy(r.date)}</td>
                <td className={td}>{r.particulars}</td>
                <td className={tdR}>{val(r.debit)}</td>
                <td className={tdR}>{val(r.credit)}</td>
                <td className={tdR}>{amt(r.balance)}</td>
                <td className={tdR}>{r.days ?? ""}</td>
                <td className={td}>{r.initials}</td>
                <td className={tdR}>{val(r.products)}</td>
                <td className={tdR}>{val(r.interestDue)}</td>
                <td className={tdR}>{val(r.interestRecd)}</td>
                <td className={td}>{r.interestInitials}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className={td} />
              <td className={td}>Total</td>
              <td className={tdR}>{amt(l.ledger.totals.debit)}</td>
              <td className={tdR}>{amt(l.ledger.totals.credit)}</td>
              <td className={td} />
              <td className={td} />
              <td className={td} />
              <td className={tdR}>{amt(l.ledger.totals.products)}</td>
              <td className={tdR}>{amt(l.ledger.totals.interestDue)}</td>
              <td className={tdR}>{amt(l.ledger.totals.interestRecd)}</td>
              <td className={td} />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="text-xs text-muted-foreground">
        Opening balance {amt(l.ledger.opening)} · Closing balance {amt(l.ledger.closing)}
        {l.ledger.excluded.length > 0 && (
          <> · Left out: {l.ledger.excluded.map((e) => `${e.type.toLowerCase()} of ${amt(e.amount)} on ${dmy(e.date)} (${e.reason === "NO_VOUCHER" ? "no voucher" : e.reason.toLowerCase()})`).join("; ")}</>
        )}
      </div>
    </div>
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
  const [loan, setLoan] = useState(ALL)
  // Optional: one member's loans (blank = every member). The loan list follows it after a short pause in typing.
  const [membershipNo, setMembershipNo] = useState("")
  const [memberKey, setMemberKey] = useState("")
  const [memberSearchOpen, setMemberSearchOpen] = useState(false)
  const [loansLoading, setLoansLoading] = useState(false)
  const [schemes, setSchemes] = useState<Scheme[]>([])
  const [loans, setLoans] = useState<Loan[]>([])
  const [data, setData] = useState<ReportData | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")
  const [loadedQuery, setLoadedQuery] = useState("")

  useEffect(() => {
    fetch("/api/reports/loans/proforma-8?list=schemes", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setSchemes(Array.isArray(j.schemes) ? j.schemes : []))
      .catch(() => setSchemes([]))
  }, [])

  useEffect(() => {
    const v = membershipNo.trim()
    if (v === memberKey) return
    const t = setTimeout(() => setMemberKey(v), 400)
    return () => clearTimeout(t)
  }, [membershipNo, memberKey])

  useEffect(() => {
    let stale = false
    setLoan(ALL)
    setLoansLoading(true)
    const qs = new URLSearchParams({ list: "loans", scheme })
    if (memberKey) qs.set("member", memberKey)
    fetch(`/api/reports/loans/proforma-8?${qs}`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (stale) return
        const list: Loan[] = Array.isArray(j.loans) ? j.loans : []
        setLoans(list)
        // A member with a single loan: select it
        if (memberKey && list.length === 1) setLoan(list[0].loanNo)
      })
      .catch(() => { if (!stale) setLoans([]) })
      .finally(() => { if (!stale) setLoansLoading(false) })
    return () => { stale = true }
  }, [scheme, memberKey])

  const memberName = memberKey ? loans.find((l) => l.name)?.name ?? "" : ""

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    if (membershipNo.trim() !== memberKey) return "Please wait – the member's loans are being loaded"
    return ""
  }

  const query = () => {
    const qs = new URLSearchParams({ from: fromDate, to: toDate, scheme })
    if (memberKey) qs.set("member", memberKey)
    if (loan !== ALL) qs.set("loan", loan)
    return qs.toString()
  }

  async function load(): Promise<ReportData | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const q = query()
      const res = await fetch(`/api/reports/loans/proforma-8?${q}`, { credentials: "include", cache: "no-store" })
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
      await outputProforma8({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma8Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma8FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const S = data?.summary

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Short Term Loan Ledger</h1>
            <p className="text-sm text-muted-foreground">Proforma 8 · particulars, securities, disbursements, recoveries, balances and interest of short term and jewel loans</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Short Term and Jewel (Gold) loans follow the loan type of the scheme. Only transactions whose voucher has been passed in Verify Vouchers are in
              the ledger; balances are worked out from them. Gold bags are those of the Gold Stock Register.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form className="grid gap-4 md:grid-cols-3 xl:grid-cols-4" onSubmit={(e) => { e.preventDefault(); load() }}>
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
                    <SelectItem value={ALL}>All Short Term and Jewel loan schemes</SelectItem>
                    <SelectItem value="ST">Short Term loan schemes</SelectItem>
                    <SelectItem value="GOLD">Jewel (Gold) loan schemes</SelectItem>
                    {schemes.map((s) => <SelectItem key={s.schemeId} value={String(s.schemeId)}>{s.schemeName} ({s.loanType})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p8-member">Membership No</Label>
                <LensInput
                  id="p8-member"
                  placeholder="All members (optional)"
                  value={membershipNo}
                  onChange={(e) => setMembershipNo(e.target.value)}
                  autoComplete="off"
                  onLensClick={() => setMemberSearchOpen(true)}
                  lensLabel="Search member"
                />
                {memberKey && !loansLoading && (
                  <p className={`text-xs ${loans.length ? "text-muted-foreground" : "text-destructive"}`}>
                    {loans.length
                      ? `${memberName ? `${memberName} · ` : ""}${loans.length} loan${loans.length === 1 ? "" : "s"}`
                      : "No Short Term or Jewel loan for this member in the selected scheme(s)"}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p8-loan">Loan</Label>
                <Select value={loan} onValueChange={setLoan} disabled={loansLoading}>
                  <SelectTrigger id="p8-loan"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{memberKey ? "All loans of the member" : "All loans of the scheme(s)"}</SelectItem>
                    {loans.map((l) => (
                      <SelectItem key={l.loanNo} value={l.loanNo}>
                        {l.loanNo} – {memberKey ? l.schemeName : l.name || l.membershipNo}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p8-from">From Date</Label>
                <Input id="p8-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p8-to">To Date</Label>
                <Input id="p8-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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

        {data && S && (
          <Card>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.societyName}</div>
              <div className="text-sm font-semibold">{P8_TITLE}</div>
              <div className="pt-2 text-right text-xs">From Date : {dmy(data.from)}</div>
              <div className="grid grid-cols-[1fr_2fr_1fr] items-baseline text-xs">
                <span className="text-left font-semibold">Scheme :</span>
                <span className="font-semibold">{data.loans.length === 1 ? data.loans[0].schemeName : data.schemeName}</span>
                <span className="text-right">To : {dmy(data.to)}</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <Alert>
                <Info className="h-4 w-4" />
                <AlertDescription className="text-xs">{P8_NOT_RECORDED}</AlertDescription>
              </Alert>
              {data.loans.length === 0 && <Alert><AlertDescription>{P8_NONE}</AlertDescription></Alert>}
              {data.loans.map((l) => <LoanView key={l.loanNo} l={l} />)}

              {data.loans.length > 0 && (
                <div className="grid gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded border p-2">Loans: <b>{S.loans}</b>{data.skipped > 0 && <> ({data.skipped} without activity not shown)</>}</div>
                  <div className="rounded border p-2">Total Debit: <b>{amt(S.debit)}</b></div>
                  <div className="rounded border p-2">Total Credit: <b>{amt(S.credit)}</b></div>
                  <div className="rounded border p-2">Closing Balance: <b>{amt(S.closing)}</b></div>
                  <div className="rounded border p-2">Total Interest Due: <b>{amt(S.interestDue)}</b></div>
                  <div className="rounded border p-2">Total Interest Received: <b>{amt(S.interestRecd)}</b></div>
                  <div className="rounded border p-2">Gold: <b>{S.goldBags}</b> bag(s), <b>{S.goldItems}</b> item(s)</div>
                  <div className="rounded border p-2">Gold weight (gross / net): <b>{wt(S.goldGross)} / {wt(S.goldNet)} gms</b></div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </main>
      <MemberLookupDialog
        open={memberSearchOpen}
        onOpenChange={setMemberSearchOpen}
        typedMembershipNo={membershipNo}
        onSelect={(m) => {
          const no = String(m.membership_no).trim()
          setMembershipNo(no)
          setMemberKey(no)
          setMemberSearchOpen(false)
        }}
      />
    </DashboardWrapper>
  )
}

export default function Proforma8Page() {
  return (
    <Suspense>
      <LedgerContent />
    </Suspense>
  )
}
