"use client"

// Loans → Loan Collection → Repayment Schedule → Generate Repayment.
// Repayment options come from the Loan Sanction implementation (lib/loan-repayment-schedule)
// and default to the loan's current configuration (GET /api/loans/repayment-schedule).
// The server builds and saves the schedule; it never changes instalments with collections.

import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { formatDate } from "@/lib/date-format"
import { formatCurrency } from "@/lib/number-format"
import { getMoratoriumError } from "@/lib/loan-tenure"
import {
  DEFAULT_FIXED_PRINCIPAL_FREQUENCY,
  REPAYMENT_METHOD_OPTIONS,
  defaultRepaymentStartDate,
  frequencyOptionsFor,
  getRepaymentStartDateError,
  getScheduleFitError,
  isMoratoriumInterestApplicable,
  repaymentFrequencyLabel,
  repaymentPeriodMonths,
  type RepaymentFrequency,
  type RepaymentMethod,
} from "@/lib/loan-repayment-schedule"

type LoanTerms = {
  loan_account_no: string
  reference_no: string
  scheme_name: string
  sanctioned_amount: number
  interest_rate: number
  tenure_months: number
  disbursement_date: string
  maturity_date: string
}

export type GenerateRepaymentResult = { status: "CREATE" | "UNCHANGED" | "UPDATE"; message: string }

