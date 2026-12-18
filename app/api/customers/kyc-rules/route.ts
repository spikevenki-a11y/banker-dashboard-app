import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { loadPanIncomeLimit } from "@/lib/customer-kyc-settings"

// GET: KYC rules of the logged-in branch for the customer / member form.
// pan_income_limit: annual income (₹) at or above which PAN is mandatory; null = never.
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const panIncomeLimit = await loadPanIncomeLimit(pool, session.branch)
    return NextResponse.json({ success: true, pan_income_limit: panIncomeLimit })
  } catch (error: any) {
    return NextResponse.json({ error: "Failed to load KYC rules: " + error.message }, { status: 500 })
  }
}
