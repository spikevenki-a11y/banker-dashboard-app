"use client"

import { Suspense, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, FileDown, FileSpreadsheet, Loader2, Printer, Search } from "lucide-react"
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
import { HISTORY_HEADINGS, MACHINERY_ITEMS, PROFORMA2_TITLE, amt, cardRows, dmy, proforma2FileTitle, proforma2PeriodLines, type Proforma2Data } from "@/lib/print/proforma-2"
import { outputProforma2 } from "@/lib/print/print-proforma-2"
import { buildProforma2Workbook } from "@/lib/reports/proforma-2-excel"
import type { P2Member } from "@/lib/reports/proforma-2"

const PER_PAGE = 20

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

const th = "border border-slate-400 bg-slate-50 px-2 py-1 text-left text-xs font-semibold align-top"
const thC = "border border-slate-400 bg-slate-50 px-2 py-1 text-center text-xs font-semibold align-middle"
const td = "border border-slate-300 px-2 py-1 text-xs align-top"
const tdR = `${td} text-right font-mono whitespace-nowrap`

/** One member as on the printed register (same items, same order). */
function MemberCard({ m }: { m: P2Member }) {
  const money = (n: number | null) => (n === null ? "" : amt(n))
  return (
    <div className="space-y-4 rounded-md border p-4">
      <table className="w-full table-fixed border-collapse">
        <colgroup><col className="w-[16%]" /><col className="w-[21%]" /><col className="w-[16%]" /><col /></colgroup>
        <tbody>
          {cardRows(m).map(([l1, v1, l2, v2], i) => (
            <tr key={i}>
              <th className={th}>{l1}</th>
              <td className={i === 0 ? tdR : td}>{v1}</td>
              <th className={th}>{l2}</th>
              <td className={i === 5 ? tdR : td}>{i === 0 ? (m.photoId ? "Photo on file (printed on the register)" : "(Affix Photo)") : v2}</td>
            </tr>
          ))}
          <tr>
            <th className={th}>Land owned / cultivated by Member:</th>
            <td className={td} />
            <td colSpan={2} />
          </tr>
        </tbody>
      </table>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-1 text-xs font-semibold">House(s) owned by Member</div>
          <table className="w-full border-collapse">
            <thead><tr>{["No.", "Address", "Built up area", "Value"].map((h) => <th key={h} className={thC}>{h}</th>)}</tr></thead>
            <tbody>{[0, 1].map((k) => <tr key={k}>{[0, 1, 2, 3].map((c) => <td key={c} className={`${td} h-6`} />)}</tr>)}</tbody>
          </table>
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold">Details of farm machinery owned</div>
          <table className="w-full border-collapse">
            <thead><tr>{["Item", "No.", "Value"].map((h) => <th key={h} className={thC}>{h}</th>)}</tr></thead>
            <tbody>
              {MACHINERY_ITEMS.map((x) => (
                <tr key={x.item}><td className={`${td} ${x.heading ? "font-semibold" : ""}`}>{x.item}</td><td className={td} /><td className={td} /></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <div className="mb-1 text-xs font-semibold">Particulars of Share Capital, Borrowings, etc</div>
        <table className="w-full border-collapse">
          <thead><tr>{HISTORY_HEADINGS.map((h) => <th key={h} className={thC}>{h}</th>)}</tr></thead>
          <tbody>
            {m.history.length === 0 ? (
              <tr><td colSpan={6} className={`${td} text-center text-muted-foreground`}>No share capital, borrowings or deposits up to the To Date</td></tr>
            ) : (
              m.history.map((r) => (
                <tr key={r.date}>
                  <td className={`${td} whitespace-nowrap`}>{dmy(r.date)}</td>
                  <td className={tdR}>{money(r.shareCapital)}</td>
                  <td className={tdR}>{money(r.borrowed)}</td>
                  <td className={tdR}>{money(r.deposits)}</td>
                  <td className={td}>{r.remarks}</td>
                  <td className={td}>{r.initials}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Proforma2Content() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const now = new Date()
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  // Optional: the register for this one member (blank = every member registered in the period)
  const [membershipNo, setMembershipNo] = useState("")
  const [memberSearchOpen, setMemberSearchOpen] = useState(false)
  const singleMemberNo = membershipNo.trim()
  const [data, setData] = useState<Proforma2Data | null>(null)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  function validate(): string {
    if (singleMemberNo) {
      if (!/^[A-Za-z0-9/-]{1,30}$/.test(singleMemberNo)) return "Please enter a valid Membership No"
      return toDate ? "" : "Please select the To Date"
    }
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<Proforma2Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams(singleMemberNo ? { membership_no: singleMemberNo, to: toDate } : { from: fromDate, to: toDate })
      const res = await fetch(`/api/reports/members/proforma-2?${qs}`, { credentials: "include", cache: "no-store" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to load report")
      setData(json)
      setPage(0)
      return json
    } catch (e) {
      setData(null)
      setError(e instanceof Error ? e.message : "Failed to load report")
      return null
    } finally {
      setLoading(false)
    }
  }

  // Exports always use the records for the filters on screen (reloaded if the filters changed)
  const sameFilters = (d: Proforma2Data) =>
    (d.membershipNo || "") === singleMemberNo && d.to === toDate && (!!singleMemberNo || d.from === fromDate)
  const current = () => (data && sameFilters(data) ? Promise.resolve(data) : load())

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputProforma2({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma2Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma2FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.members.length / PER_PAGE)) : 1
  const shown = data ? data.members.slice(page * PER_PAGE, (page + 1) * PER_PAGE) : []

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Membership Register</h1>
            <p className="text-sm text-muted-foreground">Proforma 2 · particulars of every member registered in the period, or of one member</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>
              Memberships registered (joined) between the From and To dates, whatever their status now; share capital, borrowings and deposits up to the To Date.
              Enter a Membership No to get the register for that member only (any join date).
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
                <Label htmlFor="p2-member">Membership No</Label>
                <LensInput
                  id="p2-member"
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
                <Label htmlFor="p2-from">From Date</Label>
                <Input
                  id="p2-from"
                  type="date"
                  value={fromDate}
                  max={toDate || undefined}
                  disabled={!!singleMemberNo}
                  title={singleMemberNo ? "Not used for a single member" : undefined}
                  onChange={(e) => setFromDate(e.target.value)}
                />
                {singleMemberNo && <p className="text-xs text-muted-foreground">Not used for a single member.</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p2-to">To Date</Label>
                <Input id="p2-to" type="date" value={toDate} min={singleMemberNo ? undefined : fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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
              <div className="text-sm font-semibold">{PROFORMA2_TITLE}</div>
              <div className="pt-2 text-right text-xs">
                {proforma2PeriodLines(data).map((l) => <div key={l}>{l}</div>)}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {!data.membershipNo && (
                <p className={`text-sm ${data.members.length === data.registeredCount ? "text-muted-foreground" : "text-destructive"}`}>
                  {data.members.length} {data.members.length === 1 ? "member" : "members"} in the register · {data.registeredCount} memberships registered in the period
                </p>
              )}
              {data.members.length === 0 ? (
                <p className="text-sm text-muted-foreground">No memberships were registered in this period.</p>
              ) : (
                <>
                  {shown.map((m) => <MemberCard key={m.membershipNo} m={m} />)}
                  {pages > 1 && (
                    <div className="flex items-center justify-end gap-2 text-sm">
                      <Button variant="outline" size="icon" className="h-8 w-8" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous members">
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span>Members {page * PER_PAGE + 1}–{Math.min((page + 1) * PER_PAGE, data.members.length)} of {data.members.length}</span>
                      <Button variant="outline" size="icon" className="h-8 w-8" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next members">
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </>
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
          setMembershipNo(String(m.membership_no))
          setMemberSearchOpen(false)
        }}
      />
    </DashboardWrapper>
  )
}

export default function Proforma2Page() {
  return (
    <Suspense>
      <Proforma2Content />
    </Suspense>
  )
}
