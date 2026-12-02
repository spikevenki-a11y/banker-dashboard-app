"use client"

import { useState } from "react"
import { ChevronLeft, ChevronRight, CreditCard, Loader2, Search, Users, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCurrency } from "@/lib/number-format"

export type SavingsAccountSearchResult = {
  account_number: string
  available_balance: number
  account_status: string
  opening_date: string
  scheme_name: string
  membership_no: number
  full_name: string
  father_name: string
  spouse_name: string
  mobile_no: string
  aadhaar_no: string
}

const FIELDS = [
  { key: "accountNumber", label: "Account Number" },
  { key: "memberNumber", label: "Member Number" },
  { key: "memberName", label: "Member Name" },
  { key: "fatherName", label: "Father's Name" },
  { key: "spouseName", label: "Spouse's Name" },
  { key: "ledgerFolioNumber", label: "Ledger Folio Number" },
  { key: "aadhaarNumber", label: "Aadhaar Number" },
  { key: "contactNo", label: "Contact No" },
] as const

type Criteria = Record<(typeof FIELDS)[number]["key"], string>
const EMPTY: Criteria = {
  accountNumber: "", memberNumber: "", memberName: "", fatherName: "",
  spouseName: "", ledgerFolioNumber: "", aadhaarNumber: "", contactNo: "",
}
const PAGE_SIZE = 10

/**
 * "Search Savings Account" popup (/api/savings/account-search): same criteria and
 * results as the one on Savings › Withdraw. Clicking a row selects it and closes.
 */
export function SavingsAccountSearchDialog({
  open,
  onOpenChange,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (result: SavingsAccountSearchResult) => void
}) {
  const [criteria, setCriteria] = useState<Criteria>(EMPTY)
  const [results, setResults] = useState<SavingsAccountSearchResult[]>([])
  const [searched, setSearched] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [error, setError] = useState("")
  const [page, setPage] = useState(1)

  const hasCriteria = Object.values(criteria).some((v) => v.trim())
  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE))
  const pageRows = results.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const reset = () => {
    setCriteria(EMPTY)
    setResults([])
    setSearched(false)
    setError("")
    setPage(1)
  }

  const search = async () => {
    if (!hasCriteria) return
    setIsSearching(true)
    setResults([])
    setError("")
    setPage(1)
    try {
      const body = Object.fromEntries(Object.entries(criteria).map(([k, v]) => [k, v.trim()]))
      const res = await fetch("/api/savings/account-search", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (data.success) setResults(data.results || [])
      else setError(data.error || "Search failed.")
    } catch {
      setError("Search failed. Please try again.")
    } finally {
      setSearched(true)
      setIsSearching(false)
    }
  }

  const select = (row: SavingsAccountSearchResult) => {
    onSelect(row)
    onOpenChange(false)
    reset()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-red-600" />
            Search Savings Account
          </DialogTitle>
          <DialogDescription>Search for a savings account using one or more criteria below</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-4 py-2">
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <Label htmlFor={`sa-search-${f.key}`} className="text-xs">{f.label}</Label>
              <Input
                id={`sa-search-${f.key}`}
                placeholder={`Enter ${f.label.toLowerCase()}`}
                value={criteria[f.key]}
                onChange={(e) => setCriteria((c) => ({ ...c, [f.key]: e.target.value }))}
                onKeyDown={(e) => e.key === "Enter" && search()}
              />
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between">
          <Button variant="outline" size="sm" onClick={reset} className="gap-1.5 bg-transparent text-xs">
            <X className="h-3 w-3" />
            Clear
          </Button>
          <Button size="sm" onClick={search} disabled={isSearching || !hasCriteria} className="gap-2">
            {isSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            Search
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
          {isSearching ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              <span className="ml-2 text-sm text-muted-foreground">Searching accounts...</span>
            </div>
          ) : results.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Account No</TableHead>
                  <TableHead className="text-xs">Member Name</TableHead>
                  <TableHead className="text-xs">Member No</TableHead>
                  <TableHead className="text-xs">Scheme</TableHead>
                  <TableHead className="text-xs">Balance</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((r) => {
                  const status = r.account_status?.toLowerCase()
                  return (
                    <TableRow key={r.account_number} className="cursor-pointer hover:bg-muted/50" onClick={() => select(r)}>
                      <TableCell className="font-mono text-xs font-medium">{r.account_number}</TableCell>
                      <TableCell className="text-xs font-medium">{r.full_name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{r.membership_no}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{r.scheme_name}</TableCell>
                      <TableCell className="text-xs font-medium">{formatCurrency(r.available_balance)}</TableCell>
                      <TableCell>
                        <Badge className={`text-[10px] ${status === "active" ? "bg-teal-100 text-teal-700" : status === "closed" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}`}>
                          {r.account_status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <CreditCard className="h-8 w-8 text-muted-foreground/30" />
              <p className="mt-2 text-sm text-muted-foreground">
                {error || (searched ? "No accounts found. Try different search criteria." : "Enter search criteria and click Search to find accounts.")}
              </p>
            </div>
          )}
        </div>

        {results.length > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, results.length)} of {results.length}
            </p>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="h-7 w-7 bg-transparent" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="px-2 text-xs text-muted-foreground">Page {page} of {totalPages}</span>
              <Button variant="outline" size="icon" className="h-7 w-7 bg-transparent" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
