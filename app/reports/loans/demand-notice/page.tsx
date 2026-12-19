"use client"

// Reports → Loan Reports → Loan Demand Notice
// Pick the notice (First / Second / Auction) and its date, find a member, tick the loans
// to include and generate the notice in the society's format (lib/print/loan-demand-notice).
// Amounts are the Loan Collection dues as on the notice date, from
// /api/reports/loans/demand-notice (branch-scoped). Read-only: nothing is posted or saved.

import { useState } from "react"
import { useRouter } from "next/navigation"
import { formatDate } from "@/lib/date-format"
import { formatCurrency as fmt } from "@/lib/number-format"
import { popup } from "@/lib/popup"
import {
  buildDemandNoticeHtml,
  demandNoticeTotal,
  DEMAND_NOTICE_TYPES,
  type DemandNoticeType,
} from "@/lib/print/loan-demand-notice"
import { printHtml } from "@/lib/print/print-html"
import { downloadHtmlAsPdf } from "@/lib/print/html-to-pdf"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { MemberSearchDialog, type MemberSearchResult } from "@/components/member-search-dialog"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ArrowLeft, FileDown, FileText, Loader2, Printer, Search, Users } from "lucide-react"
import { reportBackHref } from "../../_components/report-origin"

type NoticeLoan = {
  loan_application_id: string
  loan_account_no: string | null
  scheme_name: string | null
  status: string
  available: boolean
  reason?: string
  loan_date?: string | null
  due_date?: string
  overdue_days?: number
  principal?: number
  interest?: number
  penal_interest?: number
  sureties?: string[]
  /** Another branch has a loan with this number; the schedule may not be this loan's */
  shared_loan_no?: boolean
}

type NoticeData = {
  as_of: string
  business_date: string
  branch_name: string
  member: { membership_no: string; name: string; ledger_folio_no: string }
  loans: NoticeLoan[]
}

const AMOUNT_RE = /^\d{0,10}(\.\d{0,2})?$/

