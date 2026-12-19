// Claude Bot settings (Manage Claude Bot Settings). The API key itself is never returned.
export { getBotSettings as GET, updateBotSettings as PUT } from "@/lib/claude-bot/claude-bot-controller"
export const dynamic = "force-dynamic"
