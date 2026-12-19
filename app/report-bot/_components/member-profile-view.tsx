"use client"

import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { formatCell } from "./format"
import type { MemberProfile } from "./types"

type Section = MemberProfile["sections"][number]
type FieldItem = Extract<Section, { kind: "fields" }>["items"][number]

function itemText(it: FieldItem) {
  if (it.value === null || it.value === undefined || it.value === "") return "-"
  if (it.type === "money") return "₹" + formatCell({ key: "v", label: "", type: "number", unit: "money" }, it.value)
  if (it.type === "date") return formatCell({ key: "v", label: "", type: "date" }, it.value)
  return String(it.value)
}

/** One member's consolidated profile: summary figures, then personal → KYC → every module, in sections. */
export function MemberProfileView({ profile }: { profile: MemberProfile }) {
  const [summary, ...rest] = profile.sections
  return (
    <div className="mt-3 space-y-3">
      {summary?.kind === "fields" && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {summary.items.map((it) => (
            <div key={it.label} className="rounded-md border border-border bg-background px-3 py-2">
              <div className="text-[11px] text-muted-foreground">{it.label}</div>
              <div className={cn("text-sm font-semibold tabular-nums", typeof it.value === "number" && it.value < 0 && "text-destructive")}>{itemText(it)}</div>
            </div>
          ))}
        </div>
      )}

      {rest.map((s) => (
        <section key={s.title} className="overflow-hidden rounded-md border border-border bg-background">
          <h3 className="border-b border-border bg-muted/60 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {s.title}
            {s.kind === "table" && s.rows.length > 0 && <span className="ml-1 font-normal normal-case">({s.rows.length})</span>}
          </h3>
          {s.kind === "fields" ? (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-1 px-3 py-2 text-sm sm:grid-cols-2">
              {s.items.map((it) => (
                <div key={it.label} className="flex justify-between gap-3 border-b border-dashed border-border/60 py-0.5 last:border-0">
                  <dt className="text-muted-foreground">{it.label}</dt>
                  <dd className="text-right font-medium">{itemText(it)}</dd>
                </div>
              ))}
            </dl>
          ) : s.rows.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{s.empty}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {s.headers.map((h) => (
                      <TableHead key={h.key} className={cn("h-8 whitespace-nowrap text-xs", h.type === "number" && "text-right")}>{h.label}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {s.rows.map((r, i) => (
                    <TableRow key={i}>
                      {s.headers.map((h) => (
                        <TableCell key={h.key} className={cn("whitespace-nowrap py-1.5", h.type === "number" && "text-right tabular-nums")}>
                          {formatCell(h, r[h.key])}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
                {Object.keys(s.totals).length > 0 && (
                  <TableFooter>
                    <TableRow>
                      {s.headers.map((h, i) => (
                        <TableCell key={h.key} className={cn("whitespace-nowrap py-1.5 font-semibold", h.type === "number" && "text-right tabular-nums")}>
                          {s.totals[h.key] !== undefined ? formatCell(h, s.totals[h.key]) : i === 0 ? "Total" : ""}
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableFooter>
                )}
              </Table>
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
