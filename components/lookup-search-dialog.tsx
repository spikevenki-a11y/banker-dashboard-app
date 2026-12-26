"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Search, SearchX, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

/** One search box in the popup; `key` is the name sent to the search function */
export type LookupField = {
  key: string
  label: string
  inputMode?: "text" | "numeric" | "tel"
  /** Shown in monospace (numbers) */
  mono?: boolean
}

export type LookupColumn<T> = {
  header: string
  cell: (row: T) => ReactNode
  /** Applied to both the heading and the cells (e.g. "text-right") */
  className?: string
}

export type LookupCriteria = Record<string, string>

type Props<T> = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** e.g. "Search Savings Account" */
  title: string
  description?: string
  fields: LookupField[]
  columns: LookupColumn<T>[]
  /** Runs the search on the server with the trimmed, non-empty criteria; throw to show an error */
  search: (criteria: LookupCriteria) => Promise<T[]>
  getKey: (row: T) => string
  /** Called with the chosen row; the popup then closes itself */
  onSelect: (row: T) => void
  /** Pre-fills search boxes each time the popup opens (e.g. the number already typed) */
  initialValues?: LookupCriteria
  /** The most rows the server returns; at the limit a "refine your search" note is shown */
  resultLimit?: number
  /** Noun for messages, e.g. "accounts" */
  itemsLabel?: string
}

const PAGE_SIZE = 10

/**
 * The one search popup used behind every lens field. The item type (savings account,
 * member, ...) only supplies the title, search boxes, result columns and search
 * function; the layout and behaviour are the same everywhere:
 * Enter or Search runs the search (no request per key press), Esc or Close closes
 * without changing anything, and Select fills the field and closes the popup.
 */
export function LookupSearchDialog<T>({
  open,
  onOpenChange,
  title,
  description = "Search using one or more criteria below",
  fields,
  columns,
  search,
  getKey,
  onSelect,
  initialValues,
  resultLimit = 50,
  itemsLabel = "records",
}: Props<T>) {
  const empty = () => Object.fromEntries(fields.map((f) => [f.key, ""])) as LookupCriteria
  const [criteria, setCriteria] = useState<LookupCriteria>(empty)
  const [results, setResults] = useState<T[]>([])
  const [searched, setSearched] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [error, setError] = useState("")
  const [page, setPage] = useState(1)
  const requestId = useRef(0)

  const reset = (values?: LookupCriteria) => {
    requestId.current++ // ignore any search still in flight
    const base = empty()
    for (const f of fields) {
      const v = values?.[f.key]?.trim()
      if (v) base[f.key] = v
    }
    setCriteria(base)
    setResults([])
    setSearched(false)
    setIsSearching(false)
    setError("")
    setPage(1)
  }

  // A fresh form each time the popup opens, with any typed value carried over
  useEffect(() => {
    if (open) reset(initialValues)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const filled = Object.fromEntries(
    Object.entries(criteria)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v)
  ) as LookupCriteria
  const hasCriteria = Object.keys(filled).length > 0
  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE))
  const pageRows = results.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const runSearch = async () => {
    if (isSearching) return
    if (!hasCriteria) {
      setError("Enter at least one search criterion.")
      return
    }
    const id = ++requestId.current
    setIsSearching(true)
    setResults([])
    setError("")
    setPage(1)
    try {
      const rows = await search(filled)
      if (id === requestId.current) setResults(rows)
    } catch (e) {
      if (id === requestId.current) setError(e instanceof Error && e.message ? e.message : "Search failed. Please try again.")
    } finally {
      if (id === requestId.current) {
        setSearched(true)
        setIsSearching(false)
      }
    }
  }

  const select = (row: T) => {
    onSelect(row)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-4xl flex-col overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-red-600" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {/* Its own form: Enter searches. The submit is stopped here so it never reaches
            a form on the page behind (React events bubble through the dialog portal). */}
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            e.stopPropagation()
            runSearch()
          }}
        >
          <div className="grid grid-cols-1 gap-4 py-2 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <Label htmlFor={`lookup-${f.key}`} className="text-xs">{f.label}</Label>
                <Input
                  id={`lookup-${f.key}`}
                  placeholder={`Enter ${f.label.toLowerCase()}`}
                  value={criteria[f.key] ?? ""}
                  inputMode={f.inputMode}
                  autoComplete="off"
                  className={f.mono ? "font-mono" : undefined}
                  onChange={(e) => setCriteria((c) => ({ ...c, [f.key]: e.target.value }))}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <Button type="button" variant="outline" size="sm" onClick={() => reset()} className="gap-1.5 bg-transparent text-xs">
              <X className="h-3 w-3" />
              Clear
            </Button>
            <Button type="submit" size="sm" disabled={isSearching || !hasCriteria} className="gap-2">
              {isSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              Search
            </Button>
          </div>
        </form>

        <div className="min-h-40 flex-1 overflow-auto rounded-lg border" aria-live="polite">
          {isSearching ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              <span className="ml-2 text-sm text-muted-foreground">Searching {itemsLabel}...</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-12 text-center" role="alert">
              <AlertTriangle className="h-8 w-8 text-destructive/60" />
              <p className="mt-2 text-sm text-destructive">{error}</p>
            </div>
          ) : results.length > 0 ? (
            <Table>
              <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-background [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
                <TableRow>
                  {columns.map((c) => (
                    <TableHead key={c.header} className={`text-xs ${c.className ?? ""}`}>{c.header}</TableHead>
                  ))}
                  <TableHead className="text-center text-xs">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((row) => (
                  <TableRow key={getKey(row)} className="cursor-pointer hover:bg-muted/50" onClick={() => select(row)}>
                    {columns.map((c) => (
                      <TableCell key={c.header} className={`text-xs ${c.className ?? ""}`}>{c.cell(row)}</TableCell>
                    ))}
                    <TableCell className="text-center">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 bg-transparent text-xs"
                        onClick={(e) => {
                          e.stopPropagation()
                          select(row)
                        }}
                      >
                        Select
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <SearchX className="h-8 w-8 text-muted-foreground/30" />
              <p className="mt-2 text-sm text-muted-foreground">
                {searched
                  ? `No ${itemsLabel} found. Try different search criteria.`
                  : `Enter search criteria and press Enter or click Search to find ${itemsLabel}.`}
              </p>
            </div>
          )}
        </div>

        {!isSearching && !error && results.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, results.length)} of {results.length}
              {results.length >= resultLimit && ` (first ${resultLimit} matches; refine your search to narrow them down)`}
            </p>
            {results.length > PAGE_SIZE && (
              <div className="flex items-center gap-1">
                <Button type="button" variant="outline" size="icon" className="h-7 w-7 bg-transparent" aria-label="Previous page" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <span className="px-2 text-xs text-muted-foreground">Page {page} of {totalPages}</span>
                <Button type="button" variant="outline" size="icon" className="h-7 w-7 bg-transparent" aria-label="Next page" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
