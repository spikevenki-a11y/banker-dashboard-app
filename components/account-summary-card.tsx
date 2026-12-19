"use client"

import type { ReactNode } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

/** One line of the summary, or a divider. `total` lines are bold (e.g. "Balance After Drawal"). */
export type AccountSummaryRow =
  | { label: string; value: ReactNode; valueClassName?: string; total?: boolean }
  | "divider"

type Props = {
  title?: string
  /** null until an account is loaded: the card then shows `emptyMessage` */
  rows: AccountSummaryRow[] | null
  /** Optional warning under the rows (e.g. amount exceeds the available limit) */
  warning?: string | null
  emptyMessage?: string
}

/**
 * Account Summary card shown beside the transaction forms: Borrowings (Record Drawal,
 * Record Repayment) and Investments (Credit, Close). Display only; the server still
 * validates and posts every transaction.
 */
export function AccountSummaryCard({
  title = "Account Summary",
  rows,
  warning,
  emptyMessage = "Enter or search for an account to see its summary.",
}: Props) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows ? (
          <div className="space-y-2">
            {rows.map((row, i) =>
              row === "divider" ? (
                <hr key={`divider-${i}`} className="my-2" />
              ) : (
                <div
                  key={row.label}
                  className={`flex justify-between gap-4 text-sm${row.total ? " font-semibold" : ""}`}
                >
                  <span className={row.total ? undefined : "text-muted-foreground"}>{row.label}</span>
                  <span className={`text-right ${row.valueClassName ?? (row.total ? "" : "font-medium")}`}>
                    {row.value}
                  </span>
                </div>
              )
            )}
            {warning && <p className="text-xs text-destructive">{warning}</p>}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{emptyMessage}</p>
        )}
      </CardContent>
    </Card>
  )
}
