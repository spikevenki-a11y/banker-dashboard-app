import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { z } from "zod"
import { cleanNominees, MAX_SAVINGS_NOMINEES, saveSavingsNominees, type SavingsNomineeInput } from "@/lib/savings-nominees"
import { diffNominees, duplicateNomineeError, savingsNomineeFieldPrefix } from "@/lib/member-nominee-history"
import { recordNomineeChanges } from "@/lib/member-edit-history"
import { readNomineeRecords } from "@/lib/nominee-records"

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const branchId = session.branch
    const { searchParams } = new URL(req.url)
    const accountNumber = searchParams.get("account_number")

    if (!accountNumber) {
      return NextResponse.json({ error: "Account number is required" }, { status: 400 })
    }

    // ?for_edit=1: the account's nominees with their ids and guardian, for the nominee editor
    if (searchParams.get("for_edit") === "1") {
      const { rows: [acc] } = await pool.query(
        `SELECT 1 FROM savings_accounts WHERE account_number = $1 AND branch_id = $2`,
        [accountNumber, branchId]
      )
      if (!acc) return NextResponse.json({ error: "Account not found" }, { status: 404 })
      const nominees = await readNomineeRecords(pool, String(branchId), String(accountNumber))
      return NextResponse.json({ success: true, nominees })
    }

    const { rows } = await pool.query(
      `SELECT nd.nominee_name,
              nd.nominee_relation AS relation,
              nd.is_member,
              nd.member_id AS membership_id,
              TO_CHAR(nd.nominee_dob, 'YYYY-MM-DD') AS nominee_dob,
              nd.nominee_gender,
              nd.nominee_age,
              nd.nominee_address,
              nd.nominee_phone,
              nd.nominee_percentage::float AS nominee_percentage,
              ROW_NUMBER() OVER (ORDER BY nd.created_at ASC, nd.id ASC)::int AS nominee_order
       FROM nominee_details nd
       JOIN savings_accounts sa ON sa.account_number = nd.account_number
                               AND CAST(sa.branch_id AS VARCHAR) = nd.branch_id
       WHERE nd.account_number = $1 AND sa.branch_id = $2
       ORDER BY nominee_order ASC`,
      [accountNumber, branchId]
    )

    return NextResponse.json({ success: true, nominees: rows })
  } catch (error: any) {
    console.error("Error fetching nominees:", error)
    return NextResponse.json({ error: "Failed to fetch nominees" }, { status: 500 })
  }
}

// Savings → View / Modify Account → Nominees: replaces the account's nominees with the list
// given, under the same rules as Member Management → Edit Member → Nominees (saveSavingsNominees
// with enrollRules: at most 4, shares exactly 100%, no duplicates, the holder can't be their own
// nominee, required fields, guardian under 18). An empty list removes all nominees.
// Every nominee added / modified / removed is recorded in member_edit_history (section
// 'nominees', under the account holder's membership, field "A/c <account> Nominee - <name>")
// in the same transaction; without the history nothing is saved.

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
  account_number: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().min(1, "Account number is required")),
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
  const accountNumber = parsed.data.account_number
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

    // Lock the account so two saves of its nominees can't interleave
    const { rows: [account] } = await client.query(
      `SELECT sa.account_number, sa.membership_no, m.customer_code
         FROM savings_accounts sa
         LEFT JOIN memberships m ON CAST(m.membership_no AS TEXT) = CAST(sa.membership_no AS TEXT)
                                AND CAST(m.branch_id AS TEXT) = CAST(sa.branch_id AS TEXT)
        WHERE sa.account_number = $1 AND sa.branch_id = $2
        FOR UPDATE OF sa`,
      [accountNumber, branchId]
    )
    if (!account) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Account not found" }, { status: 404 })
    }
    if (!account.customer_code) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "The account holder's member record was not found." }, { status: 404 })
    }

    const before = await readNomineeRecords(client, branchId, accountNumber, true)

    const saveError = await saveSavingsNominees(client, {
      branchId,
      accountNumber,
      holderMembershipNo: account.membership_no,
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
    const stored = await readNomineeRecords(client, branchId, accountNumber)
    if (stored.length !== list.length) throw new Error("Saved nominee count does not match the request")
    const after = stored.map((n, i) => ({ ...n, id: ids[i] }))

    const changes = diffNominees(before, after, { fieldPrefix: savingsNomineeFieldPrefix(accountNumber) })
    await recordNomineeChanges(client, {
      changes,
      branchId,
      membershipNo: String(account.membership_no),
      customerCode: String(account.customer_code),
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
    console.error("Savings nominees PUT error:", err?.code, msg)
    return NextResponse.json({ error: "Failed to update nominee details." }, { status: 500 })
  } finally {
    client.release()
  }
}
