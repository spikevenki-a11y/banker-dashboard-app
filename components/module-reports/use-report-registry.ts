"use client"

// Reports the signed-in user may see, from the Report Registry (GET /api/reports/registry).
// moduleCode given: one module's Reports page. null: every module (the main Reports page).
import useSWR from "swr"
import type { RegistryModule } from "@/lib/reports/registry-core"

export type { RegistryCategory, RegistryModule, RegistryReport } from "@/lib/reports/registry-core"

async function fetchRegistry(url: string): Promise<RegistryModule[]> {
  const res = await fetch(url, { credentials: "include" })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(body?.error || "Unable to load reports")
  return body?.modules ?? []
}

export function useReportRegistry(moduleCode: string | null) {
  const url = moduleCode ? `/api/reports/registry?module=${encodeURIComponent(moduleCode)}` : "/api/reports/registry"
  const { data, error, isLoading, mutate } = useSWR<RegistryModule[]>(url, fetchRegistry, {
    revalidateOnFocus: false,
    dedupingInterval: 30_000,
  })
  return { modules: data, error: error as Error | undefined, isLoading, retry: () => mutate() }
}
