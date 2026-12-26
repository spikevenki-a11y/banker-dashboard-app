// Savings account operation types and the secondary-holder rule. Shared by Open Savings
// Account, View / Modify Account and their APIs, so the screens and the server agree.
// Values must match the savings_accounts_operation_type_check constraint in the database
// (scripts/017_savings_module.sql): SINGLE, EITHER_SURVIVOR, JOINT_MINOR, FORMER_SURVIVOR,
// LATTER_SURVIVOR.

export const SAVINGS_OPERATION_TYPES = [
  { value: "SINGLE", label: "Single" },
  { value: "EITHER_SURVIVOR", label: "Either or Survivor" },
  { value: "JOINT_MINOR", label: "Joint (with Minor)" },
  { value: "FORMER_SURVIVOR", label: "Former or Survivor" },
  { value: "LATTER_SURVIVOR", label: "Latter or Survivor" },
] as const

export type SavingsOperationType = (typeof SAVINGS_OPERATION_TYPES)[number]["value"]

export const SAVINGS_OPERATION_TYPE_VALUES: readonly string[] = SAVINGS_OPERATION_TYPES.map((o) => o.value)

export function isSavingsOperationType(v: unknown): v is SavingsOperationType {
  return typeof v === "string" && SAVINGS_OPERATION_TYPE_VALUES.includes(v)
}

/** Label for display; unknown / older values are shown as stored. */
export function savingsOperationTypeLabel(v: string | null | undefined): string {
  return SAVINGS_OPERATION_TYPES.find((o) => o.value === v)?.label || v || "---"
}

/** Every operation type except Single needs a secondary holder. */
export const needsSecondaryHolder = (operationType: string | null | undefined) =>
  String(operationType || "SINGLE") !== "SINGLE"

export const SECONDARY_HOLDER_REQUIRED_MESSAGE = "Please select a Secondary Holder."
export const SECONDARY_HOLDER_SAME_AS_HOLDER_MESSAGE = "Secondary holder must be a different member from the account holder."

/**
 * The secondary holder to store for an operation type, or an error. Single → none (any
 * secondary given is dropped). Other types → required, and not the account holder.
 * Whether the member exists and is active in the branch is checked by the caller (DB).
 */
export function resolveSecondaryHolder(opts: {
  operationType: string | null | undefined
  holderMembershipNo: string | number | null | undefined
  secondaryMembershipNo: string | number | null | undefined
}): { ok: true; secondaryNo: string | null } | { ok: false; error: string } {
  if (!needsSecondaryHolder(opts.operationType)) return { ok: true, secondaryNo: null }
  const secondaryNo = String(opts.secondaryMembershipNo ?? "").trim()
  if (!secondaryNo) return { ok: false, error: SECONDARY_HOLDER_REQUIRED_MESSAGE }
  if (secondaryNo === String(opts.holderMembershipNo ?? "").trim()) {
    return { ok: false, error: SECONDARY_HOLDER_SAME_AS_HOLDER_MESSAGE }
  }
  return { ok: true, secondaryNo }
}
