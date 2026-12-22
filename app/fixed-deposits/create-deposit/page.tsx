"use client"

import { popup } from "@/lib/popup"
import { formatDate as formatDisplayDate } from "@/lib/date-format"
import { useState, useEffect } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts"
import { ArrowLeft, Search, Loader2, CheckCircle2, User, Banknote, Calendar, Wallet, TrendingUp, Shield, ShieldCheck, RefreshCw, Info, Users, X, MapPin, BarChart3, Printer } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"
import { NomineeEditor, nomineeTotals, type NomineeEntry } from "@/components/nominee-editor"
import { MemberSummaryCard } from "@/components/member-summary-card"
import { DEPOSIT_SCHEME_CATEGORIES, findCategory } from "@/lib/deposit-scheme-categories"
import { computeTermMaturity, labelOf, COMPOUNDING_FREQUENCIES, INTEREST_ROUNDING, type AppliedPolicy } from "@/lib/fd-interest-policy"
import { buildInterestChart, payoutFrequencyOptions as getPayoutFrequencyOptions, type InterestChart } from "@/lib/fd-interest-chart"
import { formatCurrency } from "@/lib/number-format"
import { reportLogoImgHtml } from "@/lib/print/report-logo"

type MemberInfo = {
  membership_no: string
  member_type: string
  membership_class: string
  status: string
  full_name: string
  father_name: string
  mobile_no: string
  date_of_birth: string
  aadhaar_no: string
  customer_code: string
  gender: string
  ledger_folio_number: string
}

type Scheme = {
  scheme_id: number
  scheme_name: string
  scheme_description: string
  deposit_type: string
  category_id: number
  category_code: string
  category_name: string
  minimum_deposit: number
  maximum_deposit: number
  minimum_period_months: number
  maximum_period_months: number
  minimum_period_days: number
  maximum_period_days: number
  period_unit: string
  interest_rate: number
  interest_frequency: string
  interest_calculation_method: string
  premature_closure_allowed: boolean
  premature_penal_rate: number
  auto_renewal_allowed: boolean
  tds_applicable: boolean
  installment_frequency: string
  minimum_installment_amount: number
  maximum_installment_amount: number
  scheme_status: string
}

type SavingsAccount = {
  account_number: string
  available_balance: number
  clear_balance: number
  unclear_balance: number
  account_status: string
  opening_date: string
  interest_rate: number
  scheme_name: string
}

export default function CreateDepositPage() {
  const router = useRouter()

  const [memberSearch, setMemberSearch] = useState("")
  const [isSearching, setIsSearching] = useState(false)
  const [memberInfo, setMemberInfo] = useState<MemberInfo | null>(null)
  // A different depositor starts with an empty nominee list
  useEffect(() => {
    setNominees([])
  }, [memberInfo?.membership_no])
  const [memberError, setMemberError] = useState("")
  const [savingsAccounts, setSavingsAccounts] = useState<SavingsAccount[]>([])
  const [isFetchingSavings, setIsFetchingSavings] = useState(false)


  const [schemes, setSchemes] = useState<Scheme[]>([])
  const [selectedScheme, setSelectedScheme] = useState<Scheme | null>(null)
  // Deposit category the account is opened under; only that category's schemes are offered.
  // A link with ?category=LOCKER (or TD_NON_CUMULATIVE, TD_CUMULATIVE, RECURRING) presets it.
  const [schemeCategory, setSchemeCategory] = useState("")
  const categorySchemes = schemes.filter((s) => String(s.category_id) === schemeCategory)

  const [depositType, setDepositType] = useState("")
  const [depositAmount, setDepositAmount] = useState("")
  const [periodMonths, setPeriodMonths] = useState("")
  const [periodDays, setPeriodDays] = useState("")
  const [rateOfInterest, setRateOfInterest] = useState("")
  const [openingDate, setOpeningDate] = useState("")
  const [autoRenewal, setAutoRenewal] = useState(false)
  const [renewalPeriodMonths, setRenewalPeriodMonths] = useState("")
  const [renewalPeriodDays, setRenewalPeriodDays] = useState("")
  const [renewalWithInterest, setRenewalWithInterest] = useState(false)
  const [interestPayoutFrequency, setInterestPayoutFrequency] = useState("ON_MATURITY")
  // Interest policy for this scheme, tenure and member (Settings → Interest Policy Configuration)
  const [appliedPolicy, setAppliedPolicy] = useState<AppliedPolicy | null>(null)
  const [policyStatus, setPolicyStatus] = useState<"idle" | "loading" | "done" | "error">("idle")
  // Member's date of birth and age on the opening date (decides Regular / Senior Citizen)
  const [policyMember, setPolicyMember] = useState<{ date_of_birth: string | null; age: number | null } | null>(null)
  const [interestCalcMethod, setInterestCalcMethod] = useState("SIMPLE")
  const [prematureClosureAllowed, setPrematureClosureAllowed] = useState(true)
  const [prematurePenalRate, setPrematurePenalRate] = useState("")
  const [tdsApplicable, setTdsApplicable] = useState(false)
  // Nominees (up to 4) — same behaviour as Savings → Open Savings Account
  const [nominees, setNominees] = useState<NomineeEntry[]>([])

  // RD specific
  const [installmentAmount, setInstallmentAmount] = useState("")
  const [installmentFrequency, setInstallmentFrequency] = useState("MONTHLY")
  const [numberOfInstallments, setNumberOfInstallments] = useState("")
  const [rdPenalRate, setRdPenalRate] = useState("")

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successInfo, setSuccessInfo] = useState<{
    account_number: string
    maturity_date?: string
    maturity_amount?: number
    deposit_amount?: number
    installment_amount?: number | null
  } | null>(null)
  const [interestChartOpen, setInterestChartOpen] = useState(false)

  // Member search popup state
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)
  const [searchMemberNo, setSearchMemberNo] = useState("")
  const [searchMemberName, setSearchMemberName] = useState("")
  const [searchFatherName, setSearchFatherName] = useState("")
  const [searchAadhaar, setSearchAadhaar] = useState("")
  const [searchContact, setSearchContact] = useState("")
  const [popupSearchResults, setPopupSearchResults] = useState<MemberInfo[]>([])
  const [isPopupSearching, setIsPopupSearching] = useState(false)


  useEffect(() => {
  fetchSchemes()
  getLogindate()
  const preset = findCategory(new URLSearchParams(window.location.search).get("category"))
  if (preset) setSchemeCategory(String(preset.id))
}, [])

