"use client"

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate } from "@/lib/date-format"
import { formatCurrency } from "@/lib/number-format"
import { VERIFIED_VOUCHER_STATUSES } from "@/lib/voucher-verification"

/** A row of GET /api/share/transactions (pg NUMERIC values may arrive as strings). */
export type ShareTxnRow = {
  id: string | number
  business_date: string
  voucher_type?: string | null
  voucher_no?: number | string | null
  gl_batch_id?: number | string | null
  narration?: string | null
  credit_amount?: number | string | null
  debit_amount?: number | string | null
  status?: string | null
  /** approved share balance after this row; null while it awaits verification or if rejected */
  running_balance?: number | string | null
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** What the Balance cell says for a row that has no approved balance yet. */
function noBalanceText(s: string): string {
  if (s === "REJECTED") return "Rejected"
  if ((VERIFIED_VOUCHER_STATUSES as readonly string[]).includes(s)) return "---"
  return "Awaiting verification"
}

/**
 * Share transactions with Deposit and Withdrawal in separate columns, laid out like the
 * Savings Deposit screen's Recent Transactions, with the approved share balance after each row.
 */
export function ShareTransactionsTable({ transactions }: { transactions: ShareTxnRow[] }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader className="[&_th]:font-semibold">
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Voucher</TableHead>
            <TableHead>Batch</TableHead>
            <TableHead>Description</TableHead>
            <TableHead className="text-right">Deposit</TableHead>
            <TableHead className="text-right">Withdrawal</TableHead>
            <TableHead className="text-right">Balance</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="[&_td]:py-3 [&_tr:last-child]:border-b">
          {transactions.map((txn) => {
            const status = String(txn.status || "").trim().toUpperCase()
            const credit = num(txn.credit_amount)
            const debit = num(txn.debit_amount)
            const description =
              String(txn.narration ?? "").trim() || (debit > 0 ? "Share Withdrawal" : credit > 0 ? "Share Deposit" : "")
            return (
              <TableRow key={txn.id}>
                <TableCell className="whitespace-nowrap text-sm">{txn.business_date ? formatDate(txn.business_date) : "---"}</TableCell>
                <TableCell className="whitespace-nowrap text-sm">
                  {[txn.voucher_type, txn.voucher_no ? `#${txn.voucher_no}` : ""].filter(Boolean).join(" ") || "---"}
                </TableCell>
                <TableCell className="text-sm tabular-nums">{txn.gl_batch_id || "---"}</TableCell>
                <TableCell className="max-w-[220px] truncate text-sm" title={description || undefined}>{description || "---"}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                  {credit > 0 ? formatCurrency(credit) : null}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums text-orange-700 dark:text-orange-400">
                  {debit > 0 ? formatCurrency(debit) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {txn.running_balance != null && txn.running_balance !== "" ? (
                    <span className="font-semibold">{formatCurrency(num(txn.running_balance))}</span>
                  ) : (
                    <span className="text-xs text-muted-foreground">{noBalanceText(status)}</span>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
