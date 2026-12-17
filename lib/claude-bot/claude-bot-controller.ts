import "server-only"
import { NextResponse } from "next/server"
import { getSession } from "@/lib/auth/session"
import { loadClaudeBotAccess, requireClaudeBot } from "./access-service"
import { ACCEPT_ATTR, MAX_MESSAGE_CHARS } from "./attachment-validate"
import { processUploads, type ProcessedAttachment } from "./attachment-service"
import { listModels, describeError } from "./anthropic-client-service"
import { ChatRefusal, checkLimits, runTurn } from "./claude-bot-service"
import {
  clearConversation,
  createConversation,
  deleteAllConversations,
  deleteConversation,
  getConversation,
  listConversations,
  purgeExpired,
  renameConversation,
} from "./conversation-service"
import { listMessages } from "./message-service"
import {
  auditSettingsChange,
  ClaudeBotNotInstalledError,
  clearApiKey,
  getAdminSettings,
  getSettings,
  settingsPatchSchema,
  storeApiKey,
  updateSettings,
} from "./settings-service"
import type { ClaudeBotClientInfo } from "./types"
import { loadReportAccess } from "@/lib/report-bot/access-server"
import { asOfDate, executeReport, logExport, type ReportUser } from "./report/report-service"
import { parseSpec, planSchema } from "./report/spec-schema"
import type { ClaudeBotAuth } from "./access-service"

// Claude Bot HTTP handlers. The files under app/api/claude-bot/ only forward to these.
// Every handler checks the session and the Claude Bot permission it needs on the
// server (lib/claude-bot/access-service.ts), so calling the API directly gets exactly
// what the screen would allow, and nothing of another user's.

type Ctx = { params: Promise<{ id: string }> }

const json = (data: unknown, status = 200) => NextResponse.json(data, { status })
const fail = (message: string, status: number) => json({ error: message }, status)

function handleError(where: string, error: unknown): NextResponse {
  if (error instanceof ClaudeBotNotInstalledError) return fail(error.message, 503)
  if (error instanceof ChatRefusal) return fail(error.message, error.status)
  console.error(`[claude-bot] ${where}:`, error)
  return fail("Something went wrong. Try again.", 500)
}

const ipOf = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null

/**
 * The user as the report tools see them: their own branch, the business date, and their
 * existing ERP KYC permissions (REPORT_KYC_VIEW / REPORT_KYC_UNMASK), read live — the same
 * permissions every report in the ERP uses. Null = inactive user.
 */
async function reportUserFor(auth: ClaudeBotAuth, request: Request): Promise<ReportUser | null> {
  const access = await loadReportAccess(auth.session.userId)
  if (!access) return null
  return {
    userId: auth.session.userId,
    role: access.role,
    branchId: String(auth.session.branch),
    branchName: auth.session.branch_name ?? "",
    asOf: asOfDate(auth.session.businessDate),
    access: { canViewKyc: access.canViewKyc, canUnmask: access.canUnmask },
    ip: ipOf(request),
  }
}

// ---- GET /api/claude-bot/access — permissions and limits for the sidebar and the chat screen
export async function getAccess(): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return fail("Unauthorized", 401)
  try {
    const found = await loadClaudeBotAccess(session.userId)
    if (!found || !found.access.view) {
      return json({ access: { view: false }, configured: false })
    }
    let s: Awaited<ReturnType<typeof getSettings>> | null = null
    try {
      s = await getSettings()
    } catch (error) {
      // tables not created yet: still show the item and the page, which says what to do
      if (!(error instanceof ClaudeBotNotInstalledError)) throw error
    }
    const info: ClaudeBotClientInfo = {
      access: found.access,
      installed: s !== null,
      configured: Boolean(s?.apiKey && s?.model),
      limits: {
        maxFiles: s && found.access.upload ? s.maxFiles : 0,
        maxFileMb: s ? Math.round(s.maxFileBytes / (1024 * 1024)) : 0,
        maxTotalMb: s ? Math.round(s.maxTotalBytes / (1024 * 1024)) : 0,
        maxMessageChars: MAX_MESSAGE_CHARS,
      },
      accept: ACCEPT_ATTR,
    }
    return json(info)
  } catch (error) {
    return handleError("access", error)
  }
}

