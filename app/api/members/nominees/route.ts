import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import pool from "@/lib/connection/db"
import { cleanNominees, MAX_SAVINGS_NOMINEES, saveSavingsNominees, type SavingsNomineeInput } from "@/lib/savings-nominees"
import { diffNominees, duplicateNomineeError, type NomineeRecord } from "@/lib/member-nominee-history"
import { recordNomineeChanges } from "@/lib/member-edit-history"

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }

// The membership's own nominees (nominee_details.account_number = membership_no), in entry
// order. Read through to_jsonb so guardian_name is optional (scripts/104 may not be run).
async function readMembershipNominees(db: Queryable, branchId: string, membershipNo: string, lock = false): Promise<NomineeRecord[]> {
  const { rows } = await db.query(
    `SELECT to_jsonb(nd) AS j, TO_CHAR(nd.nominee_dob, 'YYYY-MM-DD') AS dob
     FROM nominee_details nd
     WHERE nd.branch_id = $1 AND nd.account_number = $2
     ORDER BY nd.created_at ASC, nd.id ASC${lock ? " FOR UPDATE" : ""}`,
    [branchId, membershipNo]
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

// Nominees registered on a member's savings accounts (nominee_details),
// for display in Member Management → View Member.
// ?for_edit=1: only the membership's own nominees, with their ids and guardian, for Edit Member.
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const params = new URL(req.url).searchParams
  const membershipNo = params.get("membership_no")?.trim()
  if (!membershipNo || !/^\d+$/.test(membershipNo)) {
    return NextResponse.json({ error: "Valid membership_no is required" }, { status: 400 })
  }

  if (params.get("for_edit") === "1") {
    try {
      const { rows: [mem] } = await pool.query(
        `SELECT 1 FROM memberships WHERE CAST(membership_no AS TEXT) = $1 AND CAST(branch_id AS TEXT) = $2`,
        [membershipNo, String(session.branch)]
      )
      if (!mem) return NextResponse.json({ error: "Member not found" }, { status: 404 })
      const nominees = await readMembershipNominees(pool, String(session.branch), membershipNo)
      return NextResponse.json({ success: true, nominees })
    } catch (error) {
      console.error("Error fetching membership nominees for edit:", error)
      return NextResponse.json({ error: "Failed to fetch nominees" }, { status: 500 })
    }
  }

  try {
    const cols = `nd.account_number,
              nd.nominee_name,
              nd.nominee_relation,
              nd.is_member,
              nd.member_id,
              TO_CHAR(nd.nominee_dob, 'YYYY-MM-DD') AS nominee_dob,
              nd.nominee_gender,
              nd.nominee_age,
              nd.nominee_address,
              nd.nominee_phone,
              nd.nominee_percentage::float AS nominee_percentage,
              nd.created_at, nd.id`
    // Nominees registered on the membership itself (account_number = membership_no),
    // on the member's savings accounts, and on their deposit accounts ('DEP' prefix)
    const { rows } = await pool.query(
      `SELECT account_number, account_type, nominee_name, nominee_relation, is_member, member_id,
              nominee_dob, nominee_gender, nominee_age, nominee_address, nominee_phone, nominee_percentage
       FROM (
         SELECT 'Membership' AS account_type, 0 AS sort_group, ${cols}
         FROM nominee_details nd
         WHERE nd.account_number = $1 AND nd.branch_id = $2
         UNION ALL
         SELECT 'Savings' AS account_type, 1 AS sort_group, ${cols}
         FROM nominee_details nd
         JOIN savings_accounts sa ON sa.account_number = nd.account_number
                                 AND CAST(sa.branch_id AS VARCHAR) = nd.branch_id
         WHERE CAST(sa.membership_no AS VARCHAR) = $1 AND CAST(sa.branch_id AS VARCHAR) = $2
         UNION ALL
         -- Deposit nominees are keyed 'DEP' || account number (see depositNomineeAccountKey)
         SELECT 'Deposit' AS account_type, 2 AS sort_group, ${cols}
         FROM nominee_details nd
         JOIN deposit_account da ON nd.account_number = 'DEP' || CAST(da.accountnumber AS VARCHAR)
                                AND CAST(da.branch_id AS VARCHAR) = nd.branch_id
         WHERE CAST(da.membership_no AS VARCHAR) = $1 AND CAST(da.branch_id AS VARCHAR) = $2
       ) x
       ORDER BY sort_group, account_number, created_at ASC, id ASC`,
      [membershipNo, String(session.branch)]
    )
    return NextResponse.json({ success: true, nominees: rows })
  } catch (error) {
    console.error("Error fetching member nominees:", error)
    return NextResponse.json({ error: "Failed to fetch nominees" }, { status: 500 })
  }
}

// Edit Member → Nominees: replaces the membership's own nominees (not savings / deposit
// nominees) with the list given, under the Enroll Member rules (saveSavingsNominees with
// enrollRules: at most 4, shares exactly 100%, no duplicates, member can't nominate
// themselves, required fields, guardian under 18). An empty list removes all nominees.
// Every nominee added / modified / removed is recorded in member_edit_history (section
// 'nominees', scripts/112) in the same transaction; without the history nothing is saved.

const nomineeSchema = z.object({
  /** nominee_details.id of a saved nominee being kept or edited; null for a new one */
  id: z.string().uuid().nullable().optional(),
  name: z.string().max(100).nullable().optional(),
  relation: z.string().max(50).nullable().optional(),
  is_member: z.boolean().optional(),
  membership_id: z.union([z.string(), z.number()]).nullable().optional(),
  dob: z.string().nullable().optional(),
  gender: z.string().nullable().optional(),
  age: z.union([z.number(), z.string()]).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  phone: z.string().nullable().optional(),
  percentage: z.union([z.number(), z.string()]).nullable().optional(),
  guardian_name: z.string().max(100).nullable().optional(),
})

const putSchema = z.object({
  membership_no: z.string().trim().regex(/^\d+$/, "Valid membership_no is required"),
  nominees: z.array(nomineeSchema).max(MAX_SAVINGS_NOMINEES, `At most ${MAX_SAVINGS_NOMINEES} nominees can be added.`),
})

export async function PUT(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 })
  }
  const parsed = putSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid nominee details" }, { status: 400 })
  }
  const membershipNo = parsed.data.membership_no
  const branchId = String(session.branch)

  // Clean each row on its own so the ids stay lined up with the rows saved
  const ids: (string | null)[] = []
  const list: SavingsNomineeInput[] = []
  for (const [i, raw] of parsed.data.nominees.entries()) {
    const [cleaned] = cleanNominees([raw])
    if (!cleaned) {
      return NextResponse.json({ error: `Nominee ${i + 1}: relationship and name (or membership ID) are required` }, { status: 400 })
    }
    ids.push(raw.id ?? null)
    list.push(cleaned)
  }
  const duplicate = duplicateNomineeError(list)
  if (duplicate) return NextResponse.json({ error: duplicate }, { status: 400 })

  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    // Lock the membership so two saves of this member's nominees can't interleave
    const { rows: [mem] } = await client.query(
      `SELECT customer_code FROM memberships
       WHERE CAST(membership_no AS TEXT) = $1 AND CAST(branch_id AS TEXT) = $2
       FOR UPDATE`,
      [membershipNo, branchId]
    )
    if (!mem) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Member not found" }, { status: 404 })
    }

    const before = await readMembershipNominees(client, branchId, membershipNo, true)

    const saveError = await saveSavingsNominees(client, {
      branchId,
      accountNumber: membershipNo,
      holderMembershipNo: membershipNo,
      businessDate: session.businessDate,
      nominees: list,
      requirePercentage: true,
      requireTotal100: true,
      enrollRules: true,
    })
    if (saveError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: saveError }, { status: 400 })
    }

    // As stored (member nominees' details come from the member record), in the order given
    const stored = await readMembershipNominees(client, branchId, membershipNo)
    if (stored.length !== list.length) throw new Error("Saved nominee count does not match the request")
    const after = stored.map((n, i) => ({ ...n, id: ids[i] }))

    const changes = diffNominees(before, after)
    await recordNomineeChanges(client, {
      changes,
      branchId,
      membershipNo,
      customerCode: String(mem.customer_code),
      userId: session.userId || null,
      userName: session.fullName || null,
    })

    await client.query("COMMIT")
    return NextResponse.json({
      success: true,
      changed: changes.length,
      message: changes.length > 0 ? "Nominee details updated successfully." : "No changes to nominee details were made.",
      nominees: stored,
    })
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {})
    const msg = String(err?.message || "")
    if (/member_edit_history/.test(msg) && (err?.code === "42P01" || err?.code === "23514")) {
      // History must be recorded, so the nominees are not saved without it
      console.error("member_edit_history does not accept nominee changes — run scripts/112_member_edit_history_nominees.sql")
      return NextResponse.json(
        { error: "Nominee edit history is not set up yet, so changes were not saved. Please contact the administrator." },
        { status: 503 }
      )
    }
    console.error("Member nominees PUT error:", err)
    return NextResponse.json({ error: "Failed to update nominee details." }, { status: 500 })
  } finally {
    client.release()
  }
}
