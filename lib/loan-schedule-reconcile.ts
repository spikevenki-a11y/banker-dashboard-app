// Loans → Loan Collection → Generate Repayment Schedule: compares the schedule saved in
// loan_repayment_schedule_details with a newly generated one and plans the smallest set
// of changes, so generating is idempotent and never touches collection history.
//
// An instalment is LOCKED when any collection has been recorded against it (status PAID,
// amounts collected, interest / penal interest charged up to a date, or a payment date —
// the columns from scripts/093_loan_collection_interest.sql). For each instalment number:
//
//   saved and generated rows are identical          → left as is
//   saved row not locked, generated row differs     → updated in place (same row id)
//   saved row locked, due date / principal /
//     interest / type unchanged                     → kept; only the derived total and
//                                                     balance are refreshed if they differ
//   saved row locked, and the change would move its
//     due date or alter its amounts                 → CONFLICT (nothing is saved)
//   saved row only (new schedule is shorter)        → deleted if not locked, else CONFLICT
//   generated row only                              → inserted
//
// Duplicate saved rows for one instalment number are cleaned up: the locked one (or the
// first) is kept and the other, unlocked, copies are deleted. Two locked copies → CONFLICT.

import { toPaise } from "./money"
import { toYmd } from "./loan-collection-dues"
import type { RepaymentScheduleRow } from "./loan-repayment-schedule"

type Num = number | string | null | undefined
type DateLike = string | Date | null | undefined

/** A saved schedule row (SELECT * FROM loan_repayment_schedule_details). */
export type SavedScheduleRow = {
  id: string
  installment_no: number | string
  due_date: DateLike
  principal_amount: Num
  interest_amount: Num
  total_installment: Num
  balance_principal: Num
  payment_status?: string | null
  installment_type?: string | null
  principal_paid?: Num
  interest_paid?: Num
  interest_charged?: Num
  interest_calculated_upto?: DateLike
  penal_interest_charged?: Num
  penal_interest_paid?: Num
  penal_calculated_upto?: DateLike
  last_payment_date?: DateLike
}

export type ScheduleConflict = { installment_no: number; reason: string }

export type ScheduleUpdate = {
  id: string
  installment_no: number
  row: RepaymentScheduleRow
  /** true: due date moved on an instalment with no collections → status back to PENDING */
  resetStatus: boolean
}

export type SchedulePlan = {
  /** CREATE: nothing saved yet · UNCHANGED: already correct · UPDATE: changes below · CONFLICT: refused */
  status: "CREATE" | "UNCHANGED" | "UPDATE" | "CONFLICT"
  inserts: RepaymentScheduleRow[]
  updates: ScheduleUpdate[]
  /** row ids to delete (unlocked rows not in the new schedule, and duplicate copies) */
  deletes: string[]
  unchanged: number
  /** instalment numbers with collections that were kept as they are */
  preserved: number[]
  conflicts: ScheduleConflict[]
}

const nz = (v: Num) => {
  try {
    return toPaise(v ?? 0) !== 0
  } catch {
    return true
  }
}

/** True when any collection, interest or penal charge has been recorded on the instalment. */
export function hasCollectionActivity(r: SavedScheduleRow): boolean {
  return (
    String(r.payment_status || "").toUpperCase() === "PAID" ||
    nz(r.principal_paid) ||
    nz(r.interest_paid) ||
    nz(r.interest_charged) ||
    nz(r.penal_interest_charged) ||
    nz(r.penal_interest_paid) ||
    !!toYmd(r.interest_calculated_upto) ||
    !!toYmd(r.penal_calculated_upto) ||
    !!toYmd(r.last_payment_date)
  )
}

const samePaise = (a: Num, b: number) => {
  try {
    return toPaise(a ?? 0) === toPaise(b)
  } catch {
    return false
  }
}

const typeOf = (r: SavedScheduleRow) => String(r.installment_type || "REGULAR").toUpperCase()

