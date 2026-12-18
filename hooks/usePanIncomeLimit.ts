"use client"

import { useEffect, useState } from "react"
import { DEFAULT_PAN_INCOME_LIMIT } from "@/lib/customer-required-fields"

/**
 * The branch's PAN income limit (GET /api/customers/kyc-rules). Starts at the
 * default; null = PAN never mandatory by income. The server re-checks on save.
 */
export function usePanIncomeLimit(): number | null {
  const [limit, setLimit] = useState<number | null>(DEFAULT_PAN_INCOME_LIMIT)
  useEffect(() => {
    let cancelled = false
    fetch("/api/customers/kyc-rules", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.success) setLimit(d.pan_income_limit ?? null)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  return limit
}
