// Claude Bot: messages of one own conversation — page through (GET), send / retry with a
// streamed reply (POST, server-sent events).
export { listConversationMessages as GET, sendMessage as POST } from "@/lib/claude-bot/claude-bot-controller"
export const dynamic = "force-dynamic"
// replies can take minutes; the Anthropic call has its own timeout (settings)
export const maxDuration = 300
