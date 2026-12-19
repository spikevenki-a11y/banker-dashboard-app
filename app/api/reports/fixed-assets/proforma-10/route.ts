import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildProforma10, isMoveableCategory, type P10Disposal, type P10Unit } from "@/lib/reports/proforma-10"

/**
 * GET /api/reports/fixed-assets/proforma-10?from=YYYY-MM-DD&to=YYYY-MM-DD&category=<id|all>
 *
 * Furniture, Fittings and Moveable Assets Register (Proforma 10) for the signed-in user's
 * branch (the same branch rule as every other report). The register itself is built by
 * lib/reports/proforma-10.ts from the Fixed Assets module's own records.
 *
 * GET ...?categories=1 returns only the moveable categories, for the report's filter.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)

const iso = (d: unknown): string => {
  if (!d) return ""
  if (d instanceof Date) {
    const p = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }
  return String(d).slice(0, 10)
}

async function moveableCategories() {
  // asset_categories has no unique key on category_id, so take one name per id
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (category_id) category_id, category_name
       FROM asset_categories
      WHERE category_id IS NOT NULL
      ORDER BY category_id, created_at`
  )
  return rows
    .filter((r: any) => isMoveableCategory(r.category_name))
    .map((r: any) => ({ id: Number(r.category_id), name: String(r.category_name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch

  const sp = req.nextUrl.searchParams
  try {
    const categories = await moveableCategories()
    if (sp.get("categories")) return NextResponse.json({ success: true, categories })

    const from = sp.get("from") || ""
    const to = sp.get("to") || ""
    if (!validDate(from) || !validDate(to)) {
      return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
    }
    if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })

    const rawCategory = sp.get("category") || "all"
    let categoryId: number | null = null
    if (rawCategory !== "all") {
      categoryId = Number(rawCategory)
      if (!Number.isInteger(categoryId) || !categories.some((c) => c.id === categoryId)) {
        return NextResponse.json({ error: "Please select a valid category" }, { status: 400 })
      }
    }

    const [{ rows: unitRows }, { rows: saleRows }, { rows: [branch] }, { rows: [user] }] = await Promise.all([
      // Every asset unit of the branch bought up to the To date, with its stock item, category and bill
      pool.query(
        `SELECT aid.id, aid.asset_id, aid.serial_number, aid.status, aid.category_id, aid.asset_name,
                aid.purchase_id, aid.purchase_date, aid.purchase_value,
                apd.invoice_no, ai.asset_id AS stock_id, ac.category_name
           FROM asset_items_details aid
           LEFT JOIN LATERAL (
             SELECT invoice_no FROM asset_purchase_details p
              WHERE p.branch_id = aid.branch_id AND p.purchase_id = aid.purchase_id
              ORDER BY p.created_at LIMIT 1
           ) apd ON true
           LEFT JOIN LATERAL (
             SELECT asset_id FROM asset_items i
              WHERE i.branch_id = aid.branch_id AND i.category_id = aid.category_id
                AND LOWER(TRIM(i.asset_name)) = LOWER(TRIM(aid.asset_name))
              ORDER BY i.asset_id LIMIT 1
           ) ai ON true
           LEFT JOIN LATERAL (
             SELECT category_name FROM asset_categories c
              WHERE c.category_id = aid.category_id
              ORDER BY c.created_at LIMIT 1
           ) ac ON true
          WHERE aid.branch_id = $1
            AND aid.purchase_date <= $2::date`,
        [branchId, to]
      ),
      // Sales and scraps up to the To date (earlier ones decide the opening balance)
      pool.query(
        `SELECT id, asset_id, sale_date, voucher_no, remarks
           FROM asset_sales_details
          WHERE branch_id = $1 AND sale_date <= $2::date`,
        [branchId, to]
      ),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const units: P10Unit[] = unitRows.map((r: any) => ({
      id: String(r.id),
      assetId: r.asset_id == null ? null : Number(r.asset_id),
      serialNumber: r.serial_number ?? null,
      status: r.status ?? null,
      categoryId: r.category_id == null ? null : Number(r.category_id),
      categoryName: r.category_name ?? null,
      assetName: String(r.asset_name ?? "").trim(),
      stockId: r.stock_id == null ? null : Number(r.stock_id),
      purchaseId: r.purchase_id == null ? null : Number(r.purchase_id),
      invoiceNo: r.invoice_no ?? null,
      purchaseDate: iso(r.purchase_date),
      cost: Number(r.purchase_value ?? 0),
    }))
    const disposals: P10Disposal[] = saleRows.map((r: any) => ({
      id: String(r.id),
      assetId: r.asset_id == null ? null : Number(r.asset_id),
      saleDate: iso(r.sale_date),
      voucherNo: r.voucher_no == null ? null : String(r.voucher_no),
      remarks: r.remarks ?? null,
    }))

    let sections = buildProforma10(units, disposals, from, to, categoryId)
    // A chosen category with nothing to show still prints its (empty) register
    if (categoryId != null && sections.length === 0) {
      const name = categories.find((c) => c.id === categoryId)?.name ?? ""
      sections = [{
        categoryId, categoryName: name, rows: [],
        summary: { purchaseQty: 0, purchaseAmount: 0, disposalQty: 0, disposalAmount: 0, openingQty: 0, openingAmount: 0, closingQty: 0, closingAmount: 0 },
      }]
    }

    return NextResponse.json({
      success: true,
      from,
      to,
      bankName: branch?.bank_name ?? "",
      branchName: branch?.branch_name ?? "",
      generatedBy: String(user?.username || user?.full_name || "").trim(),
      categories: sections,
    })
  } catch (error) {
    console.error("[reports/fixed-assets/proforma-10]", error)
    return NextResponse.json({ error: "Failed to load the Proforma 10 register" }, { status: 500 })
  }
}
