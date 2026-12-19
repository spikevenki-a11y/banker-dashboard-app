// Claude Bot: own conversations — list / search (GET), start (POST), delete all own (DELETE).
export {
  listOwnConversations as GET,
  startConversation as POST,
  deleteOwnConversations as DELETE,
} from "@/lib/claude-bot/claude-bot-controller"
export const dynamic = "force-dynamic"