const getLogindate = async () => {
  try {
    const res = await fetch("/api/fas/get-login-date", { credentials: "include" })
    const data = await res.json()

    console.log("logindate =", data)

    if (data.businessDate) {
      setOpeningDate(data.businessDate)
      console.log("Updated openingDate-----:", openingDate)
    }
    console.log("Updated openingDate:", openingDate)

  } catch (err) {
    console.error("Failed to fetch date", err)
  }
}

  const fetchSchemes = async () => {
    try {
      const res = await fetch("/api/deposits/schemes", { credentials: "include" })
      const data = await res.json()
      if (data.success) {
        setSchemes(data.schemes || [])
      }
    } catch {
      console.error("Failed to fetch deposit schemes")
    }
  }

  const fetchSavingsAccounts = async (membershipNo: string) => {
    setIsFetchingSavings(true)
    try {
      const res = await fetch(`/api/savings/by-member?membership_no=${encodeURIComponent(membershipNo)}`, {
        credentials: "include",
      })
      const data = await res.json()
      if (data.success) {
        setSavingsAccounts(data.accounts || [])
      } else {
        setSavingsAccounts([])
      }
    } catch {
      setSavingsAccounts([])
    } finally {
      setIsFetchingSavings(false)
    }
  }

  const searchMember = async () => {
    if (!memberSearch.trim()) return
    setIsSearching(true)
    setMemberError("")
    setMemberInfo(null)
    setSavingsAccounts([])

    try {
      const res = await fetch("/api/savings/member-lookup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membership_no: memberSearch.trim() }),
      })

      const data = await res.json()
      if (res.ok && data.member) {
        setMemberInfo(data.member)
        fetchSavingsAccounts(data.member.membership_no)
      } else {
        setMemberError(data.error || "Member not found")
      }
    } catch {
      setMemberError("Failed to search member")
    } finally {
      setIsSearching(false)
    }
  }

  // Auto-load member on blur
  const handleMemberBlur = () => {
    if (memberSearch.trim() && !memberInfo && !isSearching) {
      searchMember()
    }
  }

  // Popup advanced search
  const handlePopupSearch = async () => {
    if (!searchMemberNo.trim() && !searchMemberName.trim() && !searchFatherName.trim() && !searchAadhaar.trim() && !searchContact.trim()) return

    setIsPopupSearching(true)
    setPopupSearchResults([])

    try {
      const res = await fetch("/api/savings/member-search", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberNumber: searchMemberNo.trim(),
          memberName: searchMemberName.trim(),
          fatherName: searchFatherName.trim(),
          aadhaarNumber: searchAadhaar.trim(),
          contactNo: searchContact.trim(),
        }),
      })

      const data = await res.json()
      if (data.success) {
        setPopupSearchResults(data.results || [])
      }
    } catch {
      // silent
    } finally {
      setIsPopupSearching(false)
    }
  }

  const handleSelectMember = (member: MemberInfo) => {
    setMemberInfo(member)
    setMemberSearch(member.membership_no)
    setMemberError("")
    setSearchDialogOpen(false)
    // Reset popup fields
    setSearchMemberNo("")
    setSearchMemberName("")
    setSearchFatherName("")
    setSearchAadhaar("")
    setSearchContact("")
    setPopupSearchResults([])
    // Load savings accounts for the selected member
    fetchSavingsAccounts(member.membership_no)
  }

  // Changing the category clears a scheme chosen from another category
  const handleCategorySelect = (categoryId: string) => {
    setSchemeCategory(categoryId)
    if (selectedScheme && String(selectedScheme.category_id) !== categoryId) {
      setSelectedScheme(null)
      setDepositType("")
    }
  }

  const handleSchemeSelect = (schemeId: string) => {
    const scheme = categorySchemes.find((s) => String(s.scheme_id) === schemeId)
    console.log("the scheme",scheme)
    if (scheme) {
      setSelectedScheme(scheme)
      setDepositType(scheme.deposit_type)
      setRateOfInterest(String(scheme.interest_rate))
      setInterestPayoutFrequency(scheme.interest_frequency || "ON_MATURITY")
      setInterestCalcMethod(scheme.interest_calculation_method || "SIMPLE")
      setPrematureClosureAllowed(scheme.premature_closure_allowed ?? true)
      setPrematurePenalRate(String(scheme.premature_penal_rate || 0))
      setTdsApplicable(scheme.tds_applicable ?? false)
      setAutoRenewal(false)
      setRenewalPeriodMonths("")
      setRenewalPeriodDays("")
      setRenewalWithInterest(false)
      // Deposit Period is driven by the scheme's period_unit — clear the field that no longer applies
      setPeriodMonths("")
      setPeriodDays("")
      if (scheme.deposit_type === "R" && scheme.installment_frequency) {
        setInstallmentFrequency(scheme.installment_frequency)
        setRdPenalRate(String(scheme.penal_rate || 0))
      }
    }
  }

  // Look up the interest policy whenever the scheme, period or member changes.
  // No policy: the scheme's rate applies, as before.
  const policySchemeId = selectedScheme?.scheme_id
  const policySchemeRate = selectedScheme?.interest_rate
  const policyMemberNo = memberInfo?.membership_no
  useEffect(() => {
    const months = Number(periodMonths) || 0
    const days = Number(periodDays) || 0
    if (depositType !== "TERM" || !policySchemeId || (months <= 0 && days <= 0)) {
      setAppliedPolicy(null)
      setPolicyMember(null)
      setPolicyStatus("idle")
      if (depositType === "TERM" && policySchemeRate != null) setRateOfInterest(String(policySchemeRate))
      return
    }
    let cancelled = false
    setPolicyStatus("loading")
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({
          scheme_id: String(policySchemeId),
          period_months: String(months),
          period_days: String(days),
          membership_no: policyMemberNo ? String(policyMemberNo) : "",
        })
        const res = await fetch(`/api/deposits/interest-policy?${qs}`, { credentials: "include" })
        const data = await res.json()
        if (cancelled) return
        if (!res.ok) throw new Error(data.error)
        const policy: AppliedPolicy | null = data.policy ?? null
        setAppliedPolicy(policy)
        setPolicyMember(data.member ?? null)
        setRateOfInterest(String(policy ? policy.interest_rate : policySchemeRate ?? ""))
        if (policy) setPrematurePenalRate(String(policy.premature_penal_rate))
        setPolicyStatus("done")
      } catch {
        if (cancelled) return
        setAppliedPolicy(null)
        setPolicyMember(null)
        setRateOfInterest(String(policySchemeRate ?? ""))
        setPolicyStatus("error")
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [depositType, policySchemeId, policySchemeRate, policyMemberNo, periodMonths, periodDays])

  // Resolve the deposit period against the opening date using real calendar month lengths
  // (28/29/30/31 days), rather than assuming every month is 30 days.
  const getPeriodEndInfo = (months: number, days: number) => {
    const base = openingDate ? new Date(openingDate) : new Date()
    const start = new Date(base)
    const end = new Date(base)
    end.setMonth(end.getMonth() + months)
    end.setDate(end.getDate() + days)
    const totalDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
    return { endDate: end, totalDays }
  }

  // Calculate maturity
  const calculateMaturity = () => {
    const amt = Number(depositAmount) || 0
    const months = Number(periodMonths) || 0
    const days = Number(periodDays) || 0
    const rate = Number(rateOfInterest) || 0

    if (amt <= 0 || rate <= 0 || (months <= 0 && days <= 0)) return null

    // Policy deposits: same calculation the server uses (compounding, interest rounding method)
    if (appliedPolicy && openingDate) {
      const r = computeTermMaturity({
        principal: amt,
        annualRate: rate,
        openDate: openingDate,
        months,
        days,
        compounding: appliedPolicy.compounding_frequency,
        interestRounding: appliedPolicy.interest_rounding,
        cumulative: interestPayoutFrequency === "ON_MATURITY",
      })
      return { interest: r.interest, maturityAmount: r.maturityAmount, maturityDate: r.maturityDate }
    }

    const { endDate: matDate, totalDays } = getPeriodEndInfo(months, days)
    const interest = Math.round((amt * rate * totalDays) / (365 * 100))
    const maturity = amt + interest

    return {
      interest: Math.round(interest * 100) / 100,
      // Nearest rounding: round to the nearest whole number (0.50 and above rounds up)
      maturityAmount: Math.round(maturity),
      maturityDate: matDate.toISOString().split("T")[0],
    }
  }
  // DD-MM-YYYY (shared helper: plain dates are not shifted by the timezone)
  const formatDate = (date) => formatDisplayDate(date, "");

  const maturityCalc = depositType === "TERM" ? calculateMaturity() : null

  // Interest Calculation Chart: period-wise breakdown of the interest the system stores for
  // this deposit, worked out by the same rules as open-account (lib/fd-interest-chart).
  // Recomputed on every render, so it follows amount, rate, tenure and payout frequency.
  const interestChart: InterestChart | null =
    depositType === "TERM" && maturityCalc && openingDate
      ? buildInterestChart({
          principal: Number(depositAmount) || 0,
          annualRate: Number(rateOfInterest) || 0,
          openDate: openingDate,
          months: Number(periodMonths) || 0,
          days: Number(periodDays) || 0,
          payoutFrequency: interestPayoutFrequency,
          policy: appliedPolicy,
        })
      : null
  const payoutFreqLabel = interestPayoutFrequency.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
  const interestChartDescription = !interestChart
    ? ""
    : interestChart.kind === "COMPOUNDED"
      ? `Interest compounded ${labelOf(COMPOUNDING_FREQUENCIES, interestChart.compounding).toLowerCase()} and paid with the principal at maturity. Interest Rounding (${labelOf(INTEREST_ROUNDING, appliedPolicy?.interest_rounding)}) is applied once, to the total.`
      : interestChart.kind === "PERIODIC"
        ? `Simple interest paid ${payoutFreqLabel.toLowerCase()}; the last period carries the rounding difference so the total matches the deposit's interest.`
        : "Simple interest, paid in full with the principal at maturity."

  // Prints the Interest Calculation Chart as a clean, standalone page (no popup controls).
  // Rendered into a hidden iframe so the app layout and dialog never appear in print.
  const handlePrintInterestChart = () => {
    if (!interestChart) return
    const esc = (v: unknown) =>
      String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!)
    const inr = (n: number) => formatCurrency(n)
    const freqLabel = payoutFreqLabel
    const period = [
      Number(periodMonths) > 0 ? `${Number(periodMonths)} month${Number(periodMonths) === 1 ? "" : "s"}` : "",
      Number(periodDays) > 0 ? `${Number(periodDays)} day${Number(periodDays) === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(" ") || "---"

    const details: [string, string][] = [
      ["Member Name", memberInfo?.full_name || "---"],
      ["Membership No", memberInfo?.membership_no || "---"],
      ["Scheme", selectedScheme ? `${selectedScheme.scheme_name} - ${depositTypeLabel(selectedScheme.deposit_type)}` : "---"],
      ["Deposit Amount", inr(Number(depositAmount))],
      ["Rate of Interest", `${Number(rateOfInterest) || selectedScheme?.interest_rate || 0}% p.a.`],
      ["Deposit Period", period],
      ["Opening Date", openingDate ? formatDisplayDate(openingDate) : "---"],
      ["Maturity Date", maturityCalc?.maturityDate ? formatDate(maturityCalc.maturityDate) : "---"],
      ["Payout Frequency", freqLabel],
      ["Total Interest", inr(interestChart.totalInterest)],
      ["Interest Paid Before Maturity", inr(interestChart.interestPaidBeforeMaturity)],
      ["Maturity Amount Payable", inr(interestChart.maturityAmountPayable)],
    ]

    const rows = interestChart.rows
      .map(
        (r) =>
          `<tr><td>${esc(r.period)}</td><td>${esc(formatDate(r.fromDate))} – ${esc(formatDate(r.toDate))}</td><td class="num">${esc(r.days)}</td><td class="num">${esc(inr(r.openingAmount))}</td><td class="num">${esc(r.rate)}%</td><td class="num">${esc(inr(r.interest))}</td><td class="num">${esc(inr(r.cumulativeInterest))}</td></tr>`
      )
      .join("")

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Interest Calculation Chart</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; margin: 0; }
  h1 { font-size: 18px; margin: 0 0 2px; }
  .sub { color: #555; margin: 0 0 14px; }
  .rpt-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 4px; }
  .details { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; border: 1px solid #ccc; border-radius: 6px; padding: 10px 12px; margin-bottom: 14px; }
  .details div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px dotted #ddd; padding: 3px 0; }
  .details span:first-child { color: #555; }
  .details span:last-child { font-weight: 600; text-align: right; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th, td { border: 1px solid #bbb; padding: 6px 8px; text-align: left; }
  th { background: #f1f1f1; font-weight: 700; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  tfoot td { font-weight: 700; background: #fafafa; }
  .foot { margin-top: 12px; color: #777; font-size: 10px; }
</style></head><body>
<div class="rpt-head"><div>
<h1>Interest Calculation Chart</h1>
<p class="sub">${esc(interestChartDescription)}</p>
</div>${reportLogoImgHtml()}</div>
<div class="details">${details.map(([k, v]) => `<div><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join("")}</div>
<table>
  <thead><tr><th>Period</th><th>From – To</th><th class="num">Days</th><th class="num">Opening Amount</th><th class="num">Rate</th><th class="num">Interest</th><th class="num">Cumulative Interest</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td colspan="5">Total Interest</td><td class="num">${esc(inr(interestChart.totalInterest))}</td><td></td></tr></tfoot>
</table>
<p class="foot">Printed on ${esc(formatDate(new Date()))}. Figures are indicative until the deposit is created.</p>
</body></html>`

    const iframe = document.createElement("iframe")
    iframe.setAttribute("aria-hidden", "true")
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden"
    document.body.appendChild(iframe)
    const doc = iframe.contentDocument
    const win = iframe.contentWindow
    if (!doc || !win) {
      iframe.remove()
      return
    }
    doc.open()
    doc.write(html)
    doc.close()
    const cleanup = () => setTimeout(() => iframe.remove(), 500)
    win.addEventListener("afterprint", cleanup, { once: true })
    setTimeout(() => {
      win.focus()
      win.print()
      // Fallback for browsers that don't fire afterprint on iframes
      setTimeout(() => iframe.isConnected && iframe.remove(), 60000)
    }, 50)
  }

  // Compute total days for display using actual calendar days in the selected period
  const totalDays = getPeriodEndInfo(Number(periodMonths) || 0, Number(periodDays) || 0).totalDays

  // Deposit Period unit as configured on the selected scheme (defaults to MONTHS when no scheme is selected)
  const periodUnit = selectedScheme?.period_unit || "MONTHS"

  // Payout Frequency options depend on period_unit and, for MONTHS, on the selected term
  const payoutFrequencyOptions = getPayoutFrequencyOptions(periodUnit, Number(periodMonths) || 0)

  // Reset the selected Payout Frequency if it is no longer valid for the current period_unit/term
  useEffect(() => {
    const validValues = payoutFrequencyOptions.map((o) => o.value)
    if (!validValues.includes(interestPayoutFrequency)) {
      setInterestPayoutFrequency("ON_MATURITY")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodUnit, periodMonths])

  // Compute maturity date for RD too
  const rdMaturityDate = (() => {
    if (depositType !== "RECURRING") return null
    const months = Number(periodMonths) || 0
    const days = Number(periodDays) || 0
    if (months <= 0 && days <= 0) return null
    const d = new Date(openingDate)
    d.setMonth(d.getMonth() + months)
    d.setDate(d.getDate() + days)
    return d.toISOString().split("TERM")[0]
  })()

  const handleSubmit = async () => {
    if (!memberInfo || !selectedScheme) return
    const totals = nomineeTotals(nominees)
    if (!totals.ok) {
      popup.warning(`Nominee percentages must add up to exactly 100% (currently ${totals.total}%).`)
      return
    }
    setIsSubmitting(true)

    try {
      const body: any = {
        membership_no: memberInfo.membership_no,
        scheme_id: selectedScheme.scheme_id,
        deposit_type: depositType,
        // The server checks the scheme belongs to this category
        category: selectedScheme.category_id,
        deposit_amount: Number(depositAmount) || 0,
        period_months: Number(periodMonths) || 0,
        period_days: Number(periodDays) || 0,
        account_open_date: openingDate,
        rate_of_interest: Number(rateOfInterest) || selectedScheme.interest_rate,
        auto_renewal: autoRenewal,
        renewal_period_months: Number(renewalPeriodMonths) || 0,
        renewal_period_days: Number(renewalPeriodDays) || 0,
        renewal_with_interest: renewalWithInterest,
        interest_payout_frequency: interestPayoutFrequency,
        interest_calc_method: interestCalcMethod,
        premature_penal_rate: Number(prematurePenalRate) || 0,
        tds_applicable: tdsApplicable,
        nominees,
      }

      if (depositType === "RECURRING") {
        body.installment_amount = Number(installmentAmount) || 0
        body.installment_frequency = installmentFrequency
        body.number_of_installments = Number(numberOfInstallments) || 0
        body.penal_rate = Number(rdPenalRate) || 0
      }

      const res = await fetch("/api/deposits/open-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setSuccessInfo({
          account_number: data.account_number,
          maturity_date: data.maturity_date,
          maturity_amount: data.maturity_amount,
          deposit_amount: data.deposit_amount,
          installment_amount: data.installment_amount,
        })
      } else {
        popup.error(data.error || "Failed to create deposit account")
      }
    } catch {
      popup.error("Network error. Please try again.")
    } finally {
      setIsSubmitting(false)
    }
  }

  const depositTypeLabel = (type: string) => {
    switch (type) {
      case "T": return "Term Deposit (FD)"
      case "R": return "Recurring Deposit (RD)"
      case "P": return "Pigmy Deposit"
      default: return type
    }
  }

  return (
    <DashboardWrapper>
      <div className="">
        <div className="">
          <main className="flex-1 overflow-y-auto bg-background p-2">
            {/* Header */}
            <div className="mb-6 flex items-center gap-4">
              <Button variant="ghost" size="icon" onClick={() => router.push("/fixed-deposits")}>
                <ArrowLeft className="h-5 w-5" />
              </Button>
              <div>
                <h1 className="text-3xl font-bold tracking-tight text-foreground">Create Deposit</h1>
                <p className="text-muted-foreground">Open a new deposit account for a member</p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              {/* Left Column - Form */}
              <div className="space-y-6 lg:col-span-2">
                {/* Step 1: Member Search */}
                <Card>
                  <CardHeader>
                     <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-700">
                        1
                      </div>
                      <div>
                    <CardTitle className="flex items-center gap-2 text-lg">
                      Select Member
                    </CardTitle>
                    <CardDescription>Search by membership number</CardDescription>
                    </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          placeholder="Enter membership number..."
                          className="pl-10"
                          value={memberSearch}
                          onChange={(e) => {
                            setMemberSearch(e.target.value)
                            if (memberInfo) {
                              setMemberInfo(null)
                              setMemberError("")
                              setSavingsAccounts([])
                            }
                          }}
                          onBlur={handleMemberBlur}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") searchMember()
                          }}
                        />
                      </div>
                      <Button
                        variant="outline"
                        onClick={() => setSearchDialogOpen(true)}
                        className="gap-2 bg-transparent"
                      >
                        <Search className="h-4 w-4" />
                        Search
                      </Button>
                    </div>

                    {isSearching && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Loading member details...
                      </div>
                    )}

                    {memberError && (
                      <p className="text-sm text-destructive">{memberError}</p>
                    )}

                    {/* {memberInfo && (
                      <div className="rounded-lg border border-border bg-muted/50 p-4">
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          <div>
                            <span className="text-muted-foreground">Name:</span>
                            <p className="font-medium">{memberInfo.full_name}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Membership No:</span>
                            <p className="font-mono font-medium">{memberInfo.membership_no}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Father Name:</span>
                            <p className="font-medium">{memberInfo.father_name || "---"}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Mobile:</span>
                            <p className="font-medium">{memberInfo.mobile_no || "---"}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">DOB:</span>
                            <p className="font-medium">{formatDisplayDate(memberInfo.date_of_birth, "---")}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Status:</span>
                            <Badge
                              variant={memberInfo.status?.toUpperCase() === "ACTIVE" ? "default" : "secondary"}
                              className={memberInfo.status?.toUpperCase() === "ACTIVE" ? "bg-teal-100 text-teal-700" : ""}
                            >
                              {memberInfo.status}
                            </Badge>
                          </div>
                        </div>
                      </div>
                    )} */}
                  </CardContent>
                </Card>

                {/* Step 2: Select Scheme */}
                <Card>
                  <CardHeader>
                     <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-700">
                        2
                      </div>
                      <div>
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Banknote className="h-5 w-5" />
                      Select Deposit Scheme
                    </CardTitle>
                    <CardDescription>Choose the deposit scheme for this account</CardDescription>
                    </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <Label>Deposit Category</Label>
                      <Select value={schemeCategory} onValueChange={handleCategorySelect} disabled={!memberInfo}>
                        <SelectTrigger>
                          <SelectValue placeholder={!memberInfo ? "Search a member first" : "Select a deposit category"} />
                        </SelectTrigger>
                        <SelectContent>
                          {DEPOSIT_SCHEME_CATEGORIES.map((c) => (
                            <SelectItem key={c.id} value={String(c.id)}>
                              {c.name} ({schemes.filter((s) => Number(s.category_id) === c.id).length})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Deposit Scheme</Label>
                      <Select
                        value={selectedScheme ? String(selectedScheme.scheme_id) : ""}
                        onValueChange={handleSchemeSelect}
                        disabled={!memberInfo || !schemeCategory}
                      >
                        <SelectTrigger>
                          <SelectValue
                            placeholder={
                              !memberInfo
                                ? "Search a member first"
                                : !schemeCategory
                                  ? "Select a deposit category first"
                                  : categorySchemes.length === 0
                                    ? "No active schemes in this category"
                                    : "Select a deposit scheme"
                            }
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {categorySchemes.map((s) => (
                            <SelectItem key={s.scheme_id} value={String(s.scheme_id)}>
                              {s.scheme_name} - {depositTypeLabel(s.deposit_type)}
                              {/* {s.scheme_name} - {depositTypeLabel(s.deposit_type)} ({s.interest_rate}%) */}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* {selectedScheme && (
                      <div className="rounded-lg border border-border bg-muted/50 p-4 text-sm">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="font-semibold">{selectedScheme.scheme_name}</span>
                          <Badge variant="outline">{depositTypeLabel(selectedScheme.deposit_type)}</Badge>
                        </div>
                        {selectedScheme.scheme_description && (
                          <p className="mb-2 text-muted-foreground">{selectedScheme.scheme_description}</p>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="text-muted-foreground">Interest Rate:</span>
                            <span className="ml-1 font-medium">{selectedScheme.interest_rate}%</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Min Deposit:</span>
                            <span className="ml-1 font-medium">
                              {formatCurrency(selectedScheme.minimum_deposit)}
                            </span>
                          </div>
                          {selectedScheme.maximum_deposit > 0 && (
                            <div>
                              <span className="text-muted-foreground">Max Deposit:</span>
                              <span className="ml-1 font-medium">
                                {formatCurrency(selectedScheme.maximum_deposit)}
                              </span>
                            </div>
                          )}
                          <div>
                            <span className="text-muted-foreground">Interest Freq:</span>
                            <span className="ml-1 font-medium">{selectedScheme.interest_frequency}</span>
                          </div>
                        </div>
                      </div>
                    )} */}
                  </CardContent>
                </Card>

                {/* Step 3: Deposit Details */}
                <Card>
                  <CardHeader>
                     <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-700">
                        3
                      </div>
                      <div>
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Calendar className="h-5 w-5" />
                      Deposit Details
                    </CardTitle>
                    <CardDescription>Enter the deposit amount, period, and configuration</CardDescription>
                      </div>
                      </div>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    {/* Common fields for all deposit types */}
                    <div>
                      {/* <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Basic Details</h4> */}
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="opening-date">Effective Date</Label>
                          <Input
                            id="opening-date"
                            type="date"
                            value={openingDate}
                            onChange={(e) => setOpeningDate(e.target.value)}
                            disabled
                            // disabled={!selectedScheme}
                          />
                        </div>
                        {/* <div className="space-y-2">
                          <Label htmlFor="interest-rate">Interest Rate (%)</Label>
                          <Input
                            id="interest-rate"
                            type="number"
                            step="0.01"
                            value={rateOfInterest}
                            onChange={(e) => setRateOfInterest(e.target.value)}
                            disabled
                            // disabled={!selectedScheme}
                          />
                        </div> */}
                      </div>
                    </div>

                    {/* ========= TERM DEPOSIT (FD) ========= */}
                    {depositType === "TERM" && (
                      <>
                        {/* Interest policy that applies (set in Settings → Interest Policy Configuration) */}
                        {policyStatus !== "idle" && (
                          <div
                            className={`rounded-lg border p-3 text-sm ${
                              appliedPolicy
                                ? "border-teal-200 bg-teal-50/60 dark:border-teal-800 dark:bg-teal-950/30"
                                : "border-border bg-muted/40"
                            }`}
                          >
                            {policyStatus === "loading" ? (
                              <span className="flex items-center gap-2 text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin" /> Finding interest policy…
                              </span>
                            ) : (
                              <>
                              {/* Age on the opening date → interest category → rate */}
                              <div className="mb-2 grid grid-cols-3 gap-2 rounded-md border bg-background/70 p-2 text-xs">
                                <div>
                                  <p className="text-muted-foreground">Member Age (on {formatDisplayDate(openingDate)})</p>
                                  <p className="font-semibold">
                                    {policyMember?.age != null ? `${policyMember.age} years` : "Date of birth not on record"}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-muted-foreground">Interest Category</p>
                                  <p className={`font-semibold ${appliedPolicy?.interest_category === "SENIOR_CITIZEN" ? "text-teal-700" : ""}`}>
                                    {appliedPolicy?.interest_category === "SENIOR_CITIZEN" ? "Senior Citizen" : "Regular"}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-muted-foreground">Interest Rate</p>
                                  <p className="font-semibold">
                                    {Number(rateOfInterest) || 0}% p.a.
                                    {appliedPolicy?.senior_citizen_applied && appliedPolicy.senior_additional_rate > 0
                                      ? ` (${appliedPolicy.regular_rate}% + ${appliedPolicy.senior_additional_rate}%)`
                                      : ""}
                                  </p>
                                </div>
                              </div>
                              {appliedPolicy ? (
                              <div className="space-y-1">
                                <p className="font-medium text-teal-800 dark:text-teal-300">
                                  Interest policy: {appliedPolicy.policy_name} (v{appliedPolicy.version_no})
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {appliedPolicy.senior_benefit_enabled
                                    ? appliedPolicy.senior_citizen_applied
                                      ? `Senior citizen benefit applied (age ${appliedPolicy.senior_min_age}+)`
                                      : `Senior citizen benefit from age ${appliedPolicy.senior_min_age}${policyMember?.age == null ? " — date of birth needed" : " — not eligible"}`
                                    : "No senior citizen benefit in this policy"}
                                  {" · "}Tenure {appliedPolicy.tenure_days} days
                                  {" · "}Compounding: {labelOf(COMPOUNDING_FREQUENCIES, appliedPolicy.compounding_frequency)}
                                  {appliedPolicy.compounding_frequency !== "NONE" && interestPayoutFrequency !== "ON_MATURITY"
                                    ? " (not applied: interest is paid out periodically)"
                                    : ""}
                                  {" · "}Interest rounding: {labelOf(INTEREST_ROUNDING, appliedPolicy.interest_rounding)}
                                  {" · "}Premature closure:{" "}
                                  {appliedPolicy.premature_closure_allowed
                                    ? `allowed${appliedPolicy.premature_lock_in_days ? ` after ${appliedPolicy.premature_lock_in_days} days` : ""}, penal ${appliedPolicy.premature_penal_rate}% of interest`
                                    : "not allowed"}
                                </p>
                              </div>
                              ) : (
                              <p className="text-xs text-muted-foreground">
                                {policyStatus === "error"
                                  ? "Could not check the interest policy; the scheme rate is shown."
                                  : "No interest policy covers this scheme and tenure; the scheme rate applies."}
                              </p>
                              )}
                              </>
                            )}
                          </div>
                        )}
                        {/* Amount */}
                        <div>
                          {/* <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Deposit Amount</h4> */}
                          <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2 ">
                            <Label htmlFor="deposit-amount">Amount</Label>
                            <Input
                              id="deposit-amount"
                              type="amount"
                              placeholder={`Min: ${formatCurrency(selectedScheme?.minimum_deposit)} | Max: ${formatCurrency(selectedScheme?.maximum_deposit)}`}
                              value={depositAmount}
                              onChange={(e) => setDepositAmount(e.target.value)}
                            />
                            {selectedScheme && (Number(depositAmount) < Number(selectedScheme.minimum_deposit) || (Number(selectedScheme.maximum_deposit) > 0 && Number(depositAmount) > Number(selectedScheme.maximum_deposit))) && depositAmount && (
                              <p className="text-xs text-destructive">
                                Amount must be between {formatCurrency(selectedScheme.minimum_deposit)} and {formatCurrency(selectedScheme.maximum_deposit)}
                              </p>
                            )}
                          </div>
                          </div>
                        </div>

                        {/* Period */}
                        <div>
                          {/* <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Deposit Period</h4> */}
                          <div className="grid grid-cols-2 gap-4">
                            {periodUnit === "DAYS" ? (
                              <div className="space-y-2">
                                <Label htmlFor="period-days">Period (Days)</Label>
                                <Input
                                  id="period-days"
                                  type="number"
                                  placeholder="0"
                                  value={periodDays}
                                  onChange={(e) => setPeriodDays(e.target.value)}
                                />
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <Label htmlFor="period-months">Period (Months)</Label>
                                <Input
                                  id="period-months"
                                  type="number"
                                  placeholder="0"
                                  value={periodMonths}
                                  onChange={(e) => setPeriodMonths(e.target.value)}
                                />
                              </div>
                            )}
                            <div className="space-y-2">
                              <Label>Total Days</Label>
                              <Input
                                value={totalDays > 0 ? String(totalDays) : ""}
                                readOnly
                                className="bg-muted"
                                placeholder="--"
                              />
                            </div>
                          </div>
                          {selectedScheme && totalDays > 0 && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              Scheme period: {periodUnit === "DAYS"
                                ? `${selectedScheme.minimum_period_days}d to ${selectedScheme.maximum_period_days}d`
                                : `${selectedScheme.minimum_period_months}m to ${selectedScheme.maximum_period_months}m`}
                            </p>
                          )}
                          {maturityCalc && (
                            <div className="mt-2 flex items-center gap-2 rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-sm dark:border-teal-800 dark:bg-teal-950">
                              <Info className="h-4 w-4 text-teal-600" />
                              <span className="text-teal-700 dark:text-teal-300">
                                Maturity Date: <span className="font-semibold">{formatDate(maturityCalc.maturityDate)}</span>
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Interest Configuration */}
                        <div>
                          {/* <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Interest Configuration</h4> */}
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>Interest Payout Frequency</Label>
                              <Select
                                value={interestPayoutFrequency}
                                onValueChange={setInterestPayoutFrequency}
                                disabled={payoutFrequencyOptions.length <= 1}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Select frequency" />
                                </SelectTrigger>
                                <SelectContent>
                                  {payoutFrequencyOptions.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            {/* <div className="space-y-2">
                              <Label>Calculation Method</Label>
                              <Select value={interestCalcMethod} onValueChange={setInterestCalcMethod}>
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="SIMPLE">Simple Interest</SelectItem>
                                  <SelectItem value="COMPOUND">Compound Interest</SelectItem>
                                  <SelectItem value="DAILY_PRODUCT">Daily Product</SelectItem>
                                </SelectContent>
                              </Select>
                            </div> */}
                          </div>
                        </div>

                        {/* Auto Renewal */}
                        <div>
                          <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground uppercase tracking-wide">
                            <RefreshCw className="h-3.5 w-3.5" />
                            Auto Renewal Options
                          </h4>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="rounded-lg border border-border p-4 space-y-4">
                              <div className="flex items-center justify-between">
                                <div>
                                  <Label htmlFor="auto-renewal" className="cursor-pointer">Auto Renewal on Maturity</Label>
                                  <p className="text-xs text-muted-foreground">
                                    {selectedScheme?.auto_renewal_allowed ? "Allowed by scheme" : "Not allowed by scheme"}
                                  </p>
                                </div>
                                <Switch
                                  id="auto-renewal"
                                  checked={autoRenewal}
                                  onCheckedChange={setAutoRenewal}
                                  disabled={!selectedScheme?.auto_renewal_allowed}
                                />
                              </div>
                              {autoRenewal && (
                                <>
                                  <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                      <Label htmlFor="renewal-months">Renewal Period (Months)</Label>
                                      <Input
                                        id="renewal-months"
                                        type="number"
                                        placeholder="Same as original"
                                        value={renewalPeriodMonths}
                                        onChange={(e) => setRenewalPeriodMonths(e.target.value)}
                                      />
                                    </div>
                                    <div className="space-y-2">
                                      <Label htmlFor="renewal-days">Renewal Period (Days)</Label>
                                      <Input
                                        id="renewal-days"
                                        type="number"
                                        placeholder="Same as original"
                                        value={renewalPeriodDays}
                                        onChange={(e) => setRenewalPeriodDays(e.target.value)}
                                      />
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <div>
                                      <Label htmlFor="renewal-interest" className="cursor-pointer">Renew with Interest</Label>
                                      <p className="text-xs text-muted-foreground">Include accrued interest in renewal amount</p>
                                    </div>
                                    <Switch
                                      id="renewal-interest"
                                      checked={renewalWithInterest}
                                      onCheckedChange={setRenewalWithInterest}
                                    />
                                  </div>
                                </>
                              )}
                            </div>
                            
                            <div className="rounded-lg border border-border p-4 space-y-2">
                              <div className="flex items-center justify-between">
                                <Label>TDS Applicable</Label>
                                <Switch
                                  checked={tdsApplicable}
                                  onCheckedChange={setTdsApplicable}
                                />
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {tdsApplicable ? "TDS will be deducted as per applicable rates" : "No TDS deduction"}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Premature & TDS */}
                        {/* <div>
                          <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground uppercase tracking-wide">
                            <Shield className="h-3.5 w-3.5" />
                            Closure & Tax
                          </h4>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="rounded-lg border border-border p-4 space-y-2">
                              <div className="flex items-center justify-between">
                                <Label>Premature Closure</Label>
                                <Badge variant={prematureClosureAllowed ? "default" : "secondary"}
                                  className={prematureClosureAllowed ? "bg-teal-100 text-teal-700" : ""}>
                                  {prematureClosureAllowed ? "Allowed" : "Not Allowed"}
                                </Badge>
                              </div>
                              {prematureClosureAllowed && (
                                <div className="space-y-1">
                                  <Label htmlFor="penal-rate" className="text-xs">Penal Rate (%)</Label>
                                  <Input
                                    id="penal-rate"
                                    type="number"
                                    step="0.01"
                                    value={prematurePenalRate}
                                    onChange={(e) => setPrematurePenalRate(e.target.value)}
                                    className="h-8"
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                        </div> */}

                        {/* Nominee */}
                        <div>
                          <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Nominee Details (Optional)</h4>
                          <NomineeEditor
                            nominees={nominees}
                            onChange={setNominees}
                            asOfDate={openingDate || undefined}
                            excludeMembershipNo={memberInfo?.membership_no}
                            excludeMessage="The deposit holder cannot be their own nominee."
                            showMemberSearch
                          />
                        </div>
                      </>
                    )}

                    {/* ========= RECURRING DEPOSIT (RD) ========= */}
                    {depositType === "RECURRING" && (
                      <>
                        <div>
                          <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Installment Details</h4>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label htmlFor="installment-amount">Installment Amount</Label>
                              <Input
                                id="installment-amount"
                                type="amount"
                                placeholder={`Min: ${formatCurrency(selectedScheme?.minimum_installment_amount)}`}
                                value={installmentAmount}
                                onChange={(e) => setInstallmentAmount(e.target.value)}
                              />
                              {selectedScheme && installmentAmount && (Number(installmentAmount) < Number(selectedScheme.minimum_installment_amount) || (Number(selectedScheme.maximum_installment_amount) > 0 && Number(installmentAmount) > Number(selectedScheme.maximum_installment_amount))) && (
                                <p className="text-xs text-destructive">
                                  Amount must be between {formatCurrency(selectedScheme.minimum_installment_amount)} and {formatCurrency(selectedScheme.maximum_installment_amount)}
                                </p>
                              )}
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="installment-freq">Frequency</Label>
                              <Select value={installmentFrequency} onValueChange={setInstallmentFrequency}>
                                <SelectTrigger id="installment-freq">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="MONTHLY">Monthly</SelectItem>
                                  <SelectItem value="WEEKLY">Weekly</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                          </div>
                        </div>

                        <div>
                          <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Period & Schedule</h4>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label htmlFor="num-installments">Number of Installments</Label>
                              <Input
                                id="num-installments"
                                type="number"
                                placeholder="Enter number"
                                value={numberOfInstallments}
                                onChange={(e) => setNumberOfInstallments(e.target.value)}
                              />
                            </div>
                            {periodUnit === "DAYS" ? (
                              <div className="space-y-2">
                                <Label htmlFor="period-days-rd">Period (Days)</Label>
                                <Input
                                  id="period-days-rd"
                                  type="number"
                                  placeholder="0"
                                  value={periodDays}
                                  onChange={(e) => setPeriodDays(e.target.value)}
                                />
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <Label htmlFor="period-months-rd">Period (Months)</Label>
                                <Input
                                  id="period-months-rd"
                                  type="number"
                                  placeholder="0"
                                  value={periodMonths}
                                  onChange={(e) => setPeriodMonths(e.target.value)}
                                />
                              </div>
                            )}
                          </div>
                          <div className="mt-4 grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>Total Days</Label>
                              <Input
                                value={totalDays > 0 ? String(totalDays) : ""}
                                readOnly
                                className="bg-muted"
                                placeholder="--"
                              />
                            </div>
                          </div>
                          {rdMaturityDate && (
                            <div className="mt-2 flex items-center gap-2 rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-sm dark:border-teal-800 dark:bg-teal-950">
                              <Info className="h-4 w-4 text-teal-600" />
                              <span className="text-teal-700 dark:text-teal-300">
                                Maturity Date: <span className="font-semibold">{formatDisplayDate(rdMaturityDate)}</span>
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Interest & Penalties */}
                        <div>
                          <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Interest & Penalties</h4>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>Interest Payout</Label>
                              <Select
                                value={interestPayoutFrequency}
                                onValueChange={setInterestPayoutFrequency}
                                disabled={payoutFrequencyOptions.length <= 1}
                              >
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {payoutFrequencyOptions.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="rd-penal-rate">Delayed Installment Penal Rate (%)</Label>
                              <Input
                                id="rd-penal-rate"
                                type="number"
                                step="0.01"
                                value={rdPenalRate}
                                onChange={(e) => setRdPenalRate(e.target.value)}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Nominee for RD */}
                        <div>
                          <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Nominee Details (Optional)</h4>
                          <NomineeEditor
                            nominees={nominees}
                            onChange={setNominees}
                            asOfDate={openingDate || undefined}
                            excludeMembershipNo={memberInfo?.membership_no}
                            excludeMessage="The deposit holder cannot be their own nominee."
                          />
                        </div>
                      </>
                    )}

                    {/* ========= PIGMY DEPOSIT ========= */}
                    {depositType === "PIGMY" && (
                      <>
                        <div>
                          <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Collection Details</h4>
                          <div className="space-y-2">
                            <Label htmlFor="daily-amount">Minimum Daily Collection Amount</Label>
                            <Input
                              id="daily-amount"
                              type="amount"
                              placeholder="Enter minimum daily amount"
                              value={depositAmount}
                              onChange={(e) => setDepositAmount(e.target.value)}
                            />
                          </div>
                        </div>
                        <div>
                          <h4 className="mb-3 text-sm font-semibold text-muted-foreground uppercase tracking-wide">Nominee Details (Optional)</h4>
                          <NomineeEditor
                            nominees={nominees}
                            onChange={setNominees}
                            asOfDate={openingDate || undefined}
                            excludeMembershipNo={memberInfo?.membership_no}
                            excludeMessage="The deposit holder cannot be their own nominee."
                          />
                        </div>
                      </>
                    )}

                    {!selectedScheme && (
                      <p className="text-center text-sm text-muted-foreground">Select a scheme above to enter deposit details</p>
                    )}
                  </CardContent>
                </Card>

                {/* Submit */}
                <div className="flex gap-3">
                  <Button variant="outline" onClick={() => router.push("/fixed-deposits")}>
                    Cancel
                  </Button>
                  <Button
                    onClick={handleSubmit}
                    disabled={!memberInfo || !selectedScheme || isSubmitting}
                    className="gap-2"
                  >
                    {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {isSubmitting ? "Creating..." : "Create Deposit Account"}
                  </Button>
                </div>
              </div>

              {/* Right Column - Summary */}
              <div className="space-y-6">

                {/* Member Summary — shared card and View Member Details popup (bank's perspective) */}
                <MemberSummaryCard memberInfo={memberInfo} />

                {/* Quick Info */}
                {/* <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Deposit Types</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <div className="rounded-lg border border-border p-3">
                      <p className="font-medium">Term Deposit (FD)</p>
                      <p className="text-muted-foreground">Lump sum deposit for a fixed period with guaranteed returns.</p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="font-medium">Recurring Deposit (RD)</p>
                      <p className="text-muted-foreground">Regular monthly installments for a fixed period.</p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="font-medium">Pigmy Deposit</p>
                      <p className="text-muted-foreground">Daily collection based deposit scheme.</p>
                    </div>
                  </CardContent>
                </Card> */}
                {selectedScheme && (
                  <Card>
                    <CardHeader className="">
                      <CardTitle className="flex items-center gap-2 text-lg">
                        <Wallet className="h-5 w-5" />
                        {selectedScheme.scheme_name}
                      </CardTitle>
                      <CardDescription>
                        ({depositTypeLabel(selectedScheme.deposit_type)})
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3 max-h-[400px] overflow-y-auto">
                      <div className="rounded-lg border border-border bg-muted/50 p-4 text-sm">
                        {/* <div className="mb-2 flex items-center justify-between">
                          <span className="font-semibold">{selectedScheme.scheme_name}</span>
                          <Badge variant="outline">{depositTypeLabel(selectedScheme.deposit_type)}</Badge>
                        </div> */}
                        {selectedScheme.scheme_description && (
                          <p className="mb-2 text-muted-foreground">{selectedScheme.scheme_description}</p>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="text-muted-foreground">Interest Rate:</span>
                            <span className="ml-1 font-medium">{selectedScheme.interest_rate}%</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Min Deposit:</span>
                            <span className="ml-1 font-medium">
                              {formatCurrency(selectedScheme.minimum_deposit)}
                            </span>
                          </div>
                          {selectedScheme.maximum_deposit > 0 && (
                            <div>
                              <span className="text-muted-foreground">Max Deposit:</span>
                              <span className="ml-1 font-medium">
                                {formatCurrency(selectedScheme.maximum_deposit)}
                              </span>
                            </div>
                          )}
                          <div>
                            <span className="text-muted-foreground">Interest Freq:</span>
                            <span className="ml-1 font-medium">{selectedScheme.interest_frequency}</span>
                          </div>
                        </div>
                      </div>
                      </CardContent>
                    </Card>
                    )
                    }
                

                {memberInfo && (
                  <Card>
                    <CardHeader className="">
                      <CardTitle className="flex items-center gap-2 text-lg">
                        <Wallet className="h-5 w-5" />
                        Savings Accounts
                      </CardTitle>
                      <CardDescription>
                        {memberInfo.full_name} ({memberInfo.membership_no})
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3 max-h-[400px] overflow-y-auto">
                      {isFetchingSavings && (
                        <div className="flex items-center justify-center py-6">
                          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                          <span className="ml-2 text-sm text-muted-foreground">Loading accounts...</span>
                        </div>
                      )}

                      {!isFetchingSavings && savingsAccounts.length === 0 && (
                        <div className="rounded-lg border border-dashed border-border p-4 text-center">
                          <Wallet className="mx-auto h-8 w-8 text-muted-foreground/50" />
                          <p className="mt-2 text-sm text-muted-foreground">No savings accounts found</p>
                        </div>
                      )}

                      {!isFetchingSavings && savingsAccounts.length > 0 && (
                        <>
                          {/* Total Balance Summary */}
                          <div className="rounded-lg bg-muted/50 border border-border p-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Total Balance</span>
                              <span className="text-sm font-semibold text-teal-600">
                                {formatCurrency(
                                  savingsAccounts
                                    .filter((a) => a.account_status === "ACTIVE")
                                    .reduce((sum, a) => sum + (Number(a.available_balance) || 0), 0)
                                )}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {savingsAccounts.filter((a) => a.account_status === "ACTIVE").length} active account(s)
                            </p>
                          </div>

                          {/* Individual Accounts */}
                          {savingsAccounts.map((acc) => (
                            <div
                              key={acc.account_number}
                              className="rounded-lg border border-border p-3 space-y-2"
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-mono text-muted-foreground">{acc.account_number}</span>
                                <Badge
                                  variant={acc.account_status === "ACTIVE" ? "default" : "secondary"}
                                  className={acc.account_status === "ACTIVE" ? "bg-teal-100 text-teal-700 text-[10px] px-1.5 py-0" : "text-[10px] px-1.5 py-0"}
                                >
                                  {acc.account_status}
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground truncate">{acc.scheme_name}</p>
                              <div className="flex items-baseline justify-between">
                                <span className="text-xs text-muted-foreground">Balance</span>
                                <span className="text-sm font-semibold text-foreground">
                                  {formatCurrency(acc.available_balance)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </>
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* Maturity Calculator (Term Deposit only) */}
                {(depositType === "TERM" || depositType === "RECURRING") && (
                  
                  <Card>
                    <CardHeader>
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <TrendingUp className="h-5 w-5" />
                          {depositType === "TERM" ? "Maturity Calculation" : "RD Summary"}
                        </CardTitle>
                        {depositType === "TERM" && maturityCalc && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setInterestChartOpen(true)}
                            className="h-7 gap-1.5 text-xs bg-transparent"
                          >
                            <BarChart3 className="h-3.5 w-3.5" />
                            View Interest Chart
                          </Button>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {depositType === "TERM" && (
                        <>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Deposit Amount:</span>
                            <span className="font-medium">
                              {formatCurrency(depositAmount)}
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Interest Rate:</span>
                            <span className="font-medium">{rateOfInterest || 0}%</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Period:</span>
                            <span className="font-medium">
                              {periodMonths || 0}m {periodDays || 0}d ({totalDays} days)
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Calc Method:</span>
                            <span className="font-medium">{interestCalcMethod}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Interest Payout:</span>
                            <span className="font-medium">{interestPayoutFrequency.replace("_", " ")}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Auto Renewal:</span>
                            <Badge variant={autoRenewal ? "default" : "secondary"} className={autoRenewal ? "bg-teal-100 text-teal-700" : ""}>
                              {autoRenewal ? "Yes" : "No"}
                            </Badge>
                          </div>
                          {maturityCalc && (
                            <>
                              <div className="border-t border-border pt-3">
                                <div className="flex justify-between text-sm">
                                  <span className="text-muted-foreground">Interest Earned:</span>
                                  <span className="font-semibold text-teal-600">
                                    {formatCurrency(maturityCalc.interest)}
                                  </span>
                                </div>
                              </div>
                              <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Maturity Date:</span>
                                <span className="font-medium">{formatDisplayDate(maturityCalc.maturityDate)}</span>
                              </div>
                              <div className="flex justify-between border-t border-border pt-3">
                                <span className="font-semibold">Maturity Amount:</span>
                                <span className="text-lg font-bold text-teal-600">
                                  {formatCurrency(maturityCalc.maturityAmount)}
                                </span>
                              </div>
                            </>
                          )}
                          {!maturityCalc && (
                            <p className="text-center text-xs text-muted-foreground">
                              Enter amount and period to see calculation
                            </p>
                          )}
                        </>
                      )}
                      {depositType === "RECURRING" && (
                        <>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Installment:</span>
                            <span className="font-medium">
                              {formatCurrency(installmentAmount)}
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Frequency:</span>
                            <span className="font-medium">{installmentFrequency}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Installments:</span>
                            <span className="font-medium">{numberOfInstallments || "--"}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Period:</span>
                            <span className="font-medium">
                              {periodMonths || 0}m {periodDays || 0}d ({totalDays} days)
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Interest Rate:</span>
                            <span className="font-medium">{rateOfInterest || 0}%</span>
                          </div>
                          {rdMaturityDate && (
                            <div className="flex justify-between border-t border-border pt-3 text-sm">
                              <span className="text-muted-foreground">Maturity Date:</span>
                              <span className="font-semibold text-teal-600">{formatDisplayDate(rdMaturityDate)}</span>
                            </div>
                          )}
                        </>
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>

            {/* Interest Calculation Chart Dialog */}
            <Dialog open={interestChartOpen} onOpenChange={setInterestChartOpen}>
              <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-teal-700 text-lg">
                    <BarChart3 className="h-5 w-5" aria-hidden="true" />
                    Interest Calculation Chart
                  </DialogTitle>
                  <DialogDescription>
                    {interestChart
                      ? interestChartDescription
                      : "Enter deposit amount, interest rate, and period to see the interest calculation."}
                  </DialogDescription>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto space-y-4 py-2">
                  {interestChart ? (
                    <>
                      <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border p-3 text-xs sm:grid-cols-3">
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Deposit Amount</span>
                          <span className="font-medium tabular-nums">{formatCurrency(interestChart.principal)}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Rate of Interest</span>
                          <span className="font-medium tabular-nums">{interestChart.rate}% p.a.</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Payout Frequency</span>
                          <span className="font-medium">{payoutFreqLabel}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Period</span>
                          <span className="font-medium tabular-nums">
                            {formatDate(interestChart.openDate)} – {formatDate(interestChart.maturityDate)} ({interestChart.totalDays} days)
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Compounding</span>
                          <span className="font-medium">
                            {interestChart.kind === "COMPOUNDED" ? labelOf(COMPOUNDING_FREQUENCIES, interestChart.compounding) : "None (simple interest)"}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Interest Rounding</span>
                          <span className="font-medium">
                            {appliedPolicy ? labelOf(INTEREST_ROUNDING, appliedPolicy.interest_rounding) : "Nearest rupee (no policy)"}
                          </span>
                        </div>
                      </div>

                      <div className="rounded-lg border overflow-hidden">
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-muted/50">
                              <TableHead className="text-xs">Period</TableHead>
                              <TableHead className="text-xs">From – To</TableHead>
                              <TableHead className="text-xs text-right">Days</TableHead>
                              <TableHead className="text-xs text-right">Opening Amount</TableHead>
                              <TableHead className="text-xs text-right">Rate</TableHead>
                              <TableHead className="text-xs text-right">Interest</TableHead>
                              <TableHead className="text-xs text-right">Cumulative Interest</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {interestChart.rows.map((r) => (
                              <TableRow key={r.period}>
                                <TableCell className="text-xs">
                                  {r.period}
                                  {r.paidBeforeMaturity && (
                                    <Badge variant="secondary" className="ml-2 px-1.5 py-0 text-[10px]">Paid out</Badge>
                                  )}
                                </TableCell>
                                <TableCell className="text-xs tabular-nums">
                                  {formatDate(r.fromDate)} – {formatDate(r.toDate)}
                                </TableCell>
                                <TableCell className="text-xs text-right tabular-nums">{r.days}</TableCell>
                                <TableCell className="text-xs text-right tabular-nums">{formatCurrency(r.openingAmount)}</TableCell>
                                <TableCell className="text-xs text-right tabular-nums">{r.rate}%</TableCell>
                                <TableCell className="text-xs text-right tabular-nums font-semibold text-teal-600">
                                  {formatCurrency(r.interest)}
                                </TableCell>
                                <TableCell className="text-xs text-right tabular-nums">{formatCurrency(r.cumulativeInterest)}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                          <TableFooter>
                            <TableRow>
                              <TableCell colSpan={5} className="text-xs font-semibold">Total Interest</TableCell>
                              <TableCell className="text-xs text-right tabular-nums font-bold text-teal-600">
                                {formatCurrency(interestChart.totalInterest)}
                              </TableCell>
                              <TableCell />
                            </TableRow>
                          </TableFooter>
                        </Table>
                      </div>

                      <div className="ml-auto w-full max-w-sm space-y-1 rounded-lg border p-3 text-sm">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Principal</span>
                          <span className="tabular-nums">{formatCurrency(interestChart.principal)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Add: Total Interest</span>
                          <span className="tabular-nums">{formatCurrency(interestChart.totalInterest)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Less: Interest Paid Before Maturity</span>
                          <span className="tabular-nums">{formatCurrency(interestChart.interestPaidBeforeMaturity)}</span>
                        </div>
                        <div className="flex justify-between border-t pt-2 font-semibold">
                          <span>Maturity Amount Payable</span>
                          <span className="tabular-nums text-teal-600">{formatCurrency(interestChart.maturityAmountPayable)}</span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      Enter deposit amount, interest rate, and period to see the interest calculation.
                    </p>
                  )}
                </div>

                <div className="flex justify-end gap-2 border-t pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handlePrintInterestChart}
                    disabled={!interestChart}
                    className="gap-1.5 bg-transparent"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    Print
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setInterestChartOpen(false)} className="bg-transparent">
                    Close
                  </Button>
                </div>
              </DialogContent>
            </Dialog>


            {/* Member Search Dialog */}
            <Dialog open={searchDialogOpen} onOpenChange={setSearchDialogOpen}>
              <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Users className="h-5 w-5 text-teal-600" />
                    Search Member
                  </DialogTitle>
                  <DialogDescription>
                    Search for a member using one or more criteria below
                  </DialogDescription>
                </DialogHeader>

                <div className="grid grid-cols-2 gap-4 py-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="fd-search-member-no" className="text-xs">Member Number</Label>
                    <Input id="fd-search-member-no" placeholder="Enter member number" value={searchMemberNo} onChange={(e) => setSearchMemberNo(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handlePopupSearch()} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="fd-search-member-name" className="text-xs">Member Name</Label>
                    <Input id="fd-search-member-name" placeholder="Enter member name" value={searchMemberName} onChange={(e) => setSearchMemberName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handlePopupSearch()} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="fd-search-father-name" className="text-xs">Father{"'"}s Name</Label>
                    <Input id="fd-search-father-name" placeholder="Enter father's name" value={searchFatherName} onChange={(e) => setSearchFatherName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handlePopupSearch()} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="fd-search-aadhaar" className="text-xs">Aadhaar Number</Label>
                    <Input id="fd-search-aadhaar" placeholder="Enter Aadhaar number" value={searchAadhaar} onChange={(e) => setSearchAadhaar(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handlePopupSearch()} />
                  </div>
                  <div className="space-y-1.5 col-span-2 sm:col-span-1">
                    <Label htmlFor="fd-search-contact" className="text-xs">Contact No</Label>
                    <Input id="fd-search-contact" placeholder="Enter contact number" value={searchContact} onChange={(e) => setSearchContact(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handlePopupSearch()} />
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Button variant="outline" size="sm" onClick={() => { setSearchMemberNo(""); setSearchMemberName(""); setSearchFatherName(""); setSearchAadhaar(""); setSearchContact(""); setPopupSearchResults([]) }} className="gap-1.5 bg-transparent text-xs">
                    <X className="h-3 w-3" />
                    Clear
                  </Button>
                  <Button size="sm" onClick={handlePopupSearch} disabled={isPopupSearching || (!searchMemberNo.trim() && !searchMemberName.trim() && !searchFatherName.trim() && !searchAadhaar.trim() && !searchContact.trim())} className="gap-2 bg-teal-600 hover:bg-teal-700 text-white">
                    {isPopupSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                    Search
                  </Button>
                </div>

                <div className="flex-1 overflow-auto border rounded-lg min-h-0">
                  {isPopupSearching ? (
                    <div className="flex items-center justify-center py-12">
                      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                      <span className="ml-2 text-sm text-muted-foreground">Searching members...</span>
                    </div>
                  ) : popupSearchResults.length > 0 ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs">Member No</TableHead>
                          <TableHead className="text-xs">Full Name</TableHead>
                          <TableHead className="text-xs">Father Name</TableHead>
                          <TableHead className="text-xs">Aadhaar</TableHead>
                          <TableHead className="text-xs">Mobile</TableHead>
                          {/* <TableHead className="text-xs w-20">Action</TableHead> */}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {popupSearchResults.map((member) => (
                          <TableRow key={member.membership_no} className="cursor-pointer hover:bg-teal-50/50 dark:hover:bg-teal-950/20" onClick={() => handleSelectMember(member)}>
                            <TableCell className="font-mono text-xs font-medium">{member.membership_no}</TableCell>
                            <TableCell className="text-xs font-medium">{member.full_name}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{member.father_name || "---"}</TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{member.aadhaar_no || "---"}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{member.mobile_no || "---"}</TableCell>
                            {/* <TableCell>
                              <Button size="sm" variant="ghost" className="h-7 text-xs text-teal-600 hover:text-teal-700 hover:bg-teal-50" onClick={(e) => { e.stopPropagation(); handleSelectMember(member) }}>
                                Select
                              </Button>
                            </TableCell> */}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-12 text-center">
                      <Users className="h-8 w-8 text-muted-foreground/30" />
                      <p className="mt-2 text-sm text-muted-foreground">
                        {searchMemberNo || searchMemberName || searchFatherName || searchAadhaar || searchContact
                          ? "No members found. Try different search criteria."
                          : "Enter search criteria and click Search to find members."}
                      </p>
                    </div>
                  )}
                </div>

                {popupSearchResults.length > 0 && (
                  <p className="text-xs text-muted-foreground text-right">
                    {popupSearchResults.length} result{popupSearchResults.length !== 1 ? "s" : ""} found
                  </p>
                )}
              </DialogContent>
            </Dialog>

            {/* Success Dialog */}
            <AlertDialog open={!!successInfo}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="flex items-center gap-2 text-teal-600">
                    <CheckCircle2 className="h-6 w-6" />
                    Deposit Account Created
                  </AlertDialogTitle>
                  <AlertDialogDescription asChild>
                    <div className="space-y-3 pt-2">
                      <p>The deposit account has been successfully created.</p>
                      <div className="rounded-lg border border-border bg-muted/50 p-4 space-y-2">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Account Number:</span>
                          <span className="font-mono font-semibold text-foreground">{successInfo?.account_number}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Member:</span>
                          <span className="font-medium text-foreground">{memberInfo?.full_name}</span>
                        </div>
                        {successInfo?.installment_amount != null ? (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Installment Amount:</span>
                            <span className="font-semibold text-foreground">
                              {formatCurrency(successInfo.installment_amount)}
                            </span>
                          </div>
                        ) : successInfo?.deposit_amount != null && (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Deposit Amount:</span>
                            <span className="font-semibold text-foreground">
                              {formatCurrency(successInfo.deposit_amount)}
                            </span>
                          </div>
                        )}
                        {successInfo?.maturity_date && (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Maturity Date:</span>
                            <span className="font-medium text-foreground">{formatDisplayDate(successInfo.maturity_date)}</span>
                          </div>
                        )}
                        {successInfo?.maturity_amount && (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Maturity Amount:</span>
                            <span className="font-semibold text-teal-600">
                              {formatCurrency(successInfo.maturity_amount)}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </AlertDialogDescription>
                </AlertDialogHeader>
  <AlertDialogFooter className="flex-row gap-2 sm:justify-end">
  <AlertDialogAction
    onClick={() => router.push("/fixed-deposits")}
    className="bg-secondary text-secondary-foreground hover:bg-secondary/80"
  >
    Back to Deposits
  </AlertDialogAction>
  <AlertDialogAction
    onClick={() => router.push(`/fixed-deposits/transactions?account=${successInfo?.account_number}`)}
    className="bg-teal-600 text-white hover:bg-teal-700"
  >
    Go to Transactions
  </AlertDialogAction>
  </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </main>
        </div>
      </div>
    </DashboardWrapper>
  )
}
