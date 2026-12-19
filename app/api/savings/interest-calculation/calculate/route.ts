import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { calculateBranchInterest } from "@/lib/savings-interest-run"
import { errorResponse, parseCalcParams } from "../_shared"

// GET /api/savings/interest-calculation/calculate?frequency=QUARTERLY&periodFrom=…&periodTo=…&schemeId=ALL
// Calculates savings interest account by account for the signed-in user's branch.
// Read-only: nothing is saved or posted. The returned fingerprint is sent back on Save.

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const sp = new URL(request.url).searchParams
    const params = parseCalcParams(
      {
        frequency: sp.get("frequency"),
        periodFrom: sp.get("periodFrom"),
        periodTo: sp.get("periodTo"),
        schemeId: sp.get("schemeId"),
      },
      session.branch,
      session.businessDate
    )
    const result = await calculateBranchInterest(pool, params)
    return NextResponse.json(result)
  } catch (error) {
    return errorResponse(error, "Failed to calculate interest")
  }
}
