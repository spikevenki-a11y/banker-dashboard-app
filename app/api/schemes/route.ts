import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { requireRole } from "@/lib/auth/require-role"
import {
  accountsUnderScheme,
  categoryChangeError,
  getCategory,
  listCategories,
  parseNewDepositScheme,
} from "@/lib/deposit-scheme-categories"

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const branchId = session.branch
  const module = req.nextUrl.searchParams.get("module")

  if (!module || !["savings", "deposits", "loans"].includes(module)) {
    return NextResponse.json({ error: "Invalid module" }, { status: 400 })
  }

  try {
    let rows: any[] = []
    let categories: any[] | undefined

    if (module === "savings") {
      const result = await pool.query(
        `SELECT id, scheme_id, scheme_name, scheme_description, scheme_status,
                interest_rate, min_balance, minimum_deposit, maximum_deposit,
                interest_frequency, interest_calculation_method, interest_rounding,
                minimum_balance_for_interest, minimum_interest_payable,
                savings_gl_account, interest_payable_gl_account, interest_paid_gl_account,
                interest_code, minimum_age, maximum_age, is_staff_only,
                created_at, updated_at
         FROM savings_schemes
         WHERE branch_id = $1
         ORDER BY scheme_id`,
        [branchId]
      )
      rows = result.rows
    } else if (module === "deposits") {
      const result = await pool.query(
        `SELECT ds.id, scheme_id, scheme_name, scheme_description, scheme_status,
                deposit_type, ds.category_id, dsc.category_code, dsc.category_name,
                minimum_deposit, maximum_deposit,
                minimum_period_months, maximum_period_months,
                minimum_period_days, maximum_period_days,
                installment_frequency, minimum_installment_amount, maximum_installment_amount,
                interest_rate, interest_frequency, interest_calculation_method,
                interest_rounding, compounding_frequency,
                premature_closure_allowed, premature_penal_rate,
                auto_renewal_allowed, tds_applicable,
                deposit_gl_account, interest_payable_gl_account, interest_expense_gl_account,
                penal_interest_gl_account, penal_rate, agent_commission_percent,
                 minimum_age, maximum_age, is_staff_only,
                collection_frequency, --interest_code,
                ds.created_at, updated_at
         FROM deposit_schemes ds
         JOIN deposit_scheme_categories dsc ON dsc.category_id = ds.category_id
         WHERE branch_id = $1
         ORDER BY dsc.display_order, scheme_id`,
        [branchId]
      )
      rows = result.rows
      // The fixed categories the Deposit Schemes screen is organised by
      categories = await listCategories(pool)
    } else if (module === "loans") {
      const result = await pool.query(
        `SELECT id, scheme_id, scheme_name, scheme_description, scheme_status,
                loan_type, minimum_loan_amount, maximum_loan_amount,
                minimum_period_months, maximum_period_months,
                repayment_frequency, installment_calculation_method,
                interest_policy_id, interest_rate, interest_calculation_method,
                interest_frequency, compounding_frequency, interest_rounding,
                minimum_interest_payable, penal_interest_rate, penalty_grace_days,
                processing_fee_percent, processing_fee_min, processing_fee_max,
                prepayment_allowed, prepayment_penalty_percent, collateral_required,
                loan_gl_account, interest_income_gl_account, interest_receivable_gl_account,
                penal_interest_gl_account, processing_fee_gl_account,
                minimum_age, maximum_age, is_staff_only,
                created_at, updated_at
         FROM loan_schemes
         WHERE branch_id = $1
         ORDER BY scheme_id`,
        [branchId]
      )
      rows = result.rows
    }

    return NextResponse.json({ success: true, schemes: rows, ...(categories ? { categories } : {}) })
  } catch (error: any) {
    console.error("Error fetching schemes:", error)
    return NextResponse.json({ error: "Failed to fetch schemes" }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const branchId = session.branch

  try {
    const body = await req.json()
    const { module, id, updates } = body

    if (!module || !id || !updates) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    const tableName =
      module === "savings" ? "savings_schemes"
        : module === "deposits" ? "deposit_schemes"
          : module === "loans" ? "loan_schemes"
            : null
    if (!tableName) {
      return NextResponse.json({ error: "Invalid module" }, { status: 400 })
    }

    // Build SET clause from updates object
    const allowedFields: Record<string, string[]> = {
      savings: [
        "scheme_name", "scheme_description", "scheme_status", "interest_rate",
        "min_balance", "minimum_deposit", "maximum_deposit", "interest_frequency",
        "interest_calculation_method", "interest_rounding", "minimum_balance_for_interest",
        "minimum_interest_payable", "savings_gl_account", "interest_payable_gl_account",
        "interest_paid_gl_account", "interest_code", "minimum_age", "maximum_age", "is_staff_only"
      ],
      deposits: [
        // deposit_type follows the category (it is the account workflow); not edited directly
        "scheme_name", "scheme_description", "scheme_status",
        "minimum_deposit", "maximum_deposit", "minimum_period_months", "maximum_period_months",
        "minimum_period_days", "maximum_period_days", "installment_frequency",
        "minimum_installment_amount", "maximum_installment_amount",
        "interest_rate", "interest_frequency", "interest_calculation_method",
        "interest_rounding", "compounding_frequency",
        "premature_closure_allowed", "premature_penal_rate",
        "auto_renewal_allowed", "tds_applicable",
        "deposit_gl_account", "interest_payable_gl_account", "interest_expense_gl_account",
        "penal_interest_gl_account", "penal_rate", "agent_commission_percent",
        "interest_code", "minimum_age", "maximum_age", "is_staff_only", "collection_frequency"
      ],
      // Name, description, loan type, period, interest configuration and GL accounts are read-only
      loans: [
        "scheme_status",
        "minimum_loan_amount", "maximum_loan_amount",
        "repayment_frequency", "installment_calculation_method",
        "penal_interest_rate", "penalty_grace_days",
        "processing_fee_percent", "processing_fee_min", "processing_fee_max",
        "prepayment_allowed", "prepayment_penalty_percent", "collateral_required",
        "minimum_age", "maximum_age", "is_staff_only"
      ]
    }

    const fields = allowedFields[module] || []
    const setClauses: string[] = []
    const values: any[] = []
    let paramIdx = 1

    // Deposit scheme category: a valid category, and a move that keeps existing
    // accounts on the kind of account they were opened as
    if (module === "deposits" && updates.category_id !== undefined) {
      const { rows: current } = await pool.query(
        `SELECT scheme_id, category_id FROM deposit_schemes WHERE id = $1 AND branch_id = $2`,
        [id, branchId]
      )
      if (current.length === 0) return NextResponse.json({ error: "Scheme not found" }, { status: 404 })
      const category = await getCategory(pool, updates.category_id)
      if (!category) return NextResponse.json({ error: "Please select a valid deposit scheme category." }, { status: 400 })
      if (Number(current[0].category_id) !== Number(category.category_id)) {
        const opened = await accountsUnderScheme(pool, branchId, current[0].scheme_id)
        const err = categoryChangeError(current[0].category_id, category.category_id, opened)
        if (err) return NextResponse.json({ error: err }, { status: 400 })
        setClauses.push(`category_id = $${paramIdx++}`, `deposit_type = $${paramIdx++}`)
        values.push(category.category_id, category.account_deposit_type)
      }
    }

    for (const [key, val] of Object.entries(updates)) {
      if (fields.includes(key)) {
        setClauses.push(`${key} = $${paramIdx}`)
        values.push(val)
        paramIdx++
      }
    }

    if (setClauses.length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 })
    }

    setClauses.push(`updated_at = NOW()`)
    values.push(id, branchId)

    const query = `UPDATE ${tableName} SET ${setClauses.join(", ")} WHERE id = $${paramIdx} AND branch_id = $${paramIdx + 1} RETURNING *`
    const { rows } = await pool.query(query, values)

    if (rows.length === 0) {
      return NextResponse.json({ error: "Scheme not found" }, { status: 404 })
    }

    return NextResponse.json({ success: true, scheme: module === "deposits" ? await withCategory(rows[0]) : rows[0] })
  } catch (error: any) {
    console.error("Error updating scheme:", error)
    return NextResponse.json({ error: "Failed to update scheme" }, { status: 500 })
  }
}

