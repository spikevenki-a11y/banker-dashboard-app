"use client"

// Reports → Transaction Reports → Print Voucher
// Pick a business date, pick one of that date's vouchers, then preview, print or
// download it. The voucher sheet comes from lib/print/voucher (same HTML for the
// preview, the print and the PDF). Read-only.

import { useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { formatDate } from "@/lib/date-format"
import { formatCurrency } from "@/lib/number-format"
import { buildVoucherDocument, type VoucherPrintData } from "@/lib/print/voucher"
import { printHtml } from "@/lib/print/print-html"
import { downloadHtmlAsPdf } from "@/lib/print/html-to-pdf"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { ArrowLeft, Download, Loader2, Printer, Search, XCircle } from "lucide-react"

interface VoucherLine {
  id: string
  accountCode: number
  accountName: string
  refAccountId: string
  debitAmount: number
  creditAmount: number
  narration: string
}

interface VoucherData {
  voucher: {
    voucherNo: number
    batchId: number
    voucherType: string
    businessDate: string
    status: string
    createdAt: string
    approvedAt: string
    makerName: string
    makerEmpCode: string
    checkerName: string
    checkerEmpCode: string
  }
  lines: VoucherLine[]
  totals: { totalDebit: number; totalCredit: number }
  branch: {
    branchName: string
    bankName: string
    address: string
    city: string
    state: string
    postalCode: string
    phone: string
    email: string
  }
  member: VoucherPrintData["member"]
}

type DateVoucher = { voucherNo: number; voucherType: string | null; status: string | null; amount: number | null }

export default function PrintVoucherPage() {
  const router = useRouter()

  const [pvDate, setPvDate] = useState("")
  const [pvVoucherNo, setPvVoucherNo] = useState("")
  const [pvLoading, setPvLoading] = useState(false)
  const [pvError, setPvError] = useState("")
  const [pvData, setPvData] = useState<VoucherData | null>(null)
  // Vouchers available for the selected date (Voucher Number dropdown)
  const [pvVouchers, setPvVouchers] = useState<DateVoucher[]>([])
  const [pvVouchersLoading, setPvVouchersLoading] = useState(false)
  const [pvVouchersError, setPvVouchersError] = useState("")
  const pvDateRequest = useRef("") // the date whose voucher list is wanted; older responses are ignored
  const [pvDownloading, setPvDownloading] = useState(false)

  async function loadVouchersForDate(date: string) {
    pvDateRequest.current = date
    setPvVouchers([])
    setPvVouchersError("")
    if (!date) {
      setPvVouchersLoading(false)
      return
    }
    setPvVouchersLoading(true)
    try {
      const res = await fetch(`/api/reports/print-voucher/vouchers?date=${encodeURIComponent(date)}`, {
        credentials: "include",
        cache: "no-store",
      })
      const data = await res.json().catch(() => null)
      if (pvDateRequest.current !== date) return // the date changed meanwhile
      if (!res.ok || !Array.isArray(data?.vouchers)) {
        setPvVouchersError(data?.error || "Failed to load vouchers for the selected date")
        return
      }
      // Keep only vouchers of the selected date (the API already filters by date)
      setPvVouchers(data.date === date ? data.vouchers : [])
    } catch {
      if (pvDateRequest.current === date) setPvVouchersError("Network error. Please try again.")
    } finally {
      if (pvDateRequest.current === date) setPvVouchersLoading(false)
    }
  }

  function handlePvDateChange(date: string) {
    setPvDate(date)
    setPvVoucherNo("") // a voucher number belongs to its date
    setPvError("")
    setPvData(null)
    loadVouchersForDate(date)
  }

  async function fetchVoucher() {
    setPvError("")
    setPvData(null)

    if (!pvDate) {
      setPvError("Please select a date")
      return
    }
    if (!pvVoucherNo || isNaN(Number(pvVoucherNo))) {
      setPvError("Please select a voucher number")
      return
    }
    if (!pvVouchers.some((v) => String(v.voucherNo) === pvVoucherNo)) {
      setPvError("Please select a voucher number for the selected date")
      return
    }

    setPvLoading(true)
    try {
      const res = await fetch(
        `/api/reports/print-voucher?voucherNo=${encodeURIComponent(pvVoucherNo)}&date=${encodeURIComponent(pvDate)}`
      )
      const data = await res.json()
      if (!res.ok) {
        setPvError(data.error || "Failed to fetch voucher")
        return
      }
      setPvData(data)
    } catch {
      setPvError("Network error. Please try again.")
    } finally {
      setPvLoading(false)
    }
  }

  const voucherHtml = useMemo(() => (pvData ? buildVoucherDocument(pvData) : ""), [pvData])

  function handlePrintVoucher() {
    if (voucherHtml) printHtml(voucherHtml)
  }

  async function handleDownloadVoucher() {
    if (!voucherHtml || !pvData) return
    setPvDownloading(true)
    try {
      await downloadHtmlAsPdf(voucherHtml, `Voucher_${pvData.voucher.voucherNo}_${formatDate(pvData.voucher.businessDate)}.pdf`)
    } catch (error) {
      console.error("Voucher PDF download failed:", error)
      setPvError("Could not create the PDF. Please try again.")
    } finally {
      setPvDownloading(false)
    }
  }

  return (
    <DashboardWrapper>
      <div className="space-y-6 p-6">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" onClick={() => router.push("/reports")} className="h-10 w-10 bg-transparent">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Print Voucher</h1>
            <p className="text-muted-foreground">Select the date and voucher number to retrieve and print the voucher</p>
          </div>
        </div>

        {/* Search */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Voucher</CardTitle>
            <CardDescription>Choose a date, then one of that date&apos;s vouchers</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-start gap-4">
              <div className="w-full max-w-[200px] space-y-2">
                <Label htmlFor="pv-date">Date <span className="text-destructive">*</span></Label>
                <Input
                  id="pv-date"
                  type="date"
                  value={pvDate}
                  onChange={(e) => handlePvDateChange(e.target.value)}
                  disabled={pvLoading}
                />
              </div>
              <div className="w-full max-w-md space-y-2">
                <Label>Voucher Number <span className="text-destructive">*</span></Label>
                <SearchableSelect
                  value={pvVoucherNo}
                  onValueChange={(v) => { setPvVoucherNo(v); setPvError("") }}
                  disabled={pvLoading || !pvDate || pvVouchersLoading || pvVouchers.length === 0}
                  placeholder={
                    !pvDate
                      ? "Select a date first"
                      : pvVouchersLoading
                        ? "Loading vouchers..."
                        : pvVouchers.length === 0
                          ? "No vouchers for this date"
                          : `Select voucher (${pvVouchers.length} available)`
                  }
                  searchPlaceholder="Search voucher no. or type..."
                  options={pvVouchers.map((v) => ({
                    value: String(v.voucherNo),
                    label: [
                      `No. ${v.voucherNo}`,
                      v.voucherType,
                      v.amount ? formatCurrency(v.amount) : null,
                      v.status,
                    ].filter(Boolean).join(" · "),
                  }))}
                />
                {pvDate && pvVouchersLoading && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" /> Loading vouchers for the selected date...
                  </p>
                )}
                {pvDate && !pvVouchersLoading && pvVouchersError && (
                  <p className="text-xs text-destructive">
                    {pvVouchersError}{" "}
                    <button type="button" className="font-medium underline" onClick={() => loadVouchersForDate(pvDate)}>Retry</button>
                  </p>
                )}
                {pvDate && !pvVouchersLoading && !pvVouchersError && pvVouchers.length === 0 && (
                  <p className="text-xs text-muted-foreground">No vouchers found for {formatDate(pvDate)}. Choose another date.</p>
                )}
              </div>
              <div className="space-y-2">
                <Label className="invisible">Fetch</Label>
                <Button className="gap-2" onClick={fetchVoucher} disabled={pvLoading || !pvVoucherNo}>
                  {pvLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  {pvLoading ? "Fetching..." : "Fetch Voucher"}
                </Button>
              </div>
            </div>

            {pvError && (
              <Alert variant="destructive">
                <XCircle className="h-4 w-4" />
                <AlertDescription>{pvError}</AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>

        {/* Voucher Preview */}
        {pvData && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-lg">Voucher No. {pvData.voucher.voucherNo}</CardTitle>
                <CardDescription>
                  {[pvData.voucher.voucherType, formatDate(pvData.voucher.businessDate), pvData.voucher.status].filter(Boolean).join(" · ")}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" className="gap-2 bg-transparent" onClick={handlePrintVoucher}>
                  <Printer className="h-4 w-4" />
                  Print
                </Button>
                <Button size="sm" className="gap-2" onClick={handleDownloadVoucher} disabled={pvDownloading}>
                  {pvDownloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {pvDownloading ? "Preparing PDF..." : "Download PDF"}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {/* Voucher preview: the same HTML that is printed and saved as PDF */}
              <iframe
                title={`Voucher No. ${pvData.voucher.voucherNo}`}
                srcDoc={voucherHtml}
                className="h-[80vh] w-full rounded-lg border border-border bg-white"
              />
            </CardContent>
          </Card>
        )}
      </div>
    </DashboardWrapper>
  )
}