export function GenerateRepaymentDialog({
  open,
  onOpenChange,
  loanAccountNo,
  onGenerated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  loanAccountNo: string
  onGenerated: (result: GenerateRepaymentResult) => void | Promise<void>
}) {
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [loan, setLoan] = useState<LoanTerms | null>(null)
  const [configured, setConfigured] = useState(true)
  const [existing, setExisting] = useState<{ rows: number; collected_rows: number } | null>(null)

  const [method, setMethod] = useState<RepaymentMethod>("ON_MATURITY")
  const [frequency, setFrequency] = useState<RepaymentFrequency>("CLOSING_TIME")
  const [moratorium, setMoratorium] = useState("0")
  const [moratoriumInterest, setMoratoriumInterest] = useState<"YES" | "NO">("NO")
  const [startDate, setStartDate] = useState("")
  // Start date follows the options until the user picks one
  const [startDateTouched, setStartDateTouched] = useState(false)

  const [submitted, setSubmitted] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const submittingRef = useRef(false)

  // Load the loan's terms and current configuration each time the popup opens
  useEffect(() => {
    if (!open || !loanAccountNo) return
    let cancelled = false
    setLoading(true)
    setLoadError("")
    setSubmitError("")
    setSubmitted(false)
    setStartDateTouched(false)
    setLoan(null)
    ;(async () => {
      try {
        const res = await fetch(`/api/loans/repayment-schedule?loanAccountNo=${encodeURIComponent(loanAccountNo)}`, {
          credentials: "include",
        })
        const data = await res.json()
        if (cancelled) return
        if (!res.ok || data.error) throw new Error(data.error || "Failed to load repayment settings")
        setLoan(data.loan)
        setConfigured(data.configured !== false)
        setExisting(data.existing)
        setMethod(data.defaults.repayment_method)
        setFrequency(data.defaults.repayment_frequency)
        setMoratorium(String(data.defaults.moratorium_period ?? 0))
        setMoratoriumInterest(data.defaults.moratorium_interest_payable ? "YES" : "NO")
        setStartDate(data.defaults.repayment_start_date || "")
      } catch (e: any) {
        if (!cancelled) setLoadError(e.message || "Failed to load repayment settings")
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, loanAccountNo])

  const moratoriumNum = parseInt(moratorium) || 0
  const tenure = loan?.tenure_months ?? 0
  const rangeParams = loan
    ? { startDate: loan.disbursement_date, tenureMonths: tenure, moratoriumMonths: moratoriumNum, method, frequency }
    : null

  // Until the user edits the date, keep it on the natural first due date for the options
  const syncStartDate = (next: Partial<{ method: RepaymentMethod; frequency: RepaymentFrequency; moratorium: number }>) => {
    if (startDateTouched || !loan) return
    const params = {
      startDate: loan.disbursement_date,
      tenureMonths: tenure,
      moratoriumMonths: next.moratorium ?? moratoriumNum,
      method: next.method ?? method,
      frequency: next.frequency ?? frequency,
    }
    if (!getScheduleFitError({ ...params, tenureMonths: tenure })) setStartDate(defaultRepaymentStartDate(params))
  }

  const handleMethodChange = (value: string) => {
    const m = value as RepaymentMethod
    const f: RepaymentFrequency = m === "ON_MATURITY" ? "CLOSING_TIME" : DEFAULT_FIXED_PRINCIPAL_FREQUENCY
    setMethod(m)
    setFrequency(f)
    syncStartDate({ method: m, frequency: f })
  }

  const handleFrequencyChange = (value: string) => {
    setFrequency(value as RepaymentFrequency)
    syncStartDate({ frequency: value as RepaymentFrequency })
  }

  const handleMoratoriumChange = (value: string) => {
    const v = value.replace(/[^\d]/g, "")
    setMoratorium(v)
    syncStartDate({ moratorium: parseInt(v) || 0 })
  }

  // ── Validation (the server repeats every check) ──
  const moratoriumError = loan ? getMoratoriumError(moratorium, tenure) : ""
  const fitError =
    loan && !moratoriumError
      ? getScheduleFitError({ tenureMonths: tenure, moratoriumMonths: moratoriumNum, method, frequency })
      : ""
  const moratoriumInterestApplies = isMoratoriumInterestApplicable(method, moratoriumNum)
  const startDateError =
    rangeParams && !moratoriumError && !fitError ? getRepaymentStartDateError(startDate, rangeParams, (d) => formatDate(d)) : ""
  const formError = moratoriumError || fitError || startDateError

  const generate = async () => {
    setSubmitted(true)
    setSubmitError("")
    if (!loan || formError || submittingRef.current) return
    submittingRef.current = true
    setIsSubmitting(true)
    try {
      const res = await fetch("/api/loans/repayment-schedule", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loan_account_no: loanAccountNo,
          repayment_method: method,
          repayment_frequency: frequency,
          moratorium_period: moratoriumNum,
          moratorium_interest_payable: moratoriumInterestApplies && moratoriumInterest === "YES",
          repayment_start_date: startDate,
        }),
      })
      const data = await res.json()
      if (!res.ok || data.error) throw new Error(data.error || "Failed to generate the repayment schedule")
      onOpenChange(false)
      await onGenerated({ status: data.status, message: data.message })
    } catch (e: any) {
      setSubmitError(e.message || "Failed to generate the repayment schedule")
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !isSubmitting && onOpenChange(o)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Generate Repayment Schedule</DialogTitle>
          <DialogDescription>
            Loan Account {loanAccountNo}
            {loan ? ` · ${loan.scheme_name || ""} · Ref ${loan.reference_no}` : ""}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : loadError ? (
          <p className="py-6 text-sm text-destructive">{loadError}</p>
        ) : loan ? (
          <div className="space-y-4">
            {/* Sanctioned terms (read-only) */}
            <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/40 p-3 text-sm sm:grid-cols-4">
              <div>
                <span className="text-xs text-muted-foreground">Sanctioned Amount</span>
                <p className="font-medium">{formatCurrency(loan.sanctioned_amount)}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Interest Rate</span>
                <p className="font-medium">{loan.interest_rate}% p.a.</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Tenure</span>
                <p className="font-medium">{loan.tenure_months} months</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Disbursed / Maturity</span>
                <p className="font-medium">
                  {formatDate(loan.disbursement_date)}
                  <span className="block text-xs text-muted-foreground">{formatDate(loan.maturity_date)}</span>
                </p>
              </div>
            </div>

            {!configured && (
              <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                This loan was sanctioned before Repayment Type existed. Choose its repayment options; they will be saved with the schedule.
              </p>
            )}

            {/* Repayment options — same options and rules as Loan Sanction */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="gen-repayment-type">Repayment Type *</Label>
                <Select value={method} onValueChange={handleMethodChange} disabled={isSubmitting}>
                  <SelectTrigger id="gen-repayment-type">
                    <SelectValue placeholder="Select repayment type" />
                  </SelectTrigger>
                  <SelectContent>
                    {REPAYMENT_METHOD_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="gen-repayment-frequency">Repayment Frequency *</Label>
                <Select
                  value={frequency}
                  onValueChange={handleFrequencyChange}
                  disabled={isSubmitting || method === "ON_MATURITY"}
                >
                  <SelectTrigger id="gen-repayment-frequency">
                    <SelectValue placeholder="Select repayment frequency" />
                  </SelectTrigger>
                  <SelectContent>
                    {frequencyOptionsFor(method).map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {method === "ON_MATURITY" ? "Fixed to Closing Time for On Maturity" : "How often instalments are due"}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="gen-moratorium">Gestation Period (Months)</Label>
                <Input
                  id="gen-moratorium"
                  inputMode="numeric"
                  value={moratorium}
                  onChange={(e) => handleMoratoriumChange(e.target.value)}
                  disabled={isSubmitting}
                  aria-invalid={!!(moratoriumError || fitError) || undefined}
                />
                {moratoriumError || fitError ? (
                  <p className="text-xs text-destructive">{moratoriumError || fitError}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Repayment period: {repaymentPeriodMonths(tenure, moratoriumNum)} months
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="gen-moratorium-interest">Interest Payable During Gestation period</Label>
                <Select
                  value={moratoriumInterestApplies ? moratoriumInterest : "NO"}
                  onValueChange={(v) => setMoratoriumInterest(v as "YES" | "NO")}
                  disabled={isSubmitting || !moratoriumInterestApplies}
                >
                  <SelectTrigger id="gen-moratorium-interest">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="YES">Yes</SelectItem>
                    <SelectItem value="NO">No</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {method !== "FIXED_PRINCIPAL"
                    ? "Applies to Fixed Principal only"
                    : moratoriumNum <= 0
                      ? "Enter a gestation period to enable"
                      : moratoriumInterestApplies && moratoriumInterest === "YES"
                        ? `Interest-only instalments ${repaymentFrequencyLabel(frequency).toLowerCase()} during the gestation period`
                        : "No instalments during the gestation period"}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="gen-start-date">Repayment Start Date *</Label>
                <Input
                  id="gen-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value)
                    setStartDateTouched(true)
                  }}
                  disabled={isSubmitting}
                  aria-invalid={(submitted && !!startDateError) || undefined}
                />
                {submitted && startDateError ? (
                  <p className="text-xs text-destructive">{startDateError}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Due date of the first principal instalment</p>
                )}
              </div>
            </div>

            {existing && existing.rows > 0 && (
              <p className="text-xs text-muted-foreground">
                {existing.rows} instalment(s) already saved
                {existing.collected_rows > 0
                  ? `, ${existing.collected_rows} with collections recorded — those are kept unchanged.`
                  : "."}{" "}
                Only instalments that differ will be updated.
              </p>
            )}

            {submitError && <p className="text-sm text-destructive">{submitError}</p>}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button onClick={generate} disabled={!loan || loading || isSubmitting || (submitted && !!formError)}>
            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Generate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