/** Differences that would make collections already recorded on the instalment inconsistent. */
function coreDifferences(saved: SavedScheduleRow, gen: RepaymentScheduleRow): string[] {
  const diffs: string[] = []
  const savedDue = toYmd(saved.due_date)
  if (savedDue !== gen.due_date) diffs.push(`due date ${savedDue ?? "—"} → ${gen.due_date}`)
  if (!samePaise(saved.principal_amount, gen.principal)) diffs.push(`principal ${saved.principal_amount ?? 0} → ${gen.principal.toFixed(2)}`)
  if (!samePaise(saved.interest_amount, gen.interest)) diffs.push(`interest ${saved.interest_amount ?? 0} → ${gen.interest.toFixed(2)}`)
  if (typeOf(saved) !== gen.installment_type) diffs.push(`type ${typeOf(saved)} → ${gen.installment_type}`)
  return diffs
}

const derivedSame = (saved: SavedScheduleRow, gen: RepaymentScheduleRow) =>
  samePaise(saved.total_installment, gen.total) && samePaise(saved.balance_principal, gen.balance)

export function planScheduleUpdate(saved: SavedScheduleRow[], generated: RepaymentScheduleRow[]): SchedulePlan {
  const plan: SchedulePlan = {
    status: "UNCHANGED",
    inserts: [],
    updates: [],
    deletes: [],
    unchanged: 0,
    preserved: [],
    conflicts: [],
  }

  if (saved.length === 0) {
    plan.status = generated.length > 0 ? "CREATE" : "UNCHANGED"
    plan.inserts = [...generated]
    return plan
  }

  // One saved row per instalment number (duplicates cleaned up)
  const byNo = new Map<number, SavedScheduleRow[]>()
  for (const r of saved) {
    const no = Number(r.installment_no)
    if (!Number.isFinite(no)) {
      if (hasCollectionActivity(r)) plan.conflicts.push({ installment_no: NaN, reason: "a collected instalment has no instalment number" })
      else plan.deletes.push(r.id)
      continue
    }
    byNo.set(no, [...(byNo.get(no) ?? []), r])
  }
  const keeper = new Map<number, SavedScheduleRow>()
  for (const [no, rows] of byNo) {
    const locked = rows.filter(hasCollectionActivity)
    if (locked.length > 1) {
      plan.conflicts.push({ installment_no: no, reason: `${locked.length} saved rows with collections recorded` })
      continue
    }
    const keep = locked[0] ?? rows[0]
    keeper.set(no, keep)
    for (const r of rows) if (r !== keep) plan.deletes.push(r.id)
  }

  const genByNo = new Map(generated.map((g) => [g.installment_no, g]))

  for (const [no, s] of keeper) {
    const g = genByNo.get(no)
    const locked = hasCollectionActivity(s)
    if (!g) {
      if (locked) plan.conflicts.push({ installment_no: no, reason: "has collections recorded but is not in the new schedule" })
      else plan.deletes.push(s.id)
      continue
    }
    const diffs = coreDifferences(s, g)
    if (diffs.length === 0 && derivedSame(s, g)) {
      plan.unchanged++
      if (locked) plan.preserved.push(no)
      continue
    }
    if (locked) {
      if (diffs.length > 0) {
        plan.conflicts.push({ installment_no: no, reason: `has collections recorded; the new schedule changes its ${diffs.join(", ")}` })
      } else {
        // Same due date and amounts: refresh only the derived total / balance
        plan.updates.push({ id: s.id, installment_no: no, row: g, resetStatus: false })
        plan.preserved.push(no)
      }
      continue
    }
    plan.updates.push({ id: s.id, installment_no: no, row: g, resetStatus: toYmd(s.due_date) !== g.due_date })
  }

  for (const g of generated) if (!keeper.has(g.installment_no) && !byNo.has(g.installment_no)) plan.inserts.push(g)

  plan.preserved.sort((a, b) => a - b)
  plan.conflicts.sort((a, b) => a.installment_no - b.installment_no)
  plan.updates.sort((a, b) => a.installment_no - b.installment_no)

  if (plan.conflicts.length > 0) plan.status = "CONFLICT"
  else if (plan.inserts.length || plan.updates.length || plan.deletes.length) plan.status = "UPDATE"
  else plan.status = "UNCHANGED"
  return plan
}
