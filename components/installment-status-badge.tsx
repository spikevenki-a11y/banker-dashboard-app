// Repayment schedule instalment status (lib/loan-collection-dues installmentStatus, worked
// out by GET /api/loans/repayment on the ERP business date). One badge for every screen
// that lists a loan's instalments.
import { Badge } from "@/components/ui/badge"
import { INSTALLMENT_STATUS_LABEL, type InstallmentStatus } from "@/lib/loan-collection-dues"

const STYLE: Record<InstallmentStatus, string> = {
  UPCOMING: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  DUE: "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
  OVERDUE: "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300",
  PART_PAID: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  PAID: "bg-teal-100 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300",
}

export function InstallmentStatusBadge({ status }: { status?: InstallmentStatus | null }) {
  const s: InstallmentStatus = status && status in STYLE ? status : "UPCOMING"
  return <Badge className={STYLE[s]}>{INSTALLMENT_STATUS_LABEL[s]}</Badge>
}
