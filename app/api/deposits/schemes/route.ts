import { getSession } from "@/lib/auth/session"
import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { findCategory, listCategories } from "@/lib/deposit-scheme-categories"

// Active deposit schemes of the user's branch, each with its category.
// ?category=<id or code> (e.g. LOCKER, TD_NON_CUMULATIVE, TD_CUMULATIVE, RECURRING)
// returns only that category's schemes, for screens that work with one category.
// The fixed category list is returned alongside, so screens can offer a category choice.
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const branchId = session.branch
    const categoryParam = req.nextUrl.searchParams.get("category")
    const category = categoryParam ? findCategory(categoryParam) : null
    if (categoryParam && !category) {
      return NextResponse.json({ error: "Invalid deposit scheme category" }, { status: 400 })
    }

    const params: any[] = [branchId]
    let categoryWhere = ""
    if (category) {
      params.push(category.id)
      categoryWhere = ` AND ds.category_id = $${params.length}`
    }

    const { rows } = await pool.query(
      `SELECT ds.scheme_id, ds.scheme_name, ds.scheme_description, ds.deposit_type,
              ds.category_id, dsc.category_code, dsc.category_name,
              ds.minimum_deposit, ds.maximum_deposit,
              ds.minimum_period_months, ds.maximum_period_months,
              ds.minimum_period_days, ds.maximum_period_days, ds.period_unit,
              ds.installment_frequency, ds.minimum_installment_amount, ds.maximum_installment_amount,
              ds.interest_rate, ds.interest_frequency, ds.interest_calculation_method,
              ds.premature_closure_allowed, ds.premature_penal_rate,
              ds.auto_renewal_allowed, ds.tds_applicable,
              ds.deposit_gl_account, ds.interest_payable_gl_account, ds.interest_expense_gl_account,
              ds.scheme_status
       FROM deposit_schemes ds
       JOIN deposit_scheme_categories dsc ON dsc.category_id = ds.category_id
       WHERE ds.branch_id = $1 AND ds.scheme_status = 'ACTIVE'${categoryWhere}
       ORDER BY dsc.display_order, ds.scheme_id`,
      params
    )

    return NextResponse.json({ success: true, schemes: rows, categories: await listCategories(pool) })
  } catch (error: any) {
    console.error("Error fetching deposit schemes:", error)
    return NextResponse.json({ error: "Failed to fetch schemes" }, { status: 500 })
  }
}
