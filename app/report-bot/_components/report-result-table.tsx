"use client"

import { useEffect, useMemo, useState } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { formatCell } from "./format"
import type { ReportHeader, ReportResult } from "./types"

const PAGE_SIZES = [25, 50, 100, 250]

type Sort = { key: string; dir: "asc" | "desc" } | null

/** Totals for the rows on view: a member's value counted once when it repeats per row (share capital in a loan list) */
export function totalsFor(headers: ReportHeader[], rows: Record<string, unknown>[], serverTotals: Record<string, number>) {
  const out: Record<string, number> = {}
  for (const h of headers) {
    if (serverTotals[h.key] === undefined) continue
    if (h.perMember && rows.length && "membership_no" in rows[0]) {
      const seen = new Map<string, number>()
      for (const r of rows) seen.set(String(r.membership_no), Number(r[h.key] ?? 0))
      out[h.key] = [...seen.values()].reduce((a, b) => a + b, 0)
    } else {
      out[h.key] = rows.reduce((s, r) => s + Number(r[h.key] ?? 0), 0)
    }
  }
  return out
}

function compare(h: ReportHeader, a: unknown, b: unknown) {
  const empty = (v: unknown) => v === null || v === undefined || v === ""
  if (empty(a) && empty(b)) return 0
  if (empty(a)) return 1 // blanks last
  if (empty(b)) return -1
  if (h.type === "number") return Number(a) - Number(b)
  return String(a).localeCompare(String(b), "en-IN", { numeric: true, sensitivity: "base" })
}

/**
 * A report answer: search within the rows, sort by any column, choose columns, page through.
 * `onView` receives what is on view (visible columns, searched + sorted rows, their totals) —
 * Excel / PDF / Print export exactly that.
 */
export function ReportResultTable({ result, onView }: { result: ReportResult; onView?: (view: ReportResult) => void }) {
  const { headers, rows, totals } = result
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<Sort>(null)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0])
  const [page, setPage] = useState(0)

  const visible = useMemo(() => headers.filter((h) => !hidden.has(h.key)), [headers, hidden])

  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return rows
    return rows.filter((r) => {
      const text = headers.map((h) => `${r[h.key] ?? ""} ${formatCell(h, r[h.key])}`).join(" ").toLowerCase()
      return words.every((w) => text.includes(w))
    })
  }, [rows, headers, search])

  const sorted = useMemo(() => {
    if (!sort) return filtered
    const h = headers.find((x) => x.key === sort.key)
    if (!h) return filtered
    const dir = sort.dir === "asc" ? 1 : -1
    return [...filtered].sort((a, b) => dir * compare(h, a[h.key], b[h.key]))
  }, [filtered, headers, sort])

  const viewTotals = useMemo(() => (filtered === rows ? totals : totalsFor(headers, filtered, totals)), [filtered, rows, headers, totals])

  useEffect(() => {
    onView?.({ headers: visible, rows: sorted, totals: viewTotals, rowCount: sorted.length })
  }, [visible, sorted, viewTotals, onView])

  // back to page 1 when what is on view changes
  useEffect(() => setPage(0), [search, sort, pageSize])

  if (rows.length === 0) return null

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const current = Math.min(page, pages - 1)
  const shown = sorted.slice(current * pageSize, current * pageSize + pageSize)
  const hasTotals = visible.some((h) => viewTotals[h.key] !== undefined)
  const firstTextCol = visible.findIndex((h) => viewTotals[h.key] === undefined)

  const toggleSort = (key: string) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null))

  return (
    <div className="mt-3 overflow-hidden rounded-md border border-border bg-background">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-2 py-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search in these results…"
            className="h-8 pl-8 pr-8 text-xs"
            aria-label="Search in results"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 text-xs">
              <Columns3 className="h-3.5 w-3.5" />
              Columns{hidden.size ? ` (${headers.length - hidden.size}/${headers.length})` : ""}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
            <DropdownMenuLabel className="text-xs">Show columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {headers.map((h) => (
              <DropdownMenuCheckboxItem
                key={h.key}
                className="text-xs"
                checked={!hidden.has(h.key)}
                // keep at least one column
                disabled={!hidden.has(h.key) && hidden.size === headers.length - 1}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) =>
                  setHidden((prev) => {
                    const next = new Set(prev)
                    if (on) next.delete(h.key)
                    else next.add(h.key)
                    return next
                  })
                }
              >
                {h.label}
              </DropdownMenuCheckboxItem>
            ))}
            {hidden.size > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-xs" onSelect={() => setHidden(new Set())}>
                  Show all columns
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="text-xs text-muted-foreground">
          {search ? `${sorted.length.toLocaleString("en-IN")} of ${rows.length.toLocaleString("en-IN")} records` : `${rows.length.toLocaleString("en-IN")} records`}
        </span>
      </div>

      {/* table */}
      <div className="max-h-[28rem] overflow-auto">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-muted">
            <TableRow>
              <TableHead className="w-10 text-right text-xs">#</TableHead>
              {visible.map((h) => {
                const active = sort?.key === h.key
                const Icon = !active ? ArrowUpDown : sort!.dir === "asc" ? ArrowUp : ArrowDown
                return (
                  <TableHead
                    key={h.key}
                    className={cn("whitespace-nowrap", h.type === "number" && "text-right")}
                    aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(h.key)}
                      className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground", h.type === "number" && "flex-row-reverse")}
                      title={`Sort by ${h.label}`}
                    >
                      {h.label}
                      <Icon className={cn("h-3 w-3", !active && "opacity-40")} />
                    </button>
                  </TableHead>
                )
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row, i) => (
              <TableRow key={current * pageSize + i}>
                <TableCell className="text-right text-xs text-muted-foreground tabular-nums">{current * pageSize + i + 1}</TableCell>
                {visible.map((h) => (
                  <TableCell key={h.key} className={cn("whitespace-nowrap", h.type === "number" && "text-right tabular-nums")}>
                    {formatCell(h, row[h.key])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={visible.length + 1} className="py-6 text-center text-xs text-muted-foreground">
                  No rows match “{search}”.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          {hasTotals && sorted.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell className="font-semibold" />
                {visible.map((h, i) => (
                  <TableCell key={h.key} className={cn("whitespace-nowrap font-semibold", h.type === "number" && "text-right tabular-nums")}>
                    {viewTotals[h.key] !== undefined ? formatCell(h, viewTotals[h.key]) : i === firstTextCol ? (search ? "Total (matching)" : "Total") : ""}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>

      {/* pagination */}
      {sorted.length > PAGE_SIZES[0] && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
          <label className="flex items-center gap-1.5">
            Rows per page
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="h-7 rounded border border-border bg-background px-1 text-xs text-foreground"
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-1">
            <span className="mr-1">
              {(current * pageSize + 1).toLocaleString("en-IN")}–{Math.min(sorted.length, (current + 1) * pageSize).toLocaleString("en-IN")} of {sorted.length.toLocaleString("en-IN")}
            </span>
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setPage(current - 1)} disabled={current === 0} aria-label="Previous page">
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="px-1">Page {current + 1} / {pages}</span>
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setPage(current + 1)} disabled={current >= pages - 1} aria-label="Next page">
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
