"use client"

import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate } from "@/lib/date-format"
import { formatCurrency } from "@/lib/number-format"
import { savingsTxnDescription } from "@/lib/savings-account-view"
import { VERIFIED_VOUCHER_STATUSES } from "@/lib/voucher-verification"

/** A row of GET /api/savings/transactions (pg NUMERIC values may arrive as strings). */
export type SavingsTxnRow = {
  id: string | number
  transaction_date: string
  transaction_type: string
  voucher_type?: string | null
  voucher_no?: number | string | null
  gl_batch_id?: number | string | null
  narration?: string | null
  credit_amount?: number | string | null
  debit_amount?: number | string | null
  running_balance?: number | string | null
  status?: string | null
  batch_status?: string | null
  /** Name of the user who made the entry */
  created_by_name?: string | null
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Status shown for a row: the GL voucher's status, else the row's own. */
export function savingsTxnStatus(t: Pick<SavingsTxnRow, "status" | "batch_status">): string {
  return String(t.batch_status || t.status || "").trim().toUpperCase()
}

function statusClass(s: string): string {
  if ((VERIFIED_VOUCHER_STATUSES as readonly string[]).includes(s)) return "bg-green-100 text-green-800"
  if (s === "REJECTED") return "bg-red-100 text-red-800"
  return "bg-amber-100 text-amber-800"
}

/**
 * Savings transactions with Deposit and Withdrawal in separate columns, like a
 * passbook (KAN-257). Completed (verified) rows show their status in green.
 * `showBy` adds the By column (who made the entry).
 */
export function SavingsTransactionsTable({
  transactions,
  showBy = false,
}: {
  transactions: SavingsTxnRow[]
  showBy?: boolean
}) {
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
            <TableHead>Status</TableHead>
            {showBy && <TableHead>By</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody className="[&_td]:py-3 [&_tr:last-child]:border-b">
          {transactions.map((txn) => {
            const status = savingsTxnStatus(txn)
            const credit = num(txn.credit_amount)
            const debit = num(txn.debit_amount)
            const description = savingsTxnDescription(txn)
            return (
              <TableRow key={txn.id}>
                <TableCell className="whitespace-nowrap text-sm">{txn.transaction_date ? formatDate(txn.transaction_date) : "---"}</TableCell>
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
                <TableCell className="text-right text-sm tabular-nums">
                  {txn.running_balance != null ? formatCurrency(num(txn.running_balance)) : "---"}
                </TableCell>
                <TableCell>
                  <Badge className={`border-transparent font-semibold ${statusClass(status)}`}>
                    {status || "---"}
                  </Badge>
                </TableCell>
                {showBy && (
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{txn.created_by_name || "---"}</TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
