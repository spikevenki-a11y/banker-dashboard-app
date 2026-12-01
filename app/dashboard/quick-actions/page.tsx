"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowDown, ArrowLeft, ArrowUp, Loader2, RotateCcw, Save, X } from "lucide-react"
import { DashboardWrapper } from "../../_components/dashboard-wrapper"
import { IconSlot, Panel, PanelSubtitle, PanelTitle } from "../_components/panel"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useAuth } from "@/lib/auth-context"
import { popup } from "@/lib/popup"
import {
  MAX_QUICK_ACTIONS,
  QUICK_ACTION_MODULES,
  availableQuickActions,
  quickActionsByIds,
  sameQuickActionIds,
} from "@/lib/quick-actions"

// Dashboard → Quick Actions configuration: pick which actions the dashboard card shows,
// and in what order. Saved per user (user_quick_actions) via /api/dashboard/quick-actions.

export default function QuickActionsSettingsPage() {
  const router = useRouter()
  const { user } = useAuth()
  const role = (user as any)?.role as string | undefined

  // Only actions this user may open are offered
  const available = useMemo(() => availableQuickActions(role), [role])
  const groups = useMemo(
    () =>
      QUICK_ACTION_MODULES.map((module) => ({ module, actions: available.filter((a) => a.module === module) })).filter(
        (g) => g.actions.length > 0
      ),
    [available]
  )

  const [saved, setSaved] = useState<string[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [isDefault, setIsDefault] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [busy, setBusy] = useState<"save" | "reset" | null>(null)

  const load = () => {
    setLoadError("")
    setSaved(null)
    fetch("/api/dashboard/quick-actions", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null)
        if (!res.ok || !Array.isArray(data?.ids)) throw new Error(data?.error || "Failed to load quick actions")
        setSaved(data.ids)
        setSelected(data.ids)
        setIsDefault(!!data.isDefault)
      })
      .catch((e) => setLoadError(e?.message || "Failed to load quick actions"))
  }
  useEffect(load, [])

  const selectedSet = new Set(selected)
  const atLimit = selected.length >= MAX_QUICK_ACTIONS
  const dirty = saved !== null && !sameQuickActionIds(selected, saved)

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => (on ? (prev.includes(id) || prev.length >= MAX_QUICK_ACTIONS ? prev : [...prev, id]) : prev.filter((x) => x !== id)))

  const move = (index: number, delta: number) =>
    setSelected((prev) => {
      const to = index + delta
      if (to < 0 || to >= prev.length) return prev
      const next = [...prev]
      ;[next[index], next[to]] = [next[to], next[index]]
      return next
    })

  const save = async () => {
    if (selected.length === 0) {
      popup.warning("Select at least one quick action.")
      return
    }
    setBusy("save")
    try {
      const res = await fetch("/api/dashboard/quick-actions", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selected }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "Failed to save quick actions")
      setSaved(data.ids)
      setSelected(data.ids)
      setIsDefault(!!data.isDefault)
      popup.success("Quick actions saved.")
      router.push("/dashboard")
    } catch (e: any) {
      popup.error(e?.message || "Failed to save quick actions")
    } finally {
      setBusy(null)
    }
  }

  const reset = async () => {
    const ok = await popup.confirm({
      title: "Reset to default",
      message: "Replace your quick actions with the default set? Your current selection will be removed.",
      confirmText: "Reset",
    })
    if (!ok) return
    setBusy("reset")
    try {
      const res = await fetch("/api/dashboard/quick-actions", { method: "DELETE", credentials: "include" })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "Failed to reset quick actions")
      setSaved(data.ids)
      setSelected(data.ids)
      setIsDefault(true)
      popup.success("Quick actions reset to default.")
    } catch (e: any) {
      popup.error(e?.message || "Failed to reset quick actions")
    } finally {
      setBusy(null)
    }
  }

  const selectedActions = quickActionsByIds(selected)

  return (
    <DashboardWrapper>
      <div className="@container -m-6 min-h-[calc(100%+3rem)] bg-ardb-page p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col gap-6">
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <Link
                href="/dashboard"
                className="inline-flex w-fit items-center gap-1 text-xs font-semibold text-ardb-brand hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to dashboard
              </Link>
              <h1 className="text-2xl font-bold leading-9 text-ardb-ink sm:text-[28px]">Quick Actions</h1>
              <p className="text-sm leading-5 text-ardb-muted">
                Choose the shortcuts shown in Quick actions on your dashboard. Up to {MAX_QUICK_ACTIONS}.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={reset} disabled={saved === null || busy !== null || isDefault}>
                {busy === "reset" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                Reset to Default
              </Button>
              <Button onClick={save} disabled={saved === null || busy !== null || !dirty || selected.length === 0}>
                {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save
              </Button>
            </div>
          </header>

          {loadError ? (
            <Panel>
              <p className="text-sm text-destructive" role="alert">{loadError}</p>
              <Button variant="outline" className="w-fit" onClick={load}>Try again</Button>
            </Panel>
          ) : saved === null ? (
            <Panel className="flex-row items-center gap-2 text-sm text-ardb-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading quick actions…
            </Panel>
          ) : (
            <div className="grid items-start gap-6 @5xl:grid-cols-[minmax(0,1fr)_360px]">
              {/* All available actions, by module */}
              <Panel>
                <div className="flex flex-col gap-1">
                  <PanelTitle>Available actions</PanelTitle>
                  <PanelSubtitle>Tick an action to add it to your dashboard; untick to remove it.</PanelSubtitle>
                </div>
                <div className="flex flex-col gap-5">
                  {groups.map(({ module, actions }) => (
                    <section key={module} className="flex flex-col gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-ardb-muted">{module}</h3>
                      <div className="grid gap-2 @lg:grid-cols-2 @3xl:grid-cols-3">
                        {actions.map((action) => {
                          const checked = selectedSet.has(action.id)
                          const disabled = !checked && atLimit
                          return (
                            <label
                              key={action.id}
                              className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors ${
                                checked
                                  ? "border-ardb-brand/50 bg-ardb-icon-surface"
                                  : "border-ardb-border bg-ardb-subtle hover:border-ardb-brand/30"
                              } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
                              title={disabled ? `You can select up to ${MAX_QUICK_ACTIONS} quick actions` : action.href}
                            >
                              <Checkbox
                                checked={checked}
                                disabled={disabled}
                                onCheckedChange={(v) => toggle(action.id, v === true)}
                              />
                              <span className="font-medium text-ardb-ink">{action.label}</span>
                            </label>
                          )
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </Panel>

              {/* The selection, in dashboard order */}
              <Panel className="@5xl:sticky @5xl:top-4">
                <div className="flex items-center justify-between gap-2">
                  <PanelTitle>Your quick actions</PanelTitle>
                  <span className="text-xs font-semibold text-ardb-muted">
                    {selected.length} / {MAX_QUICK_ACTIONS}
                  </span>
                </div>
                {selectedActions.length === 0 ? (
                  <p className="text-sm text-ardb-muted">No actions selected. Tick at least one action to save.</p>
                ) : (
                  <ol className="flex flex-col gap-2">
                    {selectedActions.map((action, i) => (
                      <li
                        key={action.id}
                        className="flex items-center gap-3 rounded-lg border border-ardb-border bg-ardb-subtle px-2 py-1.5"
                      >
                        <IconSlot name={action.icon} slot={32} icon={18} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ardb-ink">{action.label}</p>
                          <p className="truncate text-[11px] text-ardb-muted">{action.module}</p>
                        </div>
                        <div className="flex shrink-0 items-center">
                          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Move ${action.label} up`}
                            disabled={i === 0} onClick={() => move(i, -1)}>
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Move ${action.label} down`}
                            disabled={i === selectedActions.length - 1} onClick={() => move(i, 1)}>
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove ${action.label}`}
                            onClick={() => toggle(action.id, false)}>
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                <p className="text-[11px] text-ardb-muted">
                  {dirty ? "You have unsaved changes." : isDefault ? "Showing the default quick actions." : "Saved."}
                </p>
              </Panel>
            </div>
          )}
        </div>
      </div>
    </DashboardWrapper>
  )
}
