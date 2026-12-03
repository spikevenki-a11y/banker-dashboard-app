"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Loader2, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

/** What the user typed in the popup. Empty strings mean "not used". */
export type AccountSearchCriteria = {
  ledger: string
  /** Trimmed, lower-cased */
  name: string
  /** Trimmed */
  accountNo: string
  /** YYYY-MM-DD */
  openDate: string
  /** Trimmed, lower-cased; "" unless the popup shows the Reference Number field */
  referenceNo: string
}

export type AccountSearchColumn<T> = {
  header: string
  cell: (row: T) => ReactNode
  /** Applied to both the heading and the cells (e.g. "text-right") */
  className?: string
}

type Props<T> = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  ledgerOptions: { value: string; label: string }[]
  /** Pre-fills the Account Number field each time the popup opens */
  initialAccountNo?: string
  namePlaceholder?: string
  /** Runs the search; throw to show an error message in the popup */
  search: (criteria: AccountSearchCriteria) => Promise<T[]>
  columns: AccountSearchColumn<T>[]
  getKey: (row: T) => string
  /** Called with the chosen row; the popup closes itself afterwards */
  onSelect: (row: T) => void
  emptyMessage: string
  /** Adds a Reference Number search field (e.g. Borrowings) */
  showReferenceNo?: boolean
}

/**
 * Account search popup (Ledger / Name / Account Number / Open Date, plus Reference
 * Number when showReferenceNo is set), shared by
 * Borrowings (Record Drawal, Record Repayment) and Investments (Credit, Close).
 * Fixed size: the title and search fields stay put, and only the results list scrolls.
 */
export function AccountSearchDialog<T>({
  open,
  onOpenChange,
  title,
  description,
  ledgerOptions,
  initialAccountNo = "",
  namePlaceholder = "Ledger name, description or purpose",
  search,
  columns,
  getKey,
  onSelect,
  emptyMessage,
  showReferenceNo = false,
}: Props<T>) {
  const [ledger, setLedger] = useState("")
  const [name, setName] = useState("")
  const [accountNo, setAccountNo] = useState("")
  const [openDate, setOpenDate] = useState("")
  const [referenceNo, setReferenceNo] = useState("")
  const [results, setResults] = useState<T[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [error, setError] = useState("")
  const requestId = useRef(0)

  const clear = (accNo = "") => {
    requestId.current++ // ignore any search still in flight
    setLedger("")
    setName("")
    setAccountNo(accNo)
    setOpenDate("")
    setReferenceNo("")
    setResults([])
    setHasSearched(false)
    setIsSearching(false)
    setError("")
  }

  // Fresh form each time the popup opens, with the typed account number carried over
  useEffect(() => {
    if (open) clear(initialAccountNo.trim())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const runSearch = async () => {
    const criteria: AccountSearchCriteria = {
      ledger,
      name: name.trim().toLowerCase(),
      accountNo: accountNo.trim(),
      openDate,
      referenceNo: showReferenceNo ? referenceNo.trim().toLowerCase() : "",
    }
    if (!criteria.ledger && !criteria.name && !criteria.accountNo && !criteria.openDate && !criteria.referenceNo) {
      setError("Enter at least one search criterion.")
      return
    }

    const id = ++requestId.current
    setError("")
    setIsSearching(true)
    try {
      const rows = await search(criteria)
      if (id === requestId.current) setResults(rows)
    } catch (err: any) {
      if (id !== requestId.current) return
      setResults([])
      setError(err?.message || "Search failed.")
    } finally {
      if (id === requestId.current) {
        setHasSearched(true)
        setIsSearching(false)
      }
    }
  }

  const choose = (row: T) => {
    onSelect(row)
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) clear()
      }}
    >
      {/* Fixed size: header and search fields stay put, only the results list scrolls.
          (overflow-y-auto only takes effect on very short screens, where the fields
          and the minimum results height cannot both fit.) */}
      <DialogContent className="flex w-[calc(100vw-2rem)] max-w-4xl flex-col sm:max-w-4xl h-[min(85vh,720px)] overflow-y-auto">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Search className="h-5 w-5" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <form
          className="shrink-0 space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            runSearch()
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Ledger</Label>
              <SearchableSelect
                value={ledger}
                onValueChange={setLedger}
                placeholder="Select ledger account"
                searchPlaceholder="Search ledger..."
                options={ledgerOptions}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="search-name">Name</Label>
              <Input
                id="search-name"
                placeholder={namePlaceholder}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="search-account-no">Account Number</Label>
              <Input
                id="search-account-no"
                placeholder="Full or partial account number"
                value={accountNo}
                onChange={(e) => setAccountNo(e.target.value)}
              />
            </div>
            {showReferenceNo && (
              <div className="space-y-2">
                <Label htmlFor="search-reference-no">Reference Number</Label>
                <Input
                  id="search-reference-no"
                  placeholder="Full or partial reference number"
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="search-open-date">Open Date</Label>
              <Input id="search-open-date" type="date" value={openDate} onChange={(e) => setOpenDate(e.target.value)} />
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => clear()}>
              Clear
            </Button>
            <Button type="submit" className="gap-2" disabled={isSearching}>
              {isSearching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Search
            </Button>
          </div>
        </form>

        {/* Results area: fills the rest of the popup and scrolls on its own */}
        {!hasSearched || error || results.length === 0 ? (
          <div className="flex min-h-40 flex-1 items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
            {hasSearched && !error ? emptyMessage : "Enter one or more search fields and click Search."}
          </div>
        ) : (
          <div className="min-h-40 flex-1 overflow-auto rounded-lg border border-border [&>[data-slot=table-container]]:overflow-visible">
            <Table>
              {/* Sticky heading cells (not the thead) so no row shows through above them */}
              <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-background [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
                <TableRow>
                  {columns.map((c) => (
                    <TableHead key={c.header} className={c.className}>
                      {c.header}
                    </TableHead>
                  ))}
                  <TableHead className="text-center">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((row) => (
                  <TableRow key={getKey(row)} className="cursor-pointer" onClick={() => choose(row)}>
                    {columns.map((c) => (
                      <TableCell key={c.header} className={c.className}>
                        {c.cell(row)}
                      </TableCell>
                    ))}
                    <TableCell className="text-center">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation()
                          choose(row)
                        }}
                      >
                        Select
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
