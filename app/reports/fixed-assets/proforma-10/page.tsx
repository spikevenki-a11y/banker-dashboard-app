"use client"

import { Suspense, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Eye, FileDown, FileSpreadsheet, Loader2, Printer, Search } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { reportBackHref } from "../../_components/report-origin"
import { useBranchInfo } from "../../_components/use-branch-info"
import { PROFORMA10_TITLE, amt, dmy, proforma10FileTitle, type Proforma10Data } from "@/lib/print/proforma-10"
import { outputProforma10 } from "@/lib/print/print-proforma-10"
import { buildProforma10Workbook } from "@/lib/reports/proforma-10-excel"
import type { P10Category } from "@/lib/reports/proforma-10"

const ALL = "all"
const ALL_LABEL = "All moveable assets"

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

// Same column layout as the printed register; amounts right-aligned in Indian format
const th = "border border-slate-400 bg-slate-50 px-1.5 py-1 text-center text-xs font-semibold"
const td = "border border-slate-300 px-1.5 py-1 text-xs align-top"
const tdR = `${td} text-right font-mono whitespace-nowrap`

function RegisterTable({ section }: { section: P10Category }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] border-collapse">
        <thead>
          <tr>
            <th rowSpan={2} className={th}>Date</th>
            <th colSpan={2} className={th}>Opening balance</th>
            <th rowSpan={2} className={th}>Stock No.</th>
            <th colSpan={3} className={th}>Purchase Cost</th>
            <th colSpan={3} className={th}>Cost of items sold/reduced/damaged</th>
            <th colSpan={2} className={th}>Closing Balance (undepreciated)</th>
          </tr>
          <tr>
            {["Qty", "Cost", "Bill No.", "Qty.", "Amount", "Voucher No.", "Qty.", "Amount", "Qty. (2+6-9)", "Amount (3+7-10)"].map((h, i) => (
              <th key={i} className={th}>{h}</th>
            ))}
          </tr>
          <tr>
            {Array.from({ length: 12 }, (_, i) => <th key={i} className={th}>{i + 1}</th>)}
          </tr>
        </thead>
        <tbody>
          {section.rows.length === 0 ? (
            <tr><td colSpan={12} className={`${td} py-6 text-center text-muted-foreground`}>No purchases or disposals in this period</td></tr>
          ) : (
            section.rows.map((r, i) => (
              <tr key={i} className="hover:bg-muted/30">
                <td className={`${td} whitespace-nowrap`}>{dmy(r.date)}</td>
                <td className={tdR}>{r.openingQty}</td>
                <td className={tdR}>{amt(r.openingCost)}</td>
                <td className={td}>{r.stockNo}</td>
                <td className={td}>{r.billNo}</td>
                <td className={tdR}>{r.purchaseQty ?? ""}</td>
                <td className={tdR}>{amt(r.purchaseAmount)}</td>
                <td className={td}>{r.voucherNo}</td>
                <td className={tdR}>{r.disposalQty ?? ""}</td>
                <td className={tdR}>{amt(r.disposalAmount)}</td>
                <td className={tdR}>{r.closingQty}</td>
                <td className={tdR}>{amt(r.closingAmount)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

/** Screen-only check that the register agrees with the asset records (not part of the printed format). */
function Reconciliation({ section }: { section: P10Category }) {
  const s = section.summary
  const items: [string, string][] = [
    ["Opening (all stock items)", `${s.openingQty} · ₹${amt(s.openingAmount)}`],
    ["Purchased in period", `${s.purchaseQty} · ₹${amt(s.purchaseAmount)}`],
    ["Sold / reduced / damaged", `${s.disposalQty} · ₹${amt(s.disposalAmount)}`],
    ["Closing (all stock items)", `${s.closingQty} · ₹${amt(s.closingAmount)}`],
  ]
  return (
    <div className="mt-3 grid gap-2 rounded-md border bg-muted/30 p-3 text-xs sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k}>
          <div className="text-muted-foreground">{k}</div>
          <div className="font-mono font-semibold">{v}</div>
        </div>
      ))}
    </div>
  )
}

function Proforma10Content() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const backHref = reportBackHref(searchParams.get("from"))
  const branchInfo = useBranchInfo()

  const now = new Date()
  const [fromDate, setFromDate] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(isoDate(now))
  const [category, setCategory] = useState(ALL)
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([])
  const [data, setData] = useState<Proforma10Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<"" | "print" | "preview" | "pdf" | "excel">("")
  const [error, setError] = useState("")

  useEffect(() => {
    fetch("/api/reports/fixed-assets/proforma-10?categories=1", { credentials: "include" })
      .then((r) => r.json())
      .then((d) => setCategories(Array.isArray(d?.categories) ? d.categories : []))
      .catch(() => setCategories([]))
  }, [])

  const categoryLabel = category === ALL ? ALL_LABEL : categories.find((c) => String(c.id) === category)?.name ?? ""

  function validate(): string {
    if (!fromDate || !toDate) return "Please select the From Date and To Date"
    if (toDate < fromDate) return "To Date must be on or after From Date"
    return ""
  }

  async function load(): Promise<Proforma10Data | null> {
    const problem = validate()
    if (problem) { setError(problem); return null }
    setLoading(true)
    setError("")
    try {
      const qs = new URLSearchParams({ from: fromDate, to: toDate, category })
      const res = await fetch(`/api/reports/fixed-assets/proforma-10?${qs}`, { credentials: "include", cache: "no-store" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Failed to load report")
      const next: Proforma10Data = { ...json, categoryLabel }
      setData(next)
      return next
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
    data && data.from === fromDate && data.to === toDate && data.categoryLabel === categoryLabel ? Promise.resolve(data) : load()

  async function output(mode: "print" | "preview" | "pdf") {
    // Open the preview tab inside the click so popup blockers allow it
    const win = mode === "preview" ? window.open("", "_blank") : null
    setBusy(mode)
    try {
      const d = await current()
      if (!d) { win?.close(); return }
      await outputProforma10({ ...d, generatedOn: new Date() }, mode, win)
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
      saveFile(buildProforma10Workbook({ ...d, generatedOn: new Date() }), "application/vnd.ms-excel", `${proforma10FileTitle(d)}.xls`)
    } finally {
      setBusy("")
    }
  }

  const sections = data
    ? data.categories.length
      ? data.categories
      : [{ categoryId: null, categoryName: data.categoryLabel ?? ALL_LABEL, rows: [], summary: { purchaseQty: 0, purchaseAmount: 0, disposalQty: 0, disposalAmount: 0, openingQty: 0, openingAmount: 0, closingQty: 0, closingAmount: 0 } }]
    : []

  return (
    <DashboardWrapper>
      <main className="flex-1 space-y-6 overflow-y-auto bg-background p-4 md:p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 bg-transparent" onClick={() => router.push(backHref)} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Furniture, Fittings and Moveable Assets Register</h1>
            <p className="text-sm text-muted-foreground">Proforma 10 · undepreciated cost of moveable assets, with purchases and disposals</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report filters</CardTitle>
            <CardDescription>Each category is printed as its own register.</CardDescription>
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
                <Label>Category</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{ALL_LABEL}</SelectItem>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p10-from">From Date</Label>
                <Input id="p10-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p10-to">To Date</Label>
                <Input id="p10-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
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

        {data && sections.map((s, i) => (
          <Card key={`${s.categoryId ?? "none"}-${i}`}>
            <CardHeader className="space-y-1 text-center">
              <div className="text-base font-bold">{data.branchName}</div>
              <div className="text-sm font-semibold">{PROFORMA10_TITLE}</div>
              <div className="flex items-end justify-between pt-2 text-left text-xs">
                <div><span className="mr-4 font-semibold">Category</span>{s.categoryName}</div>
                <div className="text-right">
                  <div>From Date : {dmy(data.from)}</div>
                  <div>To : {dmy(data.to)}</div>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <RegisterTable section={s} />
              <Reconciliation section={s} />
            </CardContent>
          </Card>
        ))}
      </main>
    </DashboardWrapper>
  )
}

export default function Proforma10Page() {
  return (
    <Suspense>
      <Proforma10Content />
    </Suspense>
  )
}