// ---- /api/claude-bot/conversations
export async function listOwnConversations(request: Request): Promise<NextResponse> {
  const auth = await requireClaudeBot("history")
  if (auth instanceof NextResponse) return auth
  try {
    const url = new URL(request.url)
    const settings = await getSettings()
    void purgeExpired(settings.retentionDays)
    const page = await listConversations(auth.session.userId, {
      search: url.searchParams.get("q") ?? undefined,
      cursor: url.searchParams.get("cursor"),
      limit: Number(url.searchParams.get("limit")) || undefined,
    })
    return json(page)
  } catch (error) {
    return handleError("list conversations", error)
  }
}

export async function startConversation(): Promise<NextResponse> {
  const auth = await requireClaudeBot("start")
  if (auth instanceof NextResponse) return auth
  try {
    await getSettings() // 503 when the module is not installed
    return json({ conversation: await createConversation(auth.session.userId) }, 201)
  } catch (error) {
    return handleError("create conversation", error)
  }
}

export async function deleteOwnConversations(): Promise<NextResponse> {
  const auth = await requireClaudeBot("delete")
  if (auth instanceof NextResponse) return auth
  try {
    return json({ deleted: await deleteAllConversations(auth.session.userId) })
  } catch (error) {
    return handleError("delete all conversations", error)
  }
}

// ---- /api/claude-bot/conversations/[id]
export async function getOwnConversation(_req: Request, ctx: Ctx): Promise<NextResponse> {
  const auth = await requireClaudeBot("history")
  if (auth instanceof NextResponse) return auth
  try {
    const conv = await getConversation(auth.session.userId, (await ctx.params).id)
    return conv ? json({ conversation: conv }) : fail("Conversation not found", 404)
  } catch (error) {
    return handleError("get conversation", error)
  }
}

export async function renameOwnConversation(request: Request, ctx: Ctx): Promise<NextResponse> {
  const auth = await requireClaudeBot("history")
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json().catch(() => null)
    const title = typeof body?.title === "string" ? body.title.trim() : ""
    if (!title || title.length > 200) return fail("Give a title of 1 to 200 characters.", 400)
    const conv = await renameConversation(auth.session.userId, (await ctx.params).id, title)
    return conv ? json({ conversation: conv }) : fail("Conversation not found", 404)
  } catch (error) {
    return handleError("rename conversation", error)
  }
}

export async function deleteOwnConversation(_req: Request, ctx: Ctx): Promise<NextResponse> {
  const auth = await requireClaudeBot("delete")
  if (auth instanceof NextResponse) return auth
  try {
    const ok = await deleteConversation(auth.session.userId, (await ctx.params).id)
    return ok ? json({ deleted: true }) : fail("Conversation not found", 404)
  } catch (error) {
    return handleError("delete conversation", error)
  }
}

// ---- POST /api/claude-bot/conversations/[id]/clear — remove the messages, keep the chat
export async function clearOwnConversation(_req: Request, ctx: Ctx): Promise<NextResponse> {
  const auth = await requireClaudeBot("delete")
  if (auth instanceof NextResponse) return auth
  try {
    const ok = await clearConversation(auth.session.userId, (await ctx.params).id)
    return ok ? json({ cleared: true }) : fail("Conversation not found", 404)
  } catch (error) {
    return handleError("clear conversation", error)
  }
}

