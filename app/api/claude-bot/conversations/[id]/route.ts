// Claude Bot: one own conversation — read (GET), rename (PATCH), delete (DELETE).
export {
  getOwnConversation as GET,
  renameOwnConversation as PATCH,
  deleteOwnConversation as DELETE,
} from "@/lib/claude-bot/claude-bot-controller"
export const dynamic = "force-dynamic"
