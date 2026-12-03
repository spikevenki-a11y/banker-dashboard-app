import { NextResponse } from "next/server"
import { InterestCalcError, type CalcParams } from "@/lib/savings-interest-run"
import { isPeriodOf, normaliseFrequency } from "@/lib/savings-interest-periods"

/** Reads and validates frequency / period / scheme from a query string or JSON body. */
export function parseCalcParams(
  input: { frequency?: unknown; periodFrom?: unknown; periodTo?: unknown; schemeId?: unknown },
  branchId: string,
  businessDate: string
): CalcParams {
  const frequency = normaliseFrequency(input.frequency)
  if (!frequency) throw new InterestCalcError("Please select an interest frequency")
  const periodFrom = String(input.periodFrom ?? "")
  const periodTo = String(input.periodTo ?? "")
  if (!isPeriodOf(frequency, periodFrom, periodTo)) throw new InterestCalcError("Please select a valid interest period")
  if (periodTo > String(businessDate).slice(0, 10)) {
    throw new InterestCalcError("The interest period must end on or before the current business date")
  }
  const rawScheme = input.schemeId === undefined || input.schemeId === null ? "" : String(input.schemeId).trim()
  let schemeId: number | null = null
  if (rawScheme !== "" && rawScheme.toUpperCase() !== "ALL") {
    schemeId = Number(rawScheme)
    if (!Number.isInteger(schemeId)) throw new InterestCalcError("Invalid scheme")
  }
  return { branchId: String(branchId), frequency, periodFrom, periodTo, schemeId }
}

/** Maps errors to responses; points at the migration when its tables are missing. */
export function errorResponse(error: any, fallback: string) {
  if (error instanceof InterestCalcError) return NextResponse.json({ error: error.message }, { status: error.status })
  if (error?.code === "42P01") {
    return NextResponse.json(
      { error: "Interest calculation tables are missing. Run scripts/096_savings_interest_calculations.sql and 097_savings_interest_posting.sql on the database." },
      { status: 500 }
    )
  }
  if (error?.code === "42703") {
    return NextResponse.json(
      { error: "Interest posting columns are missing. Run scripts/097_savings_interest_posting.sql on the database." },
      { status: 500 }
    )
  }
  if (error?.code === "23505") {
    return NextResponse.json(
      { error: "Interest for one or more of these accounts and this period has already been posted. Please calculate again." },
      { status: 409 }
    )
  }
  console.error(fallback, error)
  return NextResponse.json({ error: fallback }, { status: 500 })
}
