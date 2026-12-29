"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { AlertCircle, ChevronRight, Plus } from "lucide-react"
import {
  groupIncomeAccounts,
  searchIncomeLedgers,
  type IncomeAccountRow,
  type IncomeLedger,
} from "@/lib/income-ledger-groups"
import { formatMoney, sum, toPaise } from "@/lib/money"
import { cn } from "@/lib/utils"

interface AccountsListProps {
  onViewAccount: (accountNumber: string) => void
  onAddAccount: (ledgerCode: string) => void
  refreshTrigger: number
}

export default function AccountsList({ onViewAccount, onAddAccount, refreshTrigger }: AccountsListProps) {
  const router = useRouter()
  const [ledgers, setLedgers] = useState<IncomeLedger[]>([])
  const [accounts, setAccounts] = useState<IncomeAccountRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState("")
  // Ledgers the user has flipped from their default state (closed, or open on an account match)
  const [toggled, setToggled] = useState<Set<string>>(new Set())

  useEffect(() => {
    let cancelled = false

    const fetchData = async () => {
      try {
        setLoading(true)
        setError(null)

        const responses = await Promise.all([
          fetch("/api/income/ledger-accounts"),
          fetch("/api/income/accounts"),
        ])
        if (cancelled) return
        if (responses.some((r) => r.status === 401)) {
          router.push("/login")
          return
        }
        const [ledgerData, accountData] = await Promise.all(responses.map((r) => r.json()))
        if (cancelled) return
        if (!responses[0].ok) throw new Error(ledgerData.error || "Failed to fetch ledgers")
        if (!responses[1].ok) throw new Error(accountData.error || "Failed to fetch accounts")

        setLedgers(ledgerData.accounts)
        setAccounts(accountData.data)
      } catch (err) {
        if (cancelled) return
        console.error("Error fetching income accounts:", err)
        setError(err instanceof Error ? err.message : "Failed to fetch accounts")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    fetchData()
    return () => {
      cancelled = true
    }
  }, [refreshTrigger, router])

  const groups = useMemo(() => groupIncomeAccounts(ledgers, accounts), [ledgers, accounts])
  const results = useMemo(() => searchIncomeLedgers(groups, searchTerm), [groups, searchTerm])
  const totalIncome = useMemo(() => sum(groups.map((g) => g.total)), [groups])

  const handleSearch = (value: string) => {
    setSearchTerm(value)
    setToggled(new Set())
  }

  const toggleLedger = (code: string) => {
    setToggled((prev) => {
      const next = new Set(prev)
      if (!next.delete(code)) next.add(code)
      return next
    })
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="space-y-3" role="status" aria-label="Loading accounts">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </CardContent>
      </Card>
    )
  }

  if (error) {
    return (
      <Card className="border-destructive/40">
        <CardContent className="flex items-start gap-3" role="alert">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div>
            <p className="font-medium text-destructive">Could not load income accounts</p>
            <p className="text-sm text-muted-foreground">{error}</p>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardContent>
        <div className="mb-4 space-y-2">
          <Label htmlFor="income-search">Search</Label>
          <Input
            id="income-search"
            placeholder="Search by ledger code, ledger name or account name"
            value={searchTerm}
            onChange={(e) => handleSearch(e.target.value)}
          />
        </div>

        {results.length === 0 ? (
          <p className="border-t py-8 text-center text-muted-foreground">
            {groups.length === 0
              ? "No income ledgers found in the Chart of Accounts."
              : "No ledgers or accounts match your search."}
          </p>
        ) : (
          <ul className="divide-y border-t">
            {results.map(({ group, accountMatch }) => {
              const open = accountMatch !== toggled.has(group.code)
              const panelId = `income-ledger-${group.code}`
              return (
                <li key={group.code}>
                  <div className="flex items-center gap-3 py-2">
                    <button
                      type="button"
                      onClick={() => toggleLedger(group.code)}
                      aria-expanded={open}
                      aria-controls={open ? panelId : undefined}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-1 py-0.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <ChevronRight
                        className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">{group.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          Ledger {group.code} · {group.accounts.length}{" "}
                          {group.accounts.length === 1 ? "account" : "accounts"}
                        </span>
                      </span>
                      <span className="text-right text-sm font-semibold tabular-nums">{formatMoney(group.total)}</span>
                    </button>
                    <div className="flex w-32 shrink-0 justify-end">
                      {group.selectable && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onAddAccount(group.code)}
                          aria-label={`Add account under ${group.name}`}
                        >
                          <Plus className="h-4 w-4" />
                          Add Account
                        </Button>
                      )}
                    </div>
                  </div>

                  {open && (
                    <ul id={panelId} className="mb-3 ml-8 border-l-2">
                      {group.accounts.length === 0 && (
                        <li className="py-2 pl-3 text-sm text-muted-foreground">No accounts under this ledger yet.</li>
                      )}
                      {group.accounts.map((account) => (
                        <li key={account.account_number} className="flex items-center gap-3 py-2 pl-3">
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => onViewAccount(account.account_number)}
                              className="rounded-sm text-left text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              {account.account_name}
                            </button>
                            {account.account_status?.toUpperCase() !== "ACTIVE" && (
                              <span className="ml-2 text-xs text-muted-foreground">({account.account_status})</span>
                            )}
                          </div>
                          <span className="pr-1 text-right text-sm tabular-nums">
                            {formatMoney(toPaise(account.current_balance))}
                          </span>
                          <div className="w-32 shrink-0" aria-hidden="true" />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        {groups.length > 0 && (
          <div className="flex items-center justify-between border-t-2 border-foreground pt-3 text-sm font-semibold">
            <span>Total Income{searchTerm.trim() ? " (all ledgers)" : ""}</span>
            <span className="tabular-nums">{formatMoney(totalIncome)}</span>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