export default function LoanDemandNoticePage() {
  const router = useRouter()

  const [noticeType, setNoticeType] = useState<DemandNoticeType>("FIRST")
  const [noticeDate, setNoticeDate] = useState("") // empty until the business date is known
  const [payWithinDays, setPayWithinDays] = useState("")

  const [membershipNo, setMembershipNo] = useState("")
  const [searchOpen, setSearchOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [data, setData] = useState<NoticeData | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [otherExpenses, setOtherExpenses] = useState<Record<string, string>>({})

  const [busy, setBusy] = useState<"pdf" | null>(null)
  const [generated, setGenerated] = useState<{ html: string; fileName: string } | null>(null)

  const showOther = noticeType !== "FIRST"
  const available = (data?.loans ?? []).filter((l) => l.available)
  const chosen = available.filter((l) => selected.has(l.loan_application_id))
  const chosenShared = chosen.filter((l) => l.shared_loan_no)

  /** Loads the member's loans with their dues as on `asOf` (default: the business date). */
  async function load(no: string, asOf: string) {
    const memberNo = no.trim()
    if (!memberNo) {
      setError("Please enter a membership number.")
      return
    }
    setLoading(true)
    setError("")
    setGenerated(null)
    try {
      const qs = new URLSearchParams({ membershipNo: memberNo })
      if (asOf) qs.set("asOf", asOf)
      const res = await fetch(`/api/reports/loans/demand-notice?${qs}`, { credentials: "include" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || "Failed to load the member's loans")
      const d = json as NoticeData
      const sameMember = data?.member.membership_no === d.member.membership_no
      setData(d)
      setMembershipNo(memberNo)
      if (!asOf) setNoticeDate(d.as_of)
      // Keep the ticked loans when only the date changed; otherwise tick the only loan
      const ids = d.loans.filter((l) => l.available).map((l) => l.loan_application_id)
      if (sameMember) setSelected((prev) => new Set(ids.filter((id) => prev.has(id))))
      else {
        setSelected(new Set(ids.length === 1 ? ids : []))
        setOtherExpenses({})
      }
    } catch (e: any) {
      setError(e?.message || "Failed to load the member's loans")
      setData(null)
      setSelected(new Set())
    } finally {
      setLoading(false)
    }
  }

  function toggle(id: string) {
    setGenerated(null)
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function generate() {
    if (!data || chosen.length === 0) return
    const days = Number(payWithinDays)
    const html = buildDemandNoticeHtml({
      type: noticeType,
      societyName: data.branch_name,
      noticeDate: data.as_of,
      membershipNo: data.member.membership_no,
      memberName: data.member.name,
      ledgerFolioNo: data.member.ledger_folio_no,
      payWithinDays: Number.isInteger(days) && days > 0 ? days : null,
      loans: chosen.map((l) => ({
        loanNo: l.loan_account_no ?? "",
        loanDate: l.loan_date,
        dueDate: l.due_date,
        principal: Number(l.principal) || 0,
        interest: Number(l.interest) || 0,
        penalInterest: Number(l.penal_interest) || 0,
        otherExpenses: showOther ? Number(otherExpenses[l.loan_application_id]) || 0 : 0,
        sureties: l.sureties ?? [],
      })),
    })
    setGenerated({ html, fileName: `Demand-Notice-${noticeType}-${data.member.membership_no}-${data.as_of}.pdf` })
  }

  async function downloadPdf() {
    if (!generated) return
    setBusy("pdf")
    try {
      await downloadHtmlAsPdf(generated.html, generated.fileName)
    } catch (e: any) {
      popup.error(e?.message || "Failed to download the PDF")
    } finally {
      setBusy(null)
    }
  }

  const typeLabel = DEMAND_NOTICE_TYPES.find((t) => t.value === noticeType)?.label ?? ""
  const dateStale = !!data && !!noticeDate && noticeDate !== data.as_of

  return (
    <DashboardWrapper>
      <div className="space-y-6 p-6">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push(reportBackHref(new URLSearchParams(window.location.search).get("from")))}
            className="h-10 w-10 bg-transparent"
            aria-label="Back"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Loan Demand Notice</h1>
            <p className="text-muted-foreground">Generate a demand notice for a member&apos;s loans</p>
          </div>
        </div>

        {/* Notice */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Notice</CardTitle>
            <CardDescription>Amounts are worked out as on the notice date, as in Loan Collection</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-end gap-4">
              <div className="w-64 space-y-2">
                <Label>Notice Type</Label>
                <Select
                  value={noticeType}
                  onValueChange={(v) => {
                    setNoticeType(v as DemandNoticeType)
                    setGenerated(null)
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DEMAND_NOTICE_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label} — {t.titleTa}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-48 space-y-2">
                <Label htmlFor="dn-date">Notice Date</Label>
                <Input
                  id="dn-date"
                  type="date"
                  value={noticeDate}
                  onChange={(e) => {
                    setNoticeDate(e.target.value)
                    setGenerated(null)
                  }}
                />
              </div>
              {noticeType === "SECOND" && (
                <div className="w-48 space-y-2">
                  <Label htmlFor="dn-days">Pay Within (days)</Label>
                  <Input
                    id="dn-days"
                    inputMode="numeric"
                    placeholder="Blank to fill by hand"
                    value={payWithinDays}
                    onChange={(e) => {
                      setPayWithinDays(e.target.value.replace(/\D/g, "").slice(0, 3))
                      setGenerated(null)
                    }}
                  />
                </div>
              )}
              {dateStale && membershipNo && (
                <Button variant="outline" onClick={() => load(membershipNo, noticeDate)} disabled={loading}>
                  {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Recalculate for {formatDate(noticeDate)}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Member */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Member</CardTitle>
            <CardDescription>Enter the membership number or search for the member</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-full max-w-xs space-y-2">
                <Label htmlFor="dn-membership-no">Membership Number</Label>
                <Input
                  id="dn-membership-no"
                  placeholder="Enter membership number"
                  value={membershipNo}
                  onChange={(e) => setMembershipNo(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && load(membershipNo, noticeDate)}
                />
              </div>
              <Button onClick={() => load(membershipNo, noticeDate)} disabled={loading}>
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                Load
              </Button>
              <Button variant="outline" onClick={() => setSearchOpen(true)} disabled={loading}>
                <Users className="mr-2 h-4 w-4" />
                Search Member
              </Button>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            {data && (
              <div className="flex flex-wrap gap-x-8 gap-y-1 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
                <div><span className="text-muted-foreground">Membership No: </span><span className="font-semibold">{data.member.membership_no}</span></div>
                <div><span className="text-muted-foreground">Name: </span><span className="font-semibold">{data.member.name || "—"}</span></div>
                <div><span className="text-muted-foreground">L.F. No: </span><span className="font-semibold">{data.member.ledger_folio_no || "—"}</span></div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Loans */}
        {data && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Loans</CardTitle>
              <CardDescription>
                {data.loans.length === 0
                  ? "This member has no running loans."
                  : `Dues as on ${formatDate(data.as_of)}. Tick the loans to include, then click Generate.`}
              </CardDescription>
            </CardHeader>
            {data.loans.length > 0 && (
              <CardContent className="space-y-4">
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10" />
                        <TableHead>Loan No</TableHead>
                        <TableHead>Scheme</TableHead>
                        <TableHead>Loan Date</TableHead>
                        <TableHead>Due Date</TableHead>
                        <TableHead className="text-right">Principal</TableHead>
                        <TableHead className="text-right">Interest</TableHead>
                        <TableHead className="text-right">Penal Interest</TableHead>
                        {showOther && <TableHead className="w-36">Other Expenses</TableHead>}
                        <TableHead className="text-right">Notice Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.loans.map((l) => {
                        const id = l.loan_application_id
                        const isSel = selected.has(id)
                        if (!l.available) {
                          return (
                            <TableRow key={id} className="text-muted-foreground">
                              <TableCell />
                              <TableCell>{l.loan_account_no ?? "—"}</TableCell>
                              <TableCell>{l.scheme_name || "—"}</TableCell>
                              <TableCell colSpan={showOther ? 7 : 6}>
                                <Badge variant="outline">{l.reason || "Not available"}</Badge>
                              </TableCell>
                            </TableRow>
                          )
                        }
                        const total = demandNoticeTotal(noticeType, {
                          loanNo: "",
                          principal: Number(l.principal) || 0,
                          interest: Number(l.interest) || 0,
                          penalInterest: Number(l.penal_interest) || 0,
                          otherExpenses: showOther ? Number(otherExpenses[id]) || 0 : 0,
                        })
                        return (
                          <TableRow key={id} className={isSel ? "bg-blue-50 hover:bg-blue-50" : ""} aria-selected={isSel}>
                            <TableCell>
                              <input
                                type="checkbox"
                                aria-label={`Include loan ${l.loan_account_no}`}
                                checked={isSel}
                                onChange={() => toggle(id)}
                                className="h-4 w-4 accent-blue-600"
                              />
                            </TableCell>
                            <TableCell className="font-medium">
                              {l.loan_account_no}
                              {l.shared_loan_no && (
                                <Badge variant="outline" className="ml-2 border-amber-300 text-amber-700" title="Another branch has a loan with this number">
                                  Verify
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell>{l.scheme_name || "—"}</TableCell>
                            <TableCell>{l.loan_date ? formatDate(l.loan_date) : "—"}</TableCell>
                            <TableCell>
                              {l.due_date ? formatDate(l.due_date) : "—"}
                              {(l.overdue_days ?? 0) > 0 && (
                                <span className="ml-1 text-xs text-red-600">({l.overdue_days}d overdue)</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">{fmt(Number(l.principal) || 0)}</TableCell>
                            <TableCell className="text-right">{fmt(Number(l.interest) || 0)}</TableCell>
                            <TableCell className="text-right">{fmt(Number(l.penal_interest) || 0)}</TableCell>
                            {showOther && (
                              <TableCell>
                                <Input
                                  inputMode="decimal"
                                  placeholder="0.00"
                                  aria-label={`Other expenses for loan ${l.loan_account_no}`}
                                  value={otherExpenses[id] ?? ""}
                                  onChange={(e) => {
                                    const v = e.target.value
                                    if (!AMOUNT_RE.test(v)) return
                                    setOtherExpenses((p) => ({ ...p, [id]: v }))
                                    setGenerated(null)
                                  }}
                                  className="h-8 text-right"
                                />
                              </TableCell>
                            )}
                            <TableCell className="text-right font-medium">{fmt(total)}</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
                <p className="text-xs text-muted-foreground">
                  {noticeType === "FIRST"
                    ? "First notice total = Principal + Interest (the columns on this notice)."
                    : noticeType === "SECOND"
                      ? "Second notice total = Principal + Interest + Other Expenses (the columns on this notice)."
                      : "Auction notice total = Principal + Interest + Other Expenses + Penal Interest."}
                  {showOther && " Other Expenses (e.g. notice charges) are printed on the notice only; nothing is posted."}
                </p>

                {chosenShared.length > 0 && (
                  <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    Loan No. {chosenShared.map((l) => l.loan_account_no).join(", ")}{" "}
                    {chosenShared.length === 1 ? "is" : "are"} also used by a loan in another branch. Repayment schedules are
                    stored by loan number only, so these amounts (the same as Loan Collection shows) may include the other
                    loan&apos;s schedule. Check them against the loan ledger before sending the notice.
                  </p>
                )}

                <div className="flex items-center justify-end gap-3">
                  {dateStale && <span className="text-sm text-amber-700">Recalculate for the new notice date first.</span>}
                  <Button onClick={generate} disabled={chosen.length === 0 || dateStale || loading}>
                    <FileText className="mr-2 h-4 w-4" />
                    Generate
                  </Button>
                </div>
              </CardContent>
            )}
          </Card>
        )}

        {/* Generated notice */}
        {generated && data && (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle className="text-lg">{typeLabel} — {data.member.name || data.member.membership_no}</CardTitle>
                <CardDescription>
                  {chosen.length} loan{chosen.length === 1 ? "" : "s"} · as on {formatDate(data.as_of)} · preview
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={downloadPdf} disabled={busy !== null}>
                  {busy === "pdf" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}
                  Download PDF
                </Button>
                <Button onClick={() => printHtml(generated.html)} disabled={busy !== null}>
                  <Printer className="mr-2 h-4 w-4" />
                  Print
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <iframe
                title="Loan demand notice preview"
                srcDoc={generated.html}
                sandbox="allow-same-origin"
                className="h-[75vh] w-full rounded-md border bg-white"
              />
            </CardContent>
          </Card>
        )}
      </div>

      <MemberSearchDialog<MemberSearchResult>
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onSelect={(m) => {
          setSearchOpen(false)
          setMembershipNo(String(m.membership_no))
          load(String(m.membership_no), noticeDate)
        }}
      />
    </DashboardWrapper>
  )
}