// ---- /api/claude-bot/conversations/[id]/messages
export async function listConversationMessages(request: Request, ctx: Ctx): Promise<NextResponse> {
  const auth = await requireClaudeBot("history")
  if (auth instanceof NextResponse) return auth
  try {
    const conv = await getConversation(auth.session.userId, (await ctx.params).id)
    if (!conv) return fail("Conversation not found", 404)
    const url = new URL(request.url)
    const page = await listMessages(conv.id, {
      before: url.searchParams.get("before"),
      limit: Number(url.searchParams.get("limit")) || undefined,
    })
    return json({ conversation: conv, ...page })
  } catch (error) {
    return handleError("list messages", error)
  }
}

/**
 * Send a message (multipart/form-data: text, files) or answer the last message again
 * (JSON { "retry": true }). The reply streams back as server-sent events.
 */
export async function sendMessage(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireClaudeBot("send")
  if (auth instanceof NextResponse) return auth
  const userId = auth.session.userId
  try {
    const conv = await getConversation(userId, (await ctx.params).id)
    if (!conv) return fail("Conversation not found", 404)

    const settings = await getSettings()
    if (!settings.apiKey || !settings.model) {
      return fail("Claude Bot is not configured yet. Ask an administrator to add the API key and choose a model.", 503)
    }

    let message: { text: string; attachments: ProcessedAttachment[] } | null = null
    const type = request.headers.get("content-type") ?? ""
    if (type.startsWith("application/json")) {
      const body = await request.json().catch(() => null)
      if (body?.retry !== true) return fail("Unknown request.", 400)
    } else if (type.startsWith("multipart/form-data")) {
      const form = await request.formData()
      const text = String(form.get("text") ?? "").trim()
      const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f)
      if (text.length > MAX_MESSAGE_CHARS) return fail(`Messages are limited to ${MAX_MESSAGE_CHARS.toLocaleString("en-IN")} characters.`, 400)
      if (!text && !files.length) return fail("Type a message or attach a file.", 400)
      if (files.length && !auth.access.upload) return fail("You do not have permission to attach files.", 403)
      await checkLimits(userId, settings)
      const processed = await processUploads(files, settings)
      if (!processed.ok) return fail(processed.error, 400)
      message = { text, attachments: processed.attachments }
    } else {
      return fail("Unsupported request.", 415)
    }
    if (!message) await checkLimits(userId, settings)

    const reportUser = await reportUserFor(auth, request)
    if (!reportUser) return fail("Forbidden", 403)
    return await runTurn({ userId, conversation: conv, settings, message, signal: request.signal, reportUser })
  } catch (error) {
    return handleError("send message", error)
  }
}

// ---- /api/claude-bot/settings (Manage Claude Bot Settings)
export async function getBotSettings(): Promise<NextResponse> {
  const auth = await requireClaudeBot("settings")
  if (auth instanceof NextResponse) return auth
  try {
    return json({ settings: await getAdminSettings() })
  } catch (error) {
    return handleError("get settings", error)
  }
}

export async function updateBotSettings(request: Request): Promise<NextResponse> {
  const auth = await requireClaudeBot("settings")
  if (auth instanceof NextResponse) return auth
  try {
    const parsed = settingsPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return fail(`Invalid setting ${issue?.path.join(".") || ""}: ${issue?.message ?? "check the values"}`, 400)
    }
    const changed = await updateSettings(parsed.data, auth.session.userId)
    if (changed.length) await auditSettingsChange(auth.session.userId, `SETTINGS_UPDATED | fields=${changed.join(",")}`, request)
    return json({ settings: await getAdminSettings() })
  } catch (error) {
    return handleError("update settings", error)
  }
}

/** Saving or removing the API key: the settings permission AND the administrator role. */
export async function setBotApiKey(request: Request): Promise<NextResponse> {
  const auth = await requireClaudeBot("settings")
  if (auth instanceof NextResponse) return auth
  if (auth.role !== "admin") return fail("Only an administrator can change the API key.", 403)
  try {
    const body = await request.json().catch(() => null)
    const key = typeof body?.apiKey === "string" ? body.apiKey : ""
    await storeApiKey(key, auth.session.userId)
    await auditSettingsChange(auth.session.userId, "API_KEY_STORED", request)
    return json({ settings: await getAdminSettings() })
  } catch (error) {
    if (error instanceof Error && !(error instanceof ClaudeBotNotInstalledError) && /API key|CLAUDE_BOT_SECRET/.test(error.message)) {
      return fail(error.message, 400)
    }
    return handleError("store api key", error)
  }
}

