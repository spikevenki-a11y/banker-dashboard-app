"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useAuth } from "@/lib/auth-context"
import { defaultQuickActionIds, quickActionsByIds, type QuickAction } from "@/lib/quick-actions"
import { DesignIcon, IconSlot, Panel, PanelTitle } from "./panel"

const TILE =
  "flex h-[104px] flex-col items-center justify-center gap-2 rounded-lg border border-ardb-border bg-ardb-subtle px-1.5 py-3 text-center @[20rem]:p-3"

/** The signed-in user's quick actions (saved on Dashboard → Quick Actions settings). */
function useQuickActions(): QuickAction[] | null {
  const { user } = useAuth()
  const [actions, setActions] = useState<QuickAction[] | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch("/api/dashboard/quick-actions", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null)
        if (!res.ok || !Array.isArray(data?.ids)) throw new Error("load failed")
        if (!cancelled) setActions(quickActionsByIds(data.ids))
      })
      .catch(() => {
        // Couldn't load the saved selection: show the defaults so the card still works
        if (!cancelled) setActions(quickActionsByIds(defaultQuickActionIds((user as any)?.role)))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return actions
}

export function QuickActionsCard() {
  const actions = useQuickActions()

  return (
    <Panel className="@container">
      <div className="flex items-center gap-3">
        <PanelTitle className="flex-1">Quick actions</PanelTitle>
        <Link
          href="/dashboard/quick-actions"
          aria-label="Quick action settings"
          title="Quick action settings"
          className="rounded-md p-0.5 transition-opacity hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ardb-brand"
        >
          <DesignIcon name="settings" size={18} />
        </Link>
      </div>

      <div className="grid grid-cols-3 gap-3 @[20rem]:gap-4">
        {actions === null
          ? Array.from({ length: 6 }, (_, i) => (
              <div key={i} className={`${TILE} animate-pulse`} aria-hidden>
                <div className="h-10 w-10 rounded-full bg-ardb-icon-surface" />
                <div className="h-3 w-16 rounded bg-ardb-border" />
              </div>
            ))
          : actions.map((action) => (
              <Link
                key={action.id}
                href={action.href}
                className={`${TILE} transition-colors hover:border-ardb-brand/40 hover:bg-ardb-icon-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ardb-brand`}
              >
                <IconSlot name={action.icon} slot={40} icon={24} />
                <span className="text-xs font-semibold leading-4 text-ardb-ink">{action.label}</span>
              </Link>
            ))}
      </div>

      {actions !== null && actions.length === 0 && (
        <p className="text-xs text-ardb-muted">
          No quick actions selected.{" "}
          <Link href="/dashboard/quick-actions" className="font-semibold text-ardb-brand hover:underline">
            Choose quick actions
          </Link>
        </p>
      )}
    </Panel>
  )
}
