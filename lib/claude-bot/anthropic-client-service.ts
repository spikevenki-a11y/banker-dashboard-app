import "server-only"
import Anthropic from "@anthropic-ai/sdk"
import type { ClaudeBotSettings } from "./settings-service"

// The only place that talks to the Anthropic API (official SDK, server-side only).
// The browser never receives the key, the model settings or the system prompt.

export class ClaudeBotConfigError extends Error {}

let cached: { key: string; timeout: number; client: Anthropic } | null = null

function clientFor(settings: ClaudeBotSettings): Anthropic {
  if (!settings.apiKey) {
    throw new ClaudeBotConfigError("Claude Bot is not configured yet: an administrator must add the Anthropic API key.")
  }
  if (cached && cached.key === settings.apiKey && cached.timeout === settings.requestTimeoutMs) return cached.client
  // maxRetries: the SDK retries connection errors, 408/409/429 and 5xx with backoff
  const client = new Anthropic({ apiKey: settings.apiKey, timeout: settings.requestTimeoutMs, maxRetries: 2 })
  cached = { key: settings.apiKey, timeout: settings.requestTimeoutMs, client }
  return client
}

export interface ReplyResult {
  text: string
  model: string | null
  stopReason: string | null
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  /** API calls made for this reply (1 + one per round of tool calls) */
  calls: number
}

export interface ToolHandlerResult {
  content: string
  isError: boolean
}

export interface ReplyRequest {
  settings: ClaudeBotSettings
  system: string
  messages: Anthropic.Beta.BetaMessageParam[]
  signal: AbortSignal
  /** Called with each piece of text as it arrives (streaming on), or once with the whole text (streaming off). */
  onText: (text: string) => void
  /** Tools Claude may call; each call is passed to runTool and its result sent back. */
  tools?: Anthropic.Beta.BetaTool[]
  runTool?: (name: string, input: unknown) => Promise<ToolHandlerResult>
  /** Rounds of tool calls in one reply before Claude must answer with what it has. */
  maxToolRounds?: number
}

export const MAX_TOOL_ROUNDS = 8

/**
 * One reply from Claude, with tool calls: Claude asks for a tool, the backend runs it, the
 * result goes back, until Claude answers. The request always streams from the API (long answers
 * would otherwise hit HTTP timeouts); with streaming turned off in the settings the text is
 * passed on in one piece when the reply is complete.
 *
 * Within the reply, Claude's own turns are sent back exactly as received (append-only), so its
 * reasoning across tool calls stays valid; earlier replies are replayed as text by buildHistory.
 */
export async function createReply(req: ReplyRequest): Promise<ReplyResult> {
  const { settings } = req
  if (!settings.model) {
    throw new ClaudeBotConfigError("Claude Bot is not configured yet: an administrator must choose a model.")
  }
  const client = clientFor(settings)
  const tools = req.tools?.length && req.runTool ? req.tools : undefined
  const maxRounds = req.maxToolRounds ?? MAX_TOOL_ROUNDS
  const messages: Anthropic.Beta.BetaMessageParam[] = [...req.messages]

  let text = ""
  let model: string | null = null
  let stopReason: string | null = null
  let inputTokens = 0
  let outputTokens = 0
  let cacheReadTokens = 0
  let calls = 0
  let rounds = 0

  // pieces of text from different API calls are separated by a blank line
  const emit = (piece: string) => {
    if (!piece) return
    if (text && !text.endsWith("\n\n") && !piece.startsWith("\n")) {
      const sep = text.endsWith("\n") ? "\n" : "\n\n"
      text += sep
      if (settings.streaming) req.onText(sep)
    }
    text += piece
    if (settings.streaming) req.onText(piece)
  }

  for (;;) {
    const stream = client.beta.messages.stream(
      {
        model: settings.model,
        max_tokens: settings.maxTokens,
        system: req.system,
        messages,
        ...(tools ? { tools, tool_choice: { type: "auto" as const } } : {}),
        // caches the conversation prefix (tools, system prompt with the catalog, earlier turns)
        cache_control: { type: "ephemeral" },
        ...(settings.effort ? { output_config: { effort: settings.effort } } : {}),
        // on a policy refusal the API retries the request on a suitable fallback model
        ...(settings.refusalFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      },
      { signal: req.signal },
    )
    calls++
    let roundText = ""
    let started = false
    stream.on("text", (delta) => {
      if (!started) {
        started = true
        emit(delta)
      } else {
        text += delta
        if (settings.streaming) req.onText(delta)
      }
      roundText += delta
    })

    const message = await stream.finalMessage()
    model = message.model ?? model
    stopReason = message.stop_reason ?? null
    inputTokens += message.usage?.input_tokens ?? 0
    outputTokens += message.usage?.output_tokens ?? 0
    cacheReadTokens += message.usage?.cache_read_input_tokens ?? 0

    // text the stream events did not carry (should not happen, but never lose an answer)
    const full = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
    if (!roundText && full) emit(full)

    // only run tools on a complete tool_use turn (not after max_tokens or a refusal)
    if (stopReason !== "tool_use" || !tools || !req.runTool) break

    const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
    if (!uses.length) break
    rounds++
    messages.push({ role: "assistant", content: message.content as Anthropic.Beta.BetaContentBlockParam[] })
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
    for (const use of uses) {
      if (rounds > maxRounds) {
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: "Tool limit for this reply reached. Answer now with the results you already have, and say what is still missing." })
        continue
      }
      const r = await req.runTool(use.name, use.input)
      results.push({ type: "tool_result", tool_use_id: use.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })
    }
    messages.push({ role: "user", content: results })
    if (rounds > maxRounds + 1) {
      stopReason = "tool_limit"
      break
    }
  }

  let note = ""
  if (stopReason === "refusal") note = "_Claude declined to continue this response._"
  else if (stopReason === "max_tokens") note = "_The response reached the maximum length set by the administrator._"
  else if (stopReason === "tool_limit") note = "_The request needed too many steps. Ask for a narrower report._"
  if (note) emit(note)

  if (!settings.streaming) req.onText(text)

  return {
    text,
    model: model ?? settings.model,
    stopReason,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    calls,
  }
}