// A deposit scheme row with its category's code and name, as GET lists it
async function withCategory(row: any) {
  const category = await getCategory(pool, row.category_id)
  return { ...row, category_code: category?.category_code ?? null, category_name: category?.category_name ?? null }
}

// POST { module: "deposits", scheme }: add a deposit scheme under one of the fixed
// categories. The category is required and decides the account workflow (deposit_type).
export async function POST(req: NextRequest) {
  const auth = await requireRole("admin")
  if (auth instanceof NextResponse) return auth
  const branchId = auth.session.branch

  const body = await req.json().catch(() => ({}))
  if (body?.module !== "deposits") {
    return NextResponse.json({ error: "Only deposit schemes can be added here" }, { status: 400 })
  }
  const parsed = parseNewDepositScheme(body?.scheme)
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const s = parsed.scheme

  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    // One new scheme at a time per branch: scheme IDs and names stay unique
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('deposit_schemes'), $1::int)`, [Number(branchId) % 2147483647])

    const category = await getCategory(client, s.category_id)
    if (!category) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: "Please select a valid deposit scheme category." }, { status: 400 })
    }
    const { rows: dup } = await client.query(
      `SELECT 1 FROM deposit_schemes WHERE branch_id = $1 AND UPPER(TRIM(scheme_name)) = UPPER($2)`,
      [branchId, s.scheme_name]
    )
    if (dup.length > 0) {
      await client.query("ROLLBACK")
      return NextResponse.json({ error: `A deposit scheme named "${s.scheme_name}" already exists.` }, { status: 409 })
    }
    const { rows: idRows } = await client.query(
      `SELECT COALESCE(MAX(scheme_id), 22000) + 1 AS next_id FROM deposit_schemes WHERE branch_id = $1`,
      [branchId]
    )

    const cols = Object.keys(s) as (keyof typeof s)[]
    const { rows } = await client.query(
      `INSERT INTO deposit_schemes (branch_id, scheme_id, ${cols.join(", ")})
       VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(", ")})
       RETURNING *`,
      [branchId, idRows[0].next_id, ...cols.map((c) => s[c])]
    )
    await client.query("COMMIT")
    return NextResponse.json({
      success: true,
      scheme: { ...rows[0], category_code: category.category_code, category_name: category.category_name },
    })
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => {})
    console.error("Error adding deposit scheme:", error)
    if (error.code === "23505") return NextResponse.json({ error: "This scheme already exists for your branch." }, { status: 409 })
    if (error.code === "23503") return NextResponse.json({ error: "Invalid reference — verify the category and GL accounts." }, { status: 400 })
    return NextResponse.json({ error: "Failed to add scheme" }, { status: 500 })
  } finally {
    client.release()
  }
}
