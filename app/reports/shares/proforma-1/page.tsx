"use client"

import { Fragment, Suspense, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Eye, FileDown, FileSpreadsheet, Loader2, Printer, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LensInput } from "@/components/lens-input"
import { MemberLookupDialog } from "@/components/lookups/member-lookup"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import { PROFORMA1_TITLE, amt, cnt, dmy, proforma1FileTitle, type Proforma1Data } from "@/lib/print/proforma-1"
import { outputProforma1 } from "@/lib/print/print-proforma-1"
import { buildProforma1Workbook } from "@/lib/reports/proforma-1-excel"
import type { P1Qty } from "@/lib/reports/proforma-1"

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

// Same column layout as the printed ledger; figures right-aligned, amounts in Indian format
const th = "border border-slate-400 bg-slate-50 px-1 py-1 text-center text-[11px] font-semibold align-middle"
const td = "border border-slate-300 px-1 py-0.5 text-[11px] align-top"
const tdR = `${td} text-right font-mono whitespace-nowrap`

function QtyCells({ q, bold = false, zero = false }: { q: P1Qty | null; bold?: boolean; zero?: boolean }) {
  const cls = bold ? `${tdR} font-semibold` : tdR
  if (!q && !zero) return (<><td className={td} /><td className={td} /></>)
  return (
    <>
      <td className={cls}>{cnt(q?.count ?? 0)}</td>
      <td className={cls}>{amt(q?.value ?? 0)}</td>
    </>
  )
}
const Blank2 = () => (<><td className={td} /><td className={td} /></>)

