import type { PoolClient } from "pg"
import { DEFAULT_PAN_INCOME_LIMIT } from "@/lib/customer-required-fields"

/**
 * The branch's PAN income limit (branchparameters.pan_mandatory_income_limit, scripts/103).
 * NULL or column not yet added → DEFAULT_PAN_INCOME_LIMIT; 0 → null (PAN never required by income).
 */
export async function loadPanIncomeLimit(
  db: Pick<PoolClient, "query">,
  branchId: number | string
): Promise<number | null> {
  try {
    const { rows } = await db.query(
      `SELECT pan_mandatory_income_limit FROM branchparameters WHERE branch_id = $1`,
      [branchId]
    )
    const raw = rows[0]?.pan_mandatory_income_limit
    if (raw === null || raw === undefined) return DEFAULT_PAN_INCOME_LIMIT
    const n = Number(raw)
    if (!Number.isFinite(n)) return DEFAULT_PAN_INCOME_LIMIT
    return n > 0 ? n : null
  } catch (err: any) {
    if (err?.code === "42703") return DEFAULT_PAN_INCOME_LIMIT // scripts/103 not run yet
    throw err
  }
}
