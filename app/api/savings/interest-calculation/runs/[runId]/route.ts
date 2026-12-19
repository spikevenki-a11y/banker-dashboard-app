import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { cancelInterestRun, getInterestRunLines, listInterestRuns } from "@/lib/savings-interest-run"
import { errorResponse } from "../../_shared"

// GET  /api/savings/interest-calculation/runs/:runId  → the saved run's account-wise lines
// POST /api/savings/interest-calculation/runs/:runId  { action: "cancel", reason }
//      → cancels a saved (not yet posted) run so the period can be recalculated.
//        The run and its lines are kept, marked CANCELLED, with who / when / why.

function parseRunId(raw: string) {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : null
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const runId = parseRunId((await params).runId)
  if (!runId) return NextResponse.json({ error: "Invalid calculation id" }, { status: 400 })

  try {
    const lines = await getInterestRunLines(pool, session.branch, runId)
    if (!lines) return NextResponse.json({ error: "Interest run not found in your branch" }, { status: 404 })
    const [run = null] = await listInterestRuns(pool, session.branch, 1, runId)
    return NextResponse.json({ run, rows: lines })
  } catch (error) {
    return errorResponse(error, "Failed to load saved interest calculation")
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const runId = parseRunId((await params).runId)
  if (!runId) return NextResponse.json({ error: "Invalid calculation id" }, { status: 400 })

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }
  if (body?.action !== "cancel") return NextResponse.json({ error: "Unsupported action" }, { status: 400 })
  const reason = String(body?.reason ?? "").trim()
  if (reason.length < 5) {
    return NextResponse.json({ error: "Please enter a reason for cancelling (at least 5 characters)." }, { status: 400 })
  }

  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    await cancelInterestRun(client, session.branch, runId, reason.slice(0, 500), {
      userId: session.userId,
      fullName: session.fullName,
    })
    await client.query("COMMIT")
    return NextResponse.json({ success: true, message: `Interest run #${runId} cancelled. The period can now be calculated and posted again.` })
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    return errorResponse(error, "Failed to cancel interest calculation")
  } finally {
    client.release()
  }
}
