"use client"

import { useEffect, useState } from "react"
import { Lock } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAuth } from "@/lib/auth-context"

// Branch selection shared by the Porting Utilities pages.
//   admin       → All Branches or any branch from the branch master (/api/admin/branches)
//   other roles → fixed to their own branch (the APIs enforce the same rule)

export const ALL_BRANCHES = "ALL"

export type BranchOption = { branchId: string; branchName: string; branchCode?: string }

export function useBranchScope() {
  const { user, isLoading: authLoading } = useAuth()
  const isAdmin = user?.role === "admin"

  const [branch, setBranch] = useState("") // "ALL" or a branch id
  const [options, setOptions] = useState<BranchOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading || !user) return
    if (!isAdmin) {
      setOptions([{ branchId: String(user.branch), branchName: user.branch_name || `Branch ${user.branch}` }])
      setBranch(String(user.branch))
      setLoading(false)
      return
    }
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const res = await fetch("/api/admin/branches")
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "Failed to load branches")
        if (!cancelled) {
          setOptions(
            (data as any[]).map((b) => ({
              branchId: String(b.branch_id),
              branchName: b.branch_name || `Branch ${b.branch_id}`,
              branchCode: b.branch_code || undefined,
            }))
          )
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load branches")
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [authLoading, user, isAdmin])

  const isAll = branch === ALL_BRANCHES
  const label = isAll
    ? "All Branches"
    : options.find((b) => b.branchId === branch)?.branchName || (branch ? `Branch ${branch}` : "")

  return { isAdmin, authLoading, branch, setBranch, options, loading, error, isAll, label }
}

type Props = {
  scope: ReturnType<typeof useBranchScope>
  onChange?: (branch: string) => void
  disabled?: boolean
  invalid?: boolean
}

export function BranchScopeField({ scope, onChange, disabled, invalid }: Props) {
  return (
    <div className="space-y-2">
      <Label htmlFor="branch">
        Select Branch <span className="text-destructive">*</span>
      </Label>
      {scope.isAdmin ? (
        <Select
          value={scope.branch}
          onValueChange={(v) => {
            scope.setBranch(v)
            onChange?.(v)
          }}
          disabled={scope.loading || disabled}
        >
          <SelectTrigger id="branch" className="w-64" aria-invalid={invalid}>
            <SelectValue placeholder={scope.loading ? "Loading branches…" : "Select branch"} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_BRANCHES}>All Branches</SelectItem>
            {scope.options.map((b) => (
              <SelectItem key={b.branchId} value={b.branchId}>
                {b.branchName}
                {b.branchCode ? ` (${b.branchCode})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <div
          id="branch"
          className="flex h-9 w-64 items-center gap-2 rounded-md border bg-muted px-3 text-sm"
          title="You can only work with your own branch"
        >
          <Lock className="h-3.5 w-3.5 text-muted-foreground" />
          {scope.authLoading ? "Loading…" : scope.label || "No branch assigned"}
        </div>
      )}
    </div>
  )
}
