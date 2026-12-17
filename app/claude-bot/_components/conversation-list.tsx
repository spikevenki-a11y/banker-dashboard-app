"use client"

import { useState } from "react"
import { Check, Loader2, MessageSquare, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import type { ClaudeBotAccess, ConversationSummary } from "@/lib/claude-bot/types"

type Props = {
  access: ClaudeBotAccess
  conversations: ConversationSummary[]
  activeId: string | null
  search: string
  loading: boolean
  hasMore: boolean
  onSearch: (q: string) => void
  onSelect: (id: string) => void
  onNew: () => void
  onRename: (id: string, title: string) => Promise<void>
  onDelete: (id: string) => void
  onDeleteAll: () => void
  onLoadMore: () => void
}

function when(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })
}

export function ConversationList(p: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState("")

  const saveRename = async (id: string) => {
    const t = draft.trim()
    if (t) await p.onRename(id, t)
    setEditing(null)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b p-3">
        {p.access.start && (
          <Button onClick={p.onNew} className="w-full justify-start gap-2" size="sm">
            <Plus className="h-4 w-4" /> New chat
          </Button>
        )}
        {p.access.history && (
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={p.search}
              onChange={(e) => p.onSearch(e.target.value)}
              placeholder="Search chats"
              className="h-8 pl-8 text-sm"
              aria-label="Search conversations"
            />
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!p.access.history ? (
          <p className="p-3 text-xs text-muted-foreground">You do not have permission to see past conversations.</p>
        ) : p.conversations.length === 0 && !p.loading ? (
          <p className="p-3 text-xs text-muted-foreground">{p.search ? "No chats match your search." : "No conversations yet."}</p>
        ) : (
          <ul className="space-y-0.5">
            {p.conversations.map((c) => (
              <li key={c.id}>
                {editing === c.id ? (
                  <form
                    className="flex items-center gap-1 px-1 py-1"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void saveRename(c.id)
                    }}
                  >
                    <Input
                      autoFocus
                      value={draft}
                      maxLength={200}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                      className="h-7 text-sm"
                      aria-label="New title"
                    />
                    <Button type="submit" size="icon" variant="ghost" className="h-7 w-7" aria-label="Save title">
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditing(null)} aria-label="Cancel">
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </form>
                ) : (
                  <div
                    className={cn(
                      "group flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted",
                      p.activeId === c.id && "bg-muted font-medium",
                    )}
                  >
                    <button type="button" onClick={() => p.onSelect(c.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate" title={c.title}>
                        {c.title}
                      </span>
                    </button>
                    <span className="shrink-0 text-[11px] text-muted-foreground group-hover:hidden">{when(c.updatedAt)}</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground group-hover:block data-[state=open]:block"
                          aria-label={`Options for ${c.title}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() => {
                            setDraft(c.title)
                            setEditing(c.id)
                          }}
                        >
                          <Pencil className="mr-2 h-3.5 w-3.5" /> Rename
                        </DropdownMenuItem>
                        {p.access.delete && (
                          <DropdownMenuItem onSelect={() => p.onDelete(c.id)} className="text-destructive focus:text-destructive">
                            <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {p.loading && (
          <div className="flex justify-center p-3">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        )}
        {p.hasMore && !p.loading && (
          <Button variant="ghost" size="sm" className="mt-1 w-full text-xs" onClick={p.onLoadMore}>
            Load more
          </Button>
        )}
      </div>

      {p.access.delete && p.access.history && p.conversations.length > 0 && (
        <div className="border-t p-2">
            <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-xs text-muted-foreground hover:text-destructive" onClick={p.onDeleteAll}>
              <Trash2 className="h-3.5 w-3.5" /> Delete all my chats
            </Button>
        </div>
      )}
    </div>
  )
}