export interface ModelChoice {
  id: string
  name: string
}

/** Models the configured key can use (Models API), for the settings screen. */
export async function listModels(settings: ClaudeBotSettings): Promise<ModelChoice[]> {
  const client = clientFor(settings)
  const out: ModelChoice[] = []
  for await (const m of client.models.list({ limit: 100 })) {
    out.push({ id: m.id, name: m.display_name ?? m.id })
    if (out.length >= 200) break
  }
  return out
}

const KEY_PATTERN = /sk-ant-[A-Za-z0-9_\-]+/g

/** Never echo anything that looks like a key, whatever an error message contains. */
export function scrubSecrets(text: string): string {
  return text.replace(KEY_PATTERN, "[redacted]")
}

/** A user-safe message and HTTP status for an error from the API call. */
export function describeError(error: unknown): { status: number; message: string; aborted?: boolean } {
  if (error instanceof Anthropic.APIUserAbortError) return { status: 499, message: "Stopped.", aborted: true }
  if (error instanceof ClaudeBotConfigError) return { status: 503, message: error.message }
  if (error instanceof Anthropic.AuthenticationError) {
    return { status: 502, message: "The Anthropic API rejected Claude Bot's API key. Ask an administrator to check the Claude Bot settings." }
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return { status: 502, message: "Claude Bot's API key is not allowed to use this model or feature. Ask an administrator to check the settings." }
  }
  if (error instanceof Anthropic.NotFoundError) {
    return { status: 502, message: "The model configured for Claude Bot was not found. Ask an administrator to choose another model." }
  }
  if (error instanceof Anthropic.RateLimitError) {
    const after = error.headers?.get?.("retry-after")
    return {
      status: 429,
      message: `Claude is receiving too many requests right now.${after ? ` Try again in about ${after} seconds.` : " Wait a moment and try again."}`,
    }
  }
  if (error instanceof Anthropic.BadRequestError) {
    return { status: 400, message: `Claude could not process this request: ${scrubSecrets(error.message).slice(0, 300)}` }
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return { status: 504, message: "Claude took too long to respond. Try again, or ask a shorter question." }
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return { status: 502, message: "Could not reach the Anthropic API. Check the server's internet connection and try again." }
  }
  if (error instanceof Anthropic.APIError) {
    if (error.status === 529) return { status: 503, message: "Claude is overloaded right now. Try again in a minute." }
    return { status: 502, message: `The Anthropic API returned an error (${error.status ?? "unknown"}). Try again later.` }
  }
  return { status: 500, message: "Something went wrong while talking to Claude. Try again." }
}
