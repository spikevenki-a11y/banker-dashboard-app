import "server-only"
import type { NomineeRecord } from "@/lib/member-nominee-history"

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }

/**
 * Nominees stored in nominee_details under one key, in entry order, with their ids (for
 * the edit history). The key is the membership number for a membership's own nominees
 * (Edit Member) or the account number for a savings account's nominees.
 * Read through to_jsonb so guardian_name is optional (scripts/104 may not be run).
 * `lock` = FOR UPDATE, inside the caller's transaction.
 */
export async function readNomineeRecords(
  db: Queryable,
  branchId: string,
  accountKey: string,
  lock = false
): Promise<NomineeRecord[]> {
  const { rows } = await db.query(
    `SELECT to_jsonb(nd) AS j, TO_CHAR(nd.nominee_dob, 'YYYY-MM-DD') AS dob
     FROM nominee_details nd
     WHERE nd.branch_id = $1 AND nd.account_number = $2
     ORDER BY nd.created_at ASC, nd.id ASC${lock ? " FOR UPDATE" : ""}`,
    [branchId, accountKey]
  )
  return rows.map((r) => {
    const j = r.j || {}
    const pct = j.nominee_percentage == null ? null : Number(j.nominee_percentage)
    return {
      id: j.id == null ? null : String(j.id),
      name: j.nominee_name ?? "",
      relation: j.nominee_relation ?? "",
      is_member: j.is_member === true,
      member_id: j.member_id ?? null,
      dob: r.dob ?? null,
      gender: j.nominee_gender ?? null,
      age: j.nominee_age == null ? null : Number(j.nominee_age),
      address: j.nominee_address ?? null,
      phone: j.nominee_phone ?? null,
      percentage: pct !== null && Number.isFinite(pct) && pct > 0 ? pct : null,
      guardian_name: j.guardian_name ?? null,
    }
  })
}
