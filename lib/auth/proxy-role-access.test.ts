import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { sealData } from "iron-session"

// The proxy's two DB touch points are mocked: the live role lookup and the
// day-end lock. Everything else (cookie unsealing, routing, policy) is real.
const liveUser = vi.fn()
const lookup = { fail: false }
vi.mock("@/lib/auth/live-role", () => ({
  getLiveUser: async (id: string) => {
    if (lookup.fail) throw new Error("db down")
    return liveUser(id)
  },
}))
vi.mock("@/lib/dayend-check", () => ({
  getDayEndLockState: vi.fn(async () => "OPEN"),
  dayEndLockResponse: vi.fn(),
}))

const SECRET = "x".repeat(40)
let proxy: typeof import("../../proxy").proxy
let cookie: string

beforeAll(async () => {
  process.env.SESSION_SECRET = SECRET
  proxy = (await import("../../proxy")).proxy
  const now = Date.now()
  // The cookie role is deliberately "admin": authorization must follow the DB role.
  cookie = await sealData(
    { userId: "u1", role: "admin", branch: "1", businessDate: "2026-12-11", issuedAt: now, lastActivity: now },
    { password: SECRET }
  )
})

beforeEach(() => {
  liveUser.mockReset()
  lookup.fail = false
})

function req(method: string, path: string) {
  return new NextRequest(new URL(path, "http://localhost"), {
    method,
    headers: { cookie: `banker_session=${cookie}` },
  })
}

const passed = (res: Response) => res.headers.get("x-middleware-next") === "1"

describe("proxy — Auditor", () => {
  beforeEach(() => liveUser.mockResolvedValue({ role: "auditor", isActive: true }))

  it("allows audit report APIs", async () => {
    expect(passed(await proxy(req("GET", "/api/reports/day-book")))).toBe(true)
    expect(passed(await proxy(req("GET", "/api/fas/pending-vouchers")))).toBe(true)
    expect(passed(await proxy(req("POST", "/api/report-chat")))).toBe(true)
  })

  it.each([
    ["GET", "/api/members/profile"],
    ["POST", "/api/fas/verify-voucher"],
    ["POST", "/api/fas/verify-voucher/bulk"],
    ["POST", "/api/admin/users"],
    ["POST", "/api/loans/repayment"],
    ["POST", "/api/report-chat/teach"],
  ])("blocks %s %s with 403 even though the cookie says admin", async (m, p) => {
    const res = await proxy(req(m, p))
    expect(res.status).toBe(403)
  })

  it("opens audit pages", async () => {
    expect(passed(await proxy(req("GET", "/reports/accounting")))).toBe(true)
    expect(passed(await proxy(req("GET", "/fas/verify-vouchers")))).toBe(true)
  })

  it("redirects unrelated pages to access-denied", async () => {
    const res = await proxy(req("GET", "/members"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("/access-denied?from=%2Fmembers")
  })

  it("sends the generic dashboard to the auditor home", async () => {
    const res = await proxy(req("GET", "/dashboard"))
    expect(res.headers.get("location")).toBe("http://localhost/reports")
  })
})

describe("proxy — live role and account state", () => {
  it("existing roles keep full access", async () => {
    liveUser.mockResolvedValue({ role: "banker", isActive: true })
    expect(passed(await proxy(req("GET", "/api/members/profile")))).toBe(true)
    expect(passed(await proxy(req("GET", "/members")))).toBe(true)
  })

  it("a deactivated user is refused immediately", async () => {
    liveUser.mockResolvedValue({ role: "banker", isActive: false })
    expect((await proxy(req("GET", "/api/members/profile"))).status).toBe(401)
    expect((await proxy(req("GET", "/members"))).headers.get("location")).toContain("/login")
  })

  it("fails closed when the role lookup fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    lookup.fail = true
    expect((await proxy(req("GET", "/api/reports/day-book"))).status).toBe(503)
    expect((await proxy(req("GET", "/reports"))).status).toBe(503)
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })
})

describe("proxy — Audit module exclusivity", () => {
  it.each(["banker", "manager"])("blocks %s from audit pages and APIs", async (role) => {
    liveUser.mockResolvedValue({ role, isActive: true })
    expect((await proxy(req("GET", "/api/audit/voucher-trail"))).status).toBe(403)
    expect((await proxy(req("GET", "/api/audit/login-log"))).status).toBe(403)
    const page = await proxy(req("GET", "/audit"))
    expect(page.headers.get("location")).toContain("/access-denied")
    // unrelated modules unchanged
    expect(passed(await proxy(req("GET", "/api/reports/day-book")))).toBe(true)
    expect(passed(await proxy(req("POST", "/api/fas/verify-voucher")))).toBe(true)
  })

  it.each(["admin", "auditor"])("lets %s open the audit module", async (role) => {
    liveUser.mockResolvedValue({ role, isActive: true })
    expect(passed(await proxy(req("GET", "/api/audit/voucher-trail")))).toBe(true)
    expect(passed(await proxy(req("GET", "/audit")))).toBe(true)
  })
})