export async function removeBotApiKey(request: Request): Promise<NextResponse> {
  const auth = await requireClaudeBot("settings")
  if (auth instanceof NextResponse) return auth
  if (auth.role !== "admin") return fail("Only an administrator can change the API key.", 403)
  try {
    await clearApiKey(auth.session.userId)
    await auditSettingsChange(auth.session.userId, "API_KEY_REMOVED", request)
    return json({ settings: await getAdminSettings() })
  } catch (error) {
    return handleError("remove api key", error)
  }
}

/** Models available to the configured key (Anthropic Models API). */
export async function listBotModels(): Promise<NextResponse> {
  const auth = await requireClaudeBot("settings")
  if (auth instanceof NextResponse) return auth
  try {
    return json({ models: await listModels(await getSettings()) })
  } catch (error) {
    if (error instanceof ClaudeBotNotInstalledError) return fail(error.message, 503)
    const info = describeError(error)
    return fail(info.message, info.status === 499 ? 500 : info.status)
  }
}

/**
 * POST /api/claude-bot/conversations/[id]/report — run a report of this conversation again
 * (rows are never stored), or show it with full personal data for a purpose the user typed.
 * Body: { spec, title, plan?, purpose? }. No call to Claude: the backend runs the spec as is,
 * with the same validation, branch scope, permissions and audit as a run by Claude.
 */
export async function rerunReport(request: Request, ctx: Ctx): Promise<NextResponse> {
  const auth = await requireClaudeBot("send")
  if (auth instanceof NextResponse) return auth
  try {
    const conv = await getConversation(auth.session.userId, (await ctx.params).id)
    if (!conv) return fail("Conversation not found", 404)
    const body = await request.json().catch(() => null)
    const parsed = parseSpec(body?.spec)
    if (!parsed.ok) return fail(`Invalid report: ${parsed.error}`, 400)
    const plan = planSchema.safeParse(body?.plan)
    const title = typeof body?.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Report"
    const purpose = typeof body?.purpose === "string" ? body.purpose.trim().slice(0, 300) : null
    const user = await reportUserFor(auth, request)
    if (!user) return fail("Forbidden", 403)
    const out = await executeReport(user, parsed.spec, {
      allowFull: !!purpose,
      purpose,
      source: purpose ? "reveal" : "rerun",
      conversationId: conv.id,
      title,
      plan: plan.success ? plan.data : null,
    })
    if (!out.ok) return json({ error: out.error }, out.kind === "failed" ? 500 : out.kind === "denied" ? 403 : 400)
    return json({ report: out.report, needPurpose: out.needPurpose })
  } catch (error) {
    return handleError("run report", error)
  }
}

/**
 * POST /api/claude-bot/conversations/[id]/report/export — records an Excel / PDF / print of a
 * report on screen (the file holds only rows the server already returned, masked as on screen).
 */
export async function logReportExport(request: Request, ctx: Ctx): Promise<NextResponse> {
  const auth = await requireClaudeBot()
  if (auth instanceof NextResponse) return auth
  try {
    const conv = await getConversation(auth.session.userId, (await ctx.params).id)
    if (!conv) return fail("Conversation not found", 404)
    const body = await request.json().catch(() => null)
    if (!body || !["EXCEL", "PDF", "PRINT"].includes(String(body.format).toUpperCase())) return fail("Unknown export.", 400)
    const user = await reportUserFor(auth, request)
    if (!user) return fail("Forbidden", 403)
    await logExport(user, body, conv.id)
    return json({ ok: true })
  } catch (error) {
    return handleError("export log", error)
  }
}
