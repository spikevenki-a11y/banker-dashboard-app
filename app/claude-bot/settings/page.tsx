"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, KeyRound, Loader2, RefreshCw, Save, ShieldCheck, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AccessDenied } from "@/components/access-denied"
import { useAuth } from "@/lib/auth-context"
import { popup } from "@/lib/popup"
import { EFFORT_LEVELS, type AdminSettings } from "@/lib/claude-bot/types"
import { DashboardWrapper } from "../../_components/dashboard-wrapper"

// Claude Bot settings (permission CLAUDE_BOT_MANAGE_SETTINGS; the API key itself only by an
// administrator). The key is sent to the server once and stored encrypted there, or comes
// from the server environment; this screen never receives it back, only its last 4 characters.

type Form = Omit<AdminSettings, "updatedAt" | "apiKey" | "environmentModel">

const toForm = (s: AdminSettings): Form => ({
  model: s.model,
  maxTokens: s.maxTokens,
  effort: s.effort,
  systemPrompt: s.systemPrompt,
  streaming: s.streaming,
  refusalFallback: s.refusalFallback,
  maxFileMb: s.maxFileMb,
  maxFiles: s.maxFiles,
  historyMessages: s.historyMessages,
  ratePerMinute: s.ratePerMinute,
  ratePerDay: s.ratePerDay,
  retentionDays: s.retentionDays,
  requestTimeoutSec: s.requestTimeoutSec,
})

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `Request failed (${res.status})`), { status: res.status })
  return data as T
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export default function ClaudeBotSettingsPage() {
  const { user } = useAuth()
  const [settings, setSettings] = useState<AdminSettings | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [denied, setDenied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [keyInput, setKeyInput] = useState("")
  const [models, setModels] = useState<{ id: string; name: string }[] | null>(null)
  const [modelsLoading, setModelsLoading] = useState(false)
  const isAdmin = user?.role === "admin"

  const apply = (s: AdminSettings) => {
    setSettings(s)
    setForm(toForm(s))
  }

  useEffect(() => {
    api<{ settings: AdminSettings }>("/api/claude-bot/settings")
      .then((d) => apply(d.settings))
      .catch((e) => (e.status === 403 || e.status === 401 ? setDenied(true) : void popup.error(e)))
  }, [])

  const loadModels = async () => {
    setModelsLoading(true)
    try {
      const d = await api<{ models: { id: string; name: string }[] }>("/api/claude-bot/settings/models")
      setModels(d.models)
    } catch (e) {
      void popup.error(e, { title: "Could not list models" })
    } finally {
      setModelsLoading(false)
    }
  }

  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      const d = await api<{ settings: AdminSettings }>("/api/claude-bot/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, model: form.model?.trim() || null }),
      })
      apply(d.settings)
      void popup.success("Claude Bot settings saved.")
    } catch (e) {
      void popup.error(e)
    } finally {
      setSaving(false)
    }
  }

  const saveKey = async () => {
    const key = keyInput.trim()
    if (!key) return
    try {
      const d = await api<{ settings: AdminSettings }>("/api/claude-bot/settings/api-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key }),
      })
      setKeyInput("")
      apply(d.settings)
      void popup.success("API key saved (encrypted on the server).")
    } catch (e) {
      void popup.error(e)
    }
  }

  const removeKey = async () => {
    const ok = await popup.confirm({
      title: "Remove API key",
      message: "Remove the saved API key? Claude Bot stops working until a new key is added.",
      confirmText: "Remove",
      destructive: true,
      onConfirm: async () => {
        const d = await api<{ settings: AdminSettings }>("/api/claude-bot/settings/api-key", { method: "DELETE" })
        apply(d.settings)
      },
    })
    if (ok) void popup.success("API key removed.")
  }

  if (denied) {
    return (
      <DashboardWrapper>
        <AccessDenied />
      </DashboardWrapper>
    )
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f))
  const num = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) as never)

  return (
    <DashboardWrapper>
      <div className="mx-auto max-w-4xl space-y-6 pb-10">
        <div className="flex items-center justify-between gap-3">
          <div>
            <Button variant="ghost" size="sm" asChild className="-ml-2 mb-1">
              <Link href="/claude-bot">
                <ArrowLeft className="h-4 w-4" /> Claude Bot
              </Link>
            </Button>
            <h1 className="text-2xl font-bold tracking-tight">Claude Bot settings</h1>
            <p className="text-sm text-muted-foreground">
              Separate from the Report Bot. Changes apply to new messages within a few seconds.
              {settings?.updatedAt && <> Last changed {new Date(settings.updatedAt).toLocaleString("en-IN")}.</>}
            </p>
          </div>
          <Button onClick={() => void save()} disabled={!form || saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
          </Button>
        </div>

        {!form || !settings ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <KeyRound className="h-4 w-4" /> API key
                </CardTitle>
                <CardDescription>
                  Kept on the server only. It is never sent to the browser, shown in full, or included in anything sent to Claude.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {settings.apiKey.source === "environment" ? (
                  <p className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" /> Using the server environment key (ANTHROPIC_API_KEY) ending in
                    <code className="rounded bg-muted px-1">…{settings.apiKey.last4}</code>. Change it in the server environment.
                  </p>
                ) : settings.apiKey.source === "stored" ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-600" /> A key ending in
                      <code className="rounded bg-muted px-1">…{settings.apiKey.last4}</code> is stored encrypted.
                    </p>
                    {isAdmin && (
                      <Button variant="outline" size="sm" onClick={() => void removeKey()}>
                        <Trash2 className="h-4 w-4" /> Remove
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="text-amber-700">No API key is configured. Claude Bot cannot answer until one is added.</p>
                )}

                {settings.apiKey.source !== "environment" &&
                  (!isAdmin ? (
                    <p className="text-xs text-muted-foreground">Only an administrator can change the API key.</p>
                  ) : settings.apiKey.canStore ? (
                    <form
                      className="flex flex-wrap gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void saveKey()
                      }}
                    >
                      <Input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={keyInput}
                        onChange={(e) => setKeyInput(e.target.value)}
                        placeholder={settings.apiKey.source === "stored" ? "Paste a new key to replace it" : "Paste the Anthropic API key"}
                        className="max-w-md"
                        aria-label="Anthropic API key"
                      />
                      <Button type="submit" disabled={!keyInput.trim()}>
                        Save key
                      </Button>
                    </form>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      To save a key here, the server needs CLAUDE_BOT_SECRET (32+ random characters) in its environment, used to encrypt
                      the key. Alternatively set ANTHROPIC_API_KEY in the server environment.
                    </p>
                  ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Model and responses</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-5 sm:grid-cols-2">
                <Field
                  label="Model"
                  hint={
                    <>
                      {settings.environmentModel ? <>Empty = server default ({settings.environmentModel}). </> : <>Required. </>}
                      Use &quot;List models&quot; to pick one your key can use.
                    </>
                  }
                >
                  <div className="flex gap-2">
                    {models ? (
                      <Select value={form.model ?? ""} onValueChange={(v) => set("model", v)}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Choose a model" />
                        </SelectTrigger>
                        <SelectContent>
                          {models.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name} <span className="text-muted-foreground">({m.id})</span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input value={form.model ?? ""} onChange={(e) => set("model", e.target.value)} placeholder="Model id" />
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void loadModels()}
                      disabled={modelsLoading || settings.apiKey.source === "none"}
                      title="List the models available to the API key"
                    >
                      {modelsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                      <span className="hidden sm:inline">List models</span>
                    </Button>
                  </div>
                </Field>
                <Field label="Max tokens per reply" hint="256 – 128,000. Long answers stop at this length.">
                  <Input type="number" min={256} max={128000} value={form.maxTokens} onChange={num("maxTokens")} />
                </Field>
                <Field label="Effort" hint="How much the model thinks before answering. Default = the model's own default.">
                  <Select value={form.effort ?? "default"} onValueChange={(v) => set("effort", v === "default" ? null : (v as Form["effort"]))}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">Model default</SelectItem>
                      {EFFORT_LEVELS.map((e) => (
                        <SelectItem key={e} value={e}>
                          {e}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Temperature" hint="Not supported: the Anthropic API version this app uses rejects temperature for every model.">
                  <Input disabled value="Not supported" />
                </Field>
                <div className="flex items-center justify-between gap-4 rounded-md border p-3">
                  <div>
                    <Label className="text-sm">Stream responses</Label>
                    <p className="text-xs text-muted-foreground">Show the answer as it is written. Off = show it when complete.</p>
                  </div>
                  <Switch checked={form.streaming} onCheckedChange={(v) => set("streaming", v)} />
                </div>
                <div className="flex items-center justify-between gap-4 rounded-md border p-3">
                  <div>
                    <Label className="text-sm">Refusal fallback</Label>
                    <p className="text-xs text-muted-foreground">
                      If the model declines on policy grounds, the API retries on a suitable fallback model (beta). Turn off for models that
                      do not support it, such as Haiku.
                    </p>
                  </div>
                  <Switch checked={form.refusalFallback} onCheckedChange={(v) => set("refusalFallback", v)} />
                </div>
                <div className="sm:col-span-2">
                  <Field
                    label="System instructions"
                    hint="Added after Claude Bot's built-in rules (no database access, attachments are data, never reveal configuration). Not shown to users."
                  >
                    <Textarea
                      rows={6}
                      maxLength={20000}
                      value={form.systemPrompt}
                      onChange={(e) => set("systemPrompt", e.target.value)}
                      placeholder="e.g. Answer in simple English. Show amounts in lakhs in summaries."
                    />
                  </Field>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Attachments, limits and retention</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-5 sm:grid-cols-3">
                <Field label="Files per message" hint="0 turns attachments off.">
                  <Input type="number" min={0} max={10} value={form.maxFiles} onChange={num("maxFiles")} />
                </Field>
                <Field label="Max file size (MB)" hint="1 – 25. One message is capped at 25 MB in total.">
                  <Input type="number" min={1} max={25} value={form.maxFileMb} onChange={num("maxFileMb")} />
                </Field>
                <Field label="History sent to Claude" hint="Most recent messages included as context (2 – 200).">
                  <Input type="number" min={2} max={200} value={form.historyMessages} onChange={num("historyMessages")} />
                </Field>
                <Field label="Messages per minute (per user)">
                  <Input type="number" min={1} max={120} value={form.ratePerMinute} onChange={num("ratePerMinute")} />
                </Field>
                <Field label="Messages per day (per user)">
                  <Input type="number" min={1} max={10000} value={form.ratePerDay} onChange={num("ratePerDay")} />
                </Field>
                <Field label="Request timeout (seconds)" hint="10 – 3600.">
                  <Input type="number" min={10} max={3600} value={form.requestTimeoutSec} onChange={num("requestTimeoutSec")} />
                </Field>
                <Field label="Keep conversations (days)" hint="Chats untouched this long are deleted. 0 = keep until the user deletes them.">
                  <Input type="number" min={0} max={3650} value={form.retentionDays} onChange={num("retentionDays")} />
                </Field>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </DashboardWrapper>
  )
}
