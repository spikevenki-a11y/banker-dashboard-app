"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCurrency } from "@/lib/number-format"

type IncompleteBatch = { batch_id: number; total_debit: number; total_credit: number; difference: number }

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 0 = create a new batch */
  onChoose: (batchId: number) => void
}

/**
 * "Select Incomplete GL Batch" popup for Transfer vouchers: lists the user's open,
 * unbalanced batches (/api/fas/incomplete-batches), or starts a new batch. Same
 * design and behaviour as the batch picker in the other transaction modules.
 */
export function GlBatchPickerDialog({ open, onOpenChange, onChoose }: Props) {
  const [batches, setBatches] = useState<IncompleteBatch[]>([])
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setIsLoading(true)
    fetch("/api/fas/incomplete-batches", { credentials: "include" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (!cancelled) setBatches(ok && Array.isArray(d.data) ? d.data : []) })
      .catch(() => { if (!cancelled) setBatches([]) })
      .finally(() => { if (!cancelled) setIsLoading(false) })
    return () => { cancelled = true }
  }, [open])

  const choose = (batchId: number) => {
    onChoose(batchId)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Select Incomplete GL Batch</DialogTitle>
        </DialogHeader>
        <div className="max-h-[400px] overflow-y-auto">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : batches.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No incomplete batches found. A new batch will be created.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Batch ID</TableHead>
                  <TableHead>Total Debit</TableHead>
                  <TableHead>Total Credit</TableHead>
                  <TableHead>Difference</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {batches.map((b) => (
                  <TableRow key={b.batch_id}>
                    <TableCell>{b.batch_id}</TableCell>
                    <TableCell>{formatCurrency(b.total_debit)}</TableCell>
                    <TableCell>{formatCurrency(b.total_credit)}</TableCell>
                    <TableCell className="text-red-600">{formatCurrency(b.difference)}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" className="bg-transparent" onClick={() => choose(b.batch_id)}>
                        Select
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-4">
          <Button variant="outline" className="bg-transparent" onClick={() => choose(0)}>
            New Batch
          </Button>
          <Button variant="outline" className="bg-transparent" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
