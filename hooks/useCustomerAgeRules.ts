"use client"

import { useEffect, useState } from "react"
import type { CustomerAgeLimits } from "@/lib/customer-age"

export interface CustomerAgeRules {
  /** Configured limits (Settings → Configurations → Customer Age Validation); null until loaded */
  ageLimits: CustomerAgeLimits | null
  /** The session's business date (YYYY-MM-DD); "" until loaded */
  businessDate: string
}

/**
 * Age limits and business date for the customer forms (GET /api/configs/customer-age),
 * read afresh each time a form opens so a changed setting applies at once.
 * Until loaded, only "required" is checked on the page; the server checks everything on save.
 */
export function useCustomerAgeRules(): CustomerAgeRules {
  const [rules, setRules] = useState<CustomerAgeRules>({ ageLimits: null, businessDate: "" })
  useEffect(() => {
    let cancelled = false
    fetch("/api/configs/customer-age", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d?.success) return
        setRules({ ageLimits: { min: Number(d.min_age), max: Number(d.max_age) }, businessDate: d.business_date || "" })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  return rules
}
