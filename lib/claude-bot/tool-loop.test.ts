// Claude Bot — the tool loop in createReply, against a scripted SDK stream (no network):
// tools run only on a complete tool_use turn, results go back in order, Claude's turns are
// sent back exactly as received, the number of rounds is capped, text is streamed.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

type Msg = { content: any[]; stop_reason: string; model?: string; usage?: Record<string, number> }
let script: Msg[] = []
const calls: any[] = []

vi.mock("@anthropic-ai/sdk", async (orig) => {
  const actual = await orig<typeof import("@anthropic-ai/sdk")>()
  class Fake extends actual.default {
    constructor(o: ConstructorParameters<typeof actual.default>[0]) {
      super(o)
      ;(this as any).beta = {
        messages: {
          stream: (params: any) => {
            calls.push(structuredClone(params))
            const msg = script.shift() ?? { content: [{ type: "text", text: "(end)" }], stop_reason: "end_turn" }
            const handlers: ((t: string) => void)[] = []
            return {
              on: (ev: string, fn: (t: string) => void) => {
                if (ev === "text") handlers.push(fn)
              },
              finalMessage: async () => {
                for (const b of msg.content) if (b.type === "text") handlers.forEach((h) => h(b.text))
                return { model: "m", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2 }, ...msg }
              },
            }
          },
        },
      }
    }
  }
  return { ...actual, default: Fake }
})

const { createReply } = await import("./anthropic-client-service")

const settings = {
  model: "claude-test",
  maxTokens: 1000,
  effort: null,
  systemPrompt: "",
  streaming: true,
  refusalFallback: false,
  apiKey: "sk-ant-test-key-000000000000",
  requestTimeoutMs: 1000,
} as any

const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input })

beforeEach(() => {
  script = []
  calls.length = 0
})

describe("tool loop", () => {
  it("runs the tools Claude asks for and sends the results back until Claude answers", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-1" }
    const firstTurn = [thinking, { type: "text", text: "Checking the loans." }, toolUse("t1", "lookup_values", { dataset: "loans", field: "scheme" }), toolUse("t2", "run_report", { x: 1 })]
    script = [
      { content: structuredClone(firstTurn), stop_reason: "tool_use" },
      { content: [{ type: "text", text: "There are 12 gold loans." }], stop_reason: "end_turn" },
    ]
    const ran: string[] = []
    const texts: string[] = []
    const r = await createReply({
      settings,
      system: "S",
      messages: [{ role: "user", content: "gold loans" }],
      signal: new AbortController().signal,
      onText: (t) => texts.push(t),
      tools: [{ name: "lookup_values", input_schema: { type: "object" } }, { name: "run_report", input_schema: { type: "object" } }],
      runTool: async (name) => {
        ran.push(name)
        return name === "run_report" ? { content: "bad spec", isError: true } : { content: '{"values":[]}', isError: false }
      },
    })
    expect(ran).toEqual(["lookup_values", "run_report"])
    expect(calls).toHaveLength(2)
    const second = calls[1].messages
    // Claude's turn sent back exactly as received (thinking included), then the results in order
    expect(second[1]).toEqual({ role: "assistant", content: firstTurn })
    expect(second[2].content).toEqual([
      { type: "tool_result", tool_use_id: "t1", content: '{"values":[]}' },
      { type: "tool_result", tool_use_id: "t2", content: "bad spec", is_error: true },
    ])
    expect(calls[0].tool_choice).toEqual({ type: "auto" })
    expect(r.text).toBe("Checking the loans.\n\nThere are 12 gold loans.")
    expect(texts.join("")).toBe(r.text)
    expect(r).toMatchObject({ calls: 2, inputTokens: 20, outputTokens: 10, stopReason: "end_turn" })
  })

  it("does not run a tool cut off by max_tokens", async () => {
    script = [{ content: [toolUse("t1", "run_report", {})], stop_reason: "max_tokens" }]
    const runTool = vi.fn()
    const r = await createReply({
      settings, system: "S", messages: [{ role: "user", content: "q" }], signal: new AbortController().signal, onText: () => {},
      tools: [{ name: "run_report", input_schema: { type: "object" } }], runTool,
    })
    expect(runTool).not.toHaveBeenCalled()
    expect(r.text).toMatch(/maximum length/)
  })

  it("caps the rounds of tool calls", async () => {
    script = Array.from({ length: 20 }, (_, i) => ({ content: [toolUse(`t${i}`, "describe_dataset", { dataset: "loans" })], stop_reason: "tool_use" }))
    const runTool = vi.fn(async () => ({ content: "{}", isError: false }))
    const r = await createReply({
      settings, system: "S", messages: [{ role: "user", content: "q" }], signal: new AbortController().signal, onText: () => {},
      tools: [{ name: "describe_dataset", input_schema: { type: "object" } }], runTool, maxToolRounds: 3,
    })
    expect(runTool).toHaveBeenCalledTimes(3)
    expect(calls.length).toBeLessThanOrEqual(5)
    expect(JSON.stringify(calls[calls.length - 1].messages)).toMatch(/Tool limit for this reply reached/)
    expect(r.stopReason).toBe("tool_limit")
  })

  it("with streaming off, the text is passed on once", async () => {
    script = [{ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" }]
    const texts: string[] = []
    await createReply({ settings: { ...settings, streaming: false }, system: "S", messages: [{ role: "user", content: "q" }], signal: new AbortController().signal, onText: (t) => texts.push(t) })
    expect(texts).toEqual(["Done."])
    expect(calls[0].tools).toBeUndefined()
  })
})