function LedgerTable({ data }: { data: Proforma1Data }) {
  const single = (h: string) => <th rowSpan={2} className={th}>{h}</th>
  const group = (h: string) => <th colSpan={2} className={th}>{h}</th>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1500px] border-collapse">
        <thead>
          <tr>
            {single("Date")}{single("Particulars")}{single("No. & Date of Board Resolution")}{single("Day Book Folio No.")}
            {group("Shares Allotted")}{single("Share Certificate Nos.")}{single("Distinctive Nos. of Shares Allotted")}
            {group("Shares Redeemed")}{single("Share Certificate Nos.")}{single("Distinctive Nos. of Shares Redeemed")}
            {group("Balance Shares")}{single("Share Certificate Nos.")}{single("Distinctive Nos. of Shares")}
            {single("No. of Days")}{single("Products")}{single("Initials")}
          </tr>
          <tr>
            {[0, 1, 2].map((i) => (
              <Fragment key={i}>
                <th className={th}>No.</th>
                <th className={th}>Value</th>
              </Fragment>
            ))}
          </tr>
          <tr>
            {Array.from({ length: 19 }, (_, i) => <th key={i} className={th}>{i + 1}</th>)}
          </tr>
        </thead>
        <tbody>
          {data.members.map((m) => (
            <Fragment key={m.membershipNo}>
              <tr className="border-t-2 border-slate-500">
                <td colSpan={4} className={`${td} font-semibold`}>Membership No.</td>
                <td colSpan={6} className={`${td} text-right`}>{m.membershipNo}</td>
                <td colSpan={2} className={`${td} font-semibold`}>Name:</td>
                <td colSpan={7} className={td}>{m.name || "—"}</td>
              </tr>
              {m.rows.map((r) => (
                <tr key={r.id} className="hover:bg-muted/30">
                  <td className={`${td} whitespace-nowrap`}>{dmy(r.date)}</td>
                  <td className={td}>{r.particulars}</td>
                  <td className={td}>{r.boardResolution}</td>
                  <td className={td}>{r.dayBookFolio}</td>
                  <QtyCells q={r.allotted} /><Blank2 />
                  <QtyCells q={r.redeemed} /><Blank2 />
                  <QtyCells q={r.balance} zero /><Blank2 />
                  <td className={tdR}>{r.days}</td>
                  <td className={tdR}>{amt(r.products)}</td>
                  <td className={td}>{r.initials}</td>
                </tr>
              ))}
              <tr>
                <td className={td} />
                <td className={`${td} font-semibold`}>Total</td>
                <td className={td} /><td className={td} />
                <QtyCells q={m.allotted} bold zero /><Blank2 />
                <QtyCells q={m.redeemed} bold zero /><Blank2 />
                <QtyCells q={m.balance} bold zero /><Blank2 />
                <td className={td} />
                <td className={`${tdR} font-semibold`}>{amt(m.products)}</td>
                <td className={td} />
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function GrandTotal({ data }: { data: Proforma1Data }) {
  const t = data.total
  const row = (label: string, q: P1Qty, bold = false) => (
    <tr className={bold ? "font-semibold" : ""}>
      <td className={td}>{label}</td>
      <td className={tdR}>{cnt(q.count)}</td>
      <td className={tdR}>{amt(q.value)}</td>
    </tr>
  )
  return (
    <div className="max-w-lg">
      <table className="w-full border-collapse">
        <thead>
          <tr><th colSpan={3} className={`${th} text-left`}>Grand Total – All Members ({t.members} {t.members === 1 ? "member" : "members"})</th></tr>
          <tr><th className={th}>Particulars</th><th className={th}>Share Count</th><th className={th}>Share Value</th></tr>
        </thead>
        <tbody>
          {row("Total Shares Allotted", t.allotted)}
          {row("Total Shares Redeemed", t.redeemed)}
          {row("Total Share Balance", t.balance, true)}
        </tbody>
      </table>
    </div>
  )
}

function Proforma1Content() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const now = new Date()
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  // Optional: the ledger of this one member (blank = every member)
  const [membershipNo, setMembershipNo] = useState("")
  const [memberSearchOpen, setMemberSearchOpen] = useState(false)
  const [data, setData] = useState<Proforma1Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<Proforma1Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ from: fromDate, to: toDate })
      if (membershipNo.trim()) qs.set("member", membershipNo.trim())
      const res = await fetch(`/api/reports/shares/proforma-1?${qs}`, { credentials: "include", cache: "no-store" })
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

  // Exports always use the figures for the filters on screen (reloaded if the filters changed)
  const current = () =>
    data && data.from === fromDate && data.to === toDate && (data.membershipNo || "") === membershipNo.trim() ? Promise.resolve(data) : load()

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputProforma1({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma1Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma1FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Share Capital Ledger</h1>
            <p className="text-sm text-muted-foreground">Proforma 1 · member-wise shares allotted, redeemed and balance</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Approved share deposits and withdrawals only; members who held shares during the period, each with their ledger up to the To Date.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-4">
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
                <Label htmlFor="p1-member">Membership No</Label>
                <LensInput
                  id="p1-member"
                  placeholder="All members (optional)"
                  value={membershipNo}
                  onChange={(e) => setMembershipNo(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") load() }}
                  autoComplete="off"
                  onLensClick={() => setMemberSearchOpen(true)}
                  lensLabel="Search member"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p1-from">From Date</Label>
                <Input id="p1-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p1-to">To Date</Label>
                <Input id="p1-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => load()} disabled={loading || !!busy} className="gap-2">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                Generate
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
                Download PDF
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
              <div className="text-sm font-semibold">{PROFORMA1_TITLE}</div>
              <div className="pt-2 text-right text-xs">
                <div>From Date : {dmy(data.from)}</div>
                <div>To : {dmy(data.to)}</div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {!data.faceValue && (
                <Alert>
                  <AlertDescription>
                    Share counts are not shown: the share face value is not configured for this branch (Settings › Configurations › Shares).
                  </AlertDescription>
                </Alert>
              )}
              {data.members.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {data.membershipNo
                    ? `Membership No ${data.membershipNo} has no approved share transactions up to the To Date.`
                    : "No member held shares during this period."}
                </p>
              ) : (
                <LedgerTable data={data} />
              )}
              <GrandTotal data={data} />
            </CardContent>
          </Card>
        )}
      </main>
      <MemberLookupDialog
        open={memberSearchOpen}
        onOpenChange={setMemberSearchOpen}
        typedMembershipNo={membershipNo}
        onSelect={(m) => {
          setMembershipNo(String(m.membership_no).trim())
          setMemberSearchOpen(false)
        }}
      />
    </DashboardWrapper>
  )
}

export default function Proforma1Page() {
  return (
    <Suspense>
      <Proforma1Content />
    </Suspense>
  )
}
