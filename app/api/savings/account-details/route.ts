import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { z } from "zod"
import { savingsCloseError } from "@/lib/savings-account-view"
import { isSavingsOperationType, resolveSecondaryHolder } from "@/lib/savings-operation-types"

const putSchema = z.object({
  account_number: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  account_status: z.string().nullish(),
  ref_no: z.string().nullish(),
  is_cheque_required: z.boolean().nullish(),
  operation_type: z.string().nullish(),
  /** Secondary holder's membership number; required unless the operation type is SINGLE */
  secondary_membership_no: z.union([z.string(), z.number()]).nullish(),
})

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

    const { rows } = await pool.query(
      `SELECT 
        sa.id,
        sa.account_number,
        sa.membership_no,
        sa.scheme_id,
        sa.opening_date,
        sa.available_balance,
        sa.clear_balance,
        sa.unclear_balance,
        sa.interest_rate,
        sa.last_interest_calculated_date,
        sa.account_status,
        sa.account_closed_date,
        sa.ref_no,
        sa.is_cheque_required,
        sa.operation_type,
        sa.secondary_membership_no,
        sec.full_name AS secondary_holder_name,
        sec.mobile_no AS secondary_holder_mobile,
        sa.created_at,
        sa.updated_at,
        ss.scheme_name,
        ss.scheme_description,
        ss.interest_frequency,
        ss.interest_calculation_method,
        ss.min_balance,
        ss.minimum_deposit,
        ss.maximum_deposit,
        c.full_name,
        c.father_name,
        c.mobile_no,
        c.date_of_birth,
        c.customer_code,
        c.gender,
        c.email,
        a.street,
        a.village,
        a.district,
        a.state,
        a.pincode,
        m.member_type,
        m.membership_class,
        m.join_date
       FROM savings_accounts sa
       JOIN savings_schemes ss ON sa.scheme_id = ss.scheme_id AND sa.branch_id = ss.branch_id
       JOIN memberships m ON sa.membership_no = m.membership_no AND sa.branch_id = m.branch_id
       JOIN customers c ON m.customer_code = c.customer_code
       join customer_address a on a.customer_code = c.customer_code
       LEFT JOIN memberships sm ON sm.membership_no = sa.secondary_membership_no AND sm.branch_id = sa.branch_id
       LEFT JOIN customers sec ON sec.customer_code = sm.customer_code
       WHERE sa.account_number = $1 AND sa.branch_id = $2`,
      [accountNumber, branchId]
    )

    if (rows.length === 0) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 })
    }

    return NextResponse.json({ account: rows[0] })
  } catch (error: any) {
    console.error("Error fetching account details:", error)
    return NextResponse.json({ error: "Failed to fetch account details" }, { status: 500 })
  }
}

// Account Overview → Modify: status, ledger folio no, cheque required, operation type and
// secondary holder. Every operation type except SINGLE needs a secondary holder (an active
// member of this branch, not the account holder); SINGLE clears it. When the request doesn't
// send secondary_membership_no, the stored one is kept (and still has to satisfy the rule).
// An account that still has a balance can't be set to Closed here (KAN-257).
export async function PUT(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const parsed = putSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request body" }, { status: 400 })
  const body = parsed.data
  if (!body.account_number) {
    return NextResponse.json({ error: "Account number is required" }, { status: 400 })
  }
  if (body.operation_type && !isSavingsOperationType(body.operation_type)) {
    return NextResponse.json({ error: "Invalid operation type" }, { status: 400 })
  }

  const branchId = session.branch
  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    const { rows: [current] } = await client.query(
      `SELECT membership_no::text AS membership_no, operation_type,
              secondary_membership_no::text AS secondary_membership_no,
              account_status, available_balance, clear_balance, unclear_balance
         FROM savings_accounts WHERE account_number = $1 AND branch_id = $2 FOR UPDATE`,
      [body.account_number, branchId]
    )
    if (!current) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Account not found" }, { status: 404 })
    }

    const closeError = savingsCloseError(current.account_status, body.account_status, current)
    if (closeError) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: closeError, code: "BALANCE_NOT_ZERO" }, { status: 409 })
    }

    const operationType = body.operation_type || current.operation_type || "SINGLE"
    const secondary = resolveSecondaryHolder({
      operationType,
      holderMembershipNo: current.membership_no,
      secondaryMembershipNo: body.secondary_membership_no === undefined ? current.secondary_membership_no : body.secondary_membership_no,
    })
    if (!secondary.ok) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: secondary.error, code: "SECONDARY_HOLDER_INVALID" }, { status: 400 })
    }

    // A newly chosen secondary holder must be an active member of this branch
    // (same rule as Open Savings Account). An unchanged one is kept as it is.
    if (secondary.secondaryNo && secondary.secondaryNo !== current.secondary_membership_no) {
      if (!/^\d+$/.test(secondary.secondaryNo)) {
        await client.query("ROLLBACK")
        return NextResponse.json({ error: "Invalid secondary holder membership number", code: "SECONDARY_HOLDER_INVALID" }, { status: 400 })
      }
      const { rows: active } = await client.query(
        `SELECT 1 FROM memberships
          WHERE CAST(membership_no AS VARCHAR) = $1 AND branch_id = $2 AND status = 'ACTIVE'`,
        [secondary.secondaryNo, branchId]
      )
      if (active.length === 0) {
        await client.query("ROLLBACK")
        return NextResponse.json(
          { error: `Secondary holder ${secondary.secondaryNo} is not an active member of this branch`, code: "SECONDARY_HOLDER_INVALID" },
          { status: 400 }
        )
      }
    }

    await client.query(
      `UPDATE savings_accounts
       SET account_status = $1, ref_no = $2, is_cheque_required = $3, operation_type = $4,
           secondary_membership_no = $5,
           updated_at = NOW()
       WHERE account_number = $6 AND branch_id = $7`,
      [body.account_status, body.ref_no?.trim() || null, !!body.is_cheque_required, operationType,
        secondary.secondaryNo, body.account_number, branchId]
    )

    // Secondary holder as saved, for the screen
    const { rows: [saved] } = await client.query(
      `SELECT sa.operation_type, sa.secondary_membership_no::text AS secondary_membership_no,
              c.full_name AS secondary_holder_name, c.mobile_no AS secondary_holder_mobile
         FROM savings_accounts sa
         LEFT JOIN memberships m ON m.membership_no::text = sa.secondary_membership_no::text AND m.branch_id = sa.branch_id
         LEFT JOIN customers c ON c.customer_code = m.customer_code
        WHERE sa.account_number = $1 AND sa.branch_id = $2`,
      [body.account_number, branchId]
    )

    await client.query("COMMIT")
    return NextResponse.json({ success: true, message: "Account updated successfully", account: saved })
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => {})
    console.error("Error updating account:", error?.code, error?.message)
    return NextResponse.json({ error: "Failed to update account" }, { status: 500 })
  } finally {
    client.release()
  }
}
