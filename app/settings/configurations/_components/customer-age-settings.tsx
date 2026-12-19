"use client"

import { useEffect, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Loader2 } from "lucide-react"
import { popup } from "@/lib/popup"
import { MAX_CONFIGURABLE_AGE, validateAgeLimits } from "@/lib/customer-age"

// Settings → Configurations → Customer Age Validation.
// Minimum / maximum customer age for Create Customer and Edit Member
// (GET / PUT /api/configs/customer-age). Only administrators can save; the server
// checks the role and the values again.

export const CUSTOMER_AGE_SECTION = {
  id: "customer_age",
  title: "Customer Age Validation",
  description: "Minimum and maximum customer age accepted on Create Customer and Edit Member",
}

export function CustomerAgeSettings({ onDone }: { onDone: () => void }) {
  const [min, setMin] = useState("")
  const [max, setMax] = useState("")
  const [saved, setSaved] = useState<{ min: number; max: number } | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [serverErrors, setServerErrors] = useState<{ min_age?: string; max_age?: string }>({})

  useEffect(() => {
    let cancelled = false
    fetch("/api/configs/customer-age", { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => null)
        if (cancelled) return
        if (!r.ok || !d?.success) throw new Error(d?.error || "Failed to load the customer age limits")
        setMin(String(d.min_age))
        setMax(String(d.max_age))
        setSaved({ min: d.min_age, max: d.max_age })
        setCanEdit(!!d.can_edit)
      })
      .catch((e) => !cancelled && setLoadError(e.message))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  const checked = validateAgeLimits(min, max)
  const errors = checked.ok ? {} : checked.errors
  const minError = errors.min || serverErrors.min_age
  const maxError = errors.max || serverErrors.max_age
  const changed = !saved || String(saved.min) !== min.trim() || String(saved.max) !== max.trim()

  const save = async () => {
    if (!checked.ok || !canEdit) return
    setSaving(true)
    setServerErrors({})
    try {
      const res = await fetch("/api/configs/customer-age", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ min_age: checked.limits.min, max_age: checked.limits.max }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (d.field_errors) setServerErrors(d.field_errors)
        throw new Error(res.status === 403 ? "Only administrators can change these settings." : d.error || "Failed to save")
      }
      setSaved({ min: d.min_age, max: d.max_age })
      popup.success(`Customer age limits saved: ${d.min_age} to ${d.max_age} years.`)
    } catch (e: any) {
      popup.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    )
  }
  if (loadError) return <p className="text-sm text-destructive">{loadError}</p>

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Customer Age Validation</CardTitle>
          <CardDescription>
            A customer&apos;s age on the business date must be within these limits on Create Customer and when the date of
            birth is changed in Edit Member. Existing customers are not affected until their date of birth is changed.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid max-w-xl gap-5 sm:grid-cols-2">
          <AgeField id="customer-min-age" label="Minimum Customer Age" value={min} onChange={setMin} error={minError} disabled={!canEdit} />
          <AgeField id="customer-max-age" label="Maximum Customer Age" value={max} onChange={setMax} error={maxError} disabled={!canEdit} />
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Whole numbers from 1 to {MAX_CONFIGURABLE_AGE}; the minimum cannot be more than the maximum.
            {!canEdit && " Only administrators can change these settings."}
          </p>
        </CardContent>
      </Card>
      <div className="flex justify-end gap-3">
        <Button variant="outline" onClick={onDone} className="bg-transparent">
          {canEdit ? "Cancel" : "Back"}
        </Button>
        {canEdit && (
          <Button onClick={save} disabled={saving || !checked.ok || !changed}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save Changes
          </Button>
        )}
      </div>
    </>
  )
}

function AgeField(p: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; disabled: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={p.id}>
        {p.label}
        <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>
      </Label>
      <Input
        id={p.id}
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_CONFIGURABLE_AGE}
        step={1}
        value={p.value}
        disabled={p.disabled}
        onChange={(e) => p.onChange(e.target.value)}
        aria-invalid={p.error ? true : undefined}
        aria-describedby={p.error ? `${p.id}-error` : undefined}
        className={p.error ? "border-destructive focus-visible:ring-destructive" : undefined}
      />
      {p.error && (
        <p id={`${p.id}-error`} role="alert" className="text-xs text-destructive">
          {p.error}
        </p>
      )}
    </div>
  )
}
