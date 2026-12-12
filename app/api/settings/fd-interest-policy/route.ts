import { NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { requireRole } from "@/lib/auth/require-role"
import {
  closedTerms,
  findOverlappingPolicy,
  insertVersion,
  listPolicies,
  overlapMessage,
  parsePolicyInput,
  planSupersede,
} from "@/lib/fd-interest-policy"
import { formatDate } from "@/lib/date-format"
import { findCategory, isInterestPolicyScheme } from "@/lib/deposit-scheme-categories"

// Fixed Deposit interest policies for the user's branch.
// GET: current version of every policy.
// POST: add a policy (version 1, active). It is entered with Effective From only and is
// open-ended; the active policy it replaces (same scheme, overlapping tenure, still in
// force on that date) gets Effective To = the day before, saved as a new version of it.
// Both happen in one transaction.

export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const policies = await listPolicies(pool, session.branch)
    return NextResponse.json({ success: true, policies })
  } catch (error: any) {
    return NextResponse.json({ error: "Failed to load interest policies: " + error.message }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth
  const session = auth.session

  const body = await req.json().catch(() => ({}))
  // A new policy is open-ended; its Effective To is set when the next policy is added
  const parsed = parsePolicyInput({ ...body, effective_to: null })
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const { terms } = parsed
  const remarks = typeof body?.remarks === "string" ? body.remarks.trim().slice(0, 255) || null : null

  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    // Scheme must be an active term deposit scheme of this branch, in a category interest
    // policies apply to (Locker Deposit, Term Deposit – Non-Cumulative / Cumulative)
    const { rows: schemes } = await client.query(
      `SELECT scheme_id, category_id, deposit_type FROM deposit_schemes
        WHERE scheme_id = $1 AND branch_id = $2 AND scheme_status = 'ACTIVE'`,
      [terms.scheme_id, session.branch]
    )
    if (schemes.length === 0 || !isInterestPolicyScheme(schemes[0])) {
      await client.query("ROLLBACK")
      return NextResponse.json(
        { error: "Please select an active Locker Deposit or Term Deposit (Non-Cumulative / Cumulative) scheme." },
        { status: 400 }
      )
    }
    // Added from a category: the scheme must belong to it
    const wanted = body?.category ? findCategory(body.category) : null
    if (body?.category && (!wanted || wanted.id !== Number(schemes[0].category_id))) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: `The selected scheme is not a ${wanted ? wanted.name : "valid category"} scheme.` }, { status: 400 })
    }

    // One policy at a time per scheme, period and tenure (lock the branch's policies while checking)
    await client.query(`SELECT policy_id FROM fd_interest_policies WHERE branch_id = $1 FOR UPDATE`, [session.branch])

    // Close the policy this one replaces: Effective To = the day before its Effective From
    const plan = planSupersede(await listPolicies(client, session.branch), terms)
    if ("error" in plan) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: plan.error }, { status: 400 })
    }
    for (const { policy, effectiveTo } of plan.close) {
      // Deposits opened under it on or after the new Effective From would fall outside its period
      const { rows: late } = await client.query(
        `SELECT COUNT(*)::int AS n FROM deposit_account da
           JOIN fd_interest_policy_versions v ON v.version_id = da.interest_policy_version_id
          WHERE v.policy_id = $1 AND da.branch_id = $2 AND da.accountopendate >= $3::date`,
        [policy.policy_id, session.branch, terms.effective_from]
      )
      if ((late[0]?.n ?? 0) > 0) {
        await client.query("ROLLBACK")
        return NextResponse.json(
          {
            error: `${late[0].n} deposit(s) were opened under "${policy.policy_name}" on or after ${formatDate(terms.effective_from)}. Choose an Effective From after those deposits were opened.`,
          },
          { status: 400 }
        )
      }
      await insertVersion(
        client, policy.policy_id, policy.version_no + 1, closedTerms(policy, effectiveTo), "ACTIVE", "CLOSED",
        `Effective To set to ${formatDate(effectiveTo)}: replaced by "${terms.policy_name}" from ${formatDate(terms.effective_from)}`.slice(0, 255),
        session.userId
      )
    }

    // Safety net: nothing may still overlap once the replaced policies are closed
    const overlap = await findOverlappingPolicy(client, session.branch, terms)
    if (overlap) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: overlapMessage(overlap) }, { status: 400 })
    }

    const { rows } = await client.query(
      `INSERT INTO fd_interest_policies (branch_id, scheme_id, policy_name, status, current_version, created_by, updated_by)
       VALUES ($1, $2, $3, 'ACTIVE', 1, $4, $4) RETURNING policy_id`,
      [session.branch, terms.scheme_id, terms.policy_name, session.userId]
    )
    const policyId = rows[0].policy_id
    await insertVersion(client, policyId, 1, terms, "ACTIVE", "CREATED", remarks, session.userId)

    await client.query("COMMIT")
    return NextResponse.json({
      success: true,
      policy_id: policyId,
      closed: plan.close.map((c) => ({ policy_id: c.policy.policy_id, policy_name: c.policy.policy_name, effective_to: c.effectiveTo })),
    })
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => {})
    return NextResponse.json({ error: "Failed to save interest policy: " + error.message }, { status: 500 })
  } finally {
    client.release()
  }
}
