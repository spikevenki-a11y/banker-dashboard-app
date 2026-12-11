import { getSession } from "@/lib/auth/session"
import { getLiveUser } from "@/lib/auth/live-role"
import { NextResponse } from "next/server"

export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json(null)

  // Report the user's current role (not the one fixed in the cookie at login),
  // so the menus the client shows follow role changes made by an administrator.
  try {
    const live = await getLiveUser(session.userId)
    if (!live || !live.isActive) return NextResponse.json(null)
    return NextResponse.json({ ...session, role: live.role })
  } catch (error) {
    console.error("[auth/me] role lookup failed:", error)
    return NextResponse.json({ error: "Unable to load user" }, { status: 503 })
  }
}
