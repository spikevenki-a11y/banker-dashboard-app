import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/auth/session"
import { loadReportRegistry } from "@/lib/reports/registry"
import { MODULE_CODE_RE } from "@/lib/reports/registry-core"

/**
 * GET /api/reports/registry              every active module with the reports the user may see
 *                                        (the main Reports page)
 * GET /api/reports/registry?module=LOANS one module's Reports page: its own reports and those
 *                                        linked to it; 404 when the module is unknown or inactive
 *
 * Reports come from the Report Registry (scripts/107_report_registry.sql). Each one is filtered
 * by the user's live role and permissions and the session branch's hierarchy level
 * (lib/reports/registry-core.ts). The report data itself stays scoped to the session branch by
 * each report's own API.
 */
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const raw = req.nextUrl.searchParams.get("module")
  const moduleCode = raw ? raw.trim().toUpperCase() : null
  if (moduleCode !== null && !MODULE_CODE_RE.test(moduleCode)) {
    return NextResponse.json({ error: "Invalid module" }, { status: 400 })
  }

  try {
    const modules = await loadReportRegistry({ userId: session.userId, branchId: session.branch, moduleCode })
    if (modules === null) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    if (moduleCode && modules.length === 0) return NextResponse.json({ error: "Module not found" }, { status: 404 })
    return NextResponse.json({ success: true, modules }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    // Fail closed: no list rather than an unfiltered one.
    console.error("[report-registry] load failed:", error)
    return NextResponse.json({ error: "Unable to load reports. Please try again." }, { status: 500 })
  }
}
