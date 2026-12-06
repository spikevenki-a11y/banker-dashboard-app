import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { isYmd } from "@/lib/loan-collection-dues"
import { loadDemandNoticeData } from "@/lib/loan-demand-notice-data"

// GET /api/reports/loans/demand-notice?membershipNo=<no>&asOf=YYYY-MM-DD
//
// Everything the Loan Demand Notice prints for one member of the signed-in user's
// branch: the member (number, name, ledger folio), the branch name, and each of the
// member's running loans (ACTIVE / OVERDUE) with its loan number, loan (disbursement)
// date, earliest unpaid due date, sureties, and the principal, interest and penal
// interest due as on the notice date.
//
// Amounts come from the Loan Collection calculation (lib/loan-dues-context →
// computeLoanDues), so a notice shows what the collection screen would collect on that
// date. Nothing here writes to the database.

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const branchId = String(session.branch)
  const membershipNo = (request.nextUrl.searchParams.get("membershipNo") ?? "").trim()
  const asOfParam = request.nextUrl.searchParams.get("asOf")

  if (!membershipNo) {
    return NextResponse.json({ error: "Membership number is required" }, { status: 400 })
  }
  if (asOfParam && !isYmd(asOfParam)) {
    return NextResponse.json({ error: "Invalid notice date" }, { status: 400 })
  }
  const asOf = asOfParam || session.businessDate

  try {
    const data = await loadDemandNoticeData(pool, branchId, membershipNo, asOf)
    if (!data) {
      return NextResponse.json({ error: `No member found for membership number ${membershipNo}` }, { status: 404 })
    }
    return NextResponse.json({ ...data, business_date: session.businessDate })
  } catch (error: any) {
    console.error("Loan demand notice error:", error)
    // undefined_column: the schedule columns from migration 093 are missing
    if (error?.code === "42703") {
      return NextResponse.json(
        { error: "The demand notice needs the database update scripts/093_loan_collection_interest.sql. Please ask the administrator to run it." },
        { status: 503 }
      )
    }
    return NextResponse.json({ error: "Failed to load the demand notice: " + error.message }, { status: 500 })
  }
}

export const runtime = "nodejs"
