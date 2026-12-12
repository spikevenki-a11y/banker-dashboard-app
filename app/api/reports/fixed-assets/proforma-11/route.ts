import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { buildProforma11, type P11Depreciation, type P11Disposal, type P11Unit } from "@/lib/reports/proforma-11"

/**
 * GET /api/reports/fixed-assets/proforma-11?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Depreciation Chart (Proforma 11) for the signed-in user's branch (the same branch rule as
 * every other report). Read-only: the chart is built by lib/reports/proforma-11.ts from the
 * Fixed Assets module's own records — asset units, their depreciation configuration, the
 * depreciation posted by Fixed Assets › Depreciation, and sales / write-offs.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)

const iso = (d: unknown): string => {
  if (!d) return ""
  if (d instanceof Date) {
    const p = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }
  return String(d).slice(0, 10)
}

const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch

  const sp = req.nextUrl.searchParams
  const from = sp.get("from") || ""
  const to = sp.get("to") || ""
  if (!validDate(from) || !validDate(to)) {
    return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
  }
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })

  try {
    const [{ rows: unitRows }, { rows: depRows }, { rows: saleRows }, { rows: [branch] }, { rows: [user] }] = await Promise.all([
      // Every asset unit of the branch bought up to the To date, with its category and its
      // depreciation rate (asset_depreciation_master has no unique key: the latest per serial)
      pool.query(
        `SELECT aid.id, aid.asset_id, aid.serial_number, aid.status, aid.category_id, aid.asset_name,
                aid.purchase_date, aid.purchase_value, ac.category_name, adm.depreciation_rate
           FROM asset_items_details aid
           LEFT JOIN LATERAL (
             SELECT category_name FROM asset_categories c
              WHERE c.category_id = aid.category_id
              ORDER BY c.created_at LIMIT 1
           ) ac ON true
           LEFT JOIN LATERAL (
             SELECT depreciation_rate FROM asset_depreciation_master m
              WHERE m.branch_id = aid.branch_id AND m.serial_number = aid.serial_number
              ORDER BY m.created_at DESC LIMIT 1
           ) adm ON true
          WHERE aid.branch_id = $1
            AND aid.purchase_date <= $2::date`,
        [branchId, to]
      ),
      // Depreciation posted up to the To date (earlier postings make the opening accumulation)
      pool.query(
        `SELECT id, asset_id, depreciation_date, depreciation_amount, book_value
           FROM asset_depreciation_details
          WHERE branch_id = $1 AND depreciation_date <= $2::date`,
        [branchId, to]
      ),
      // Sales and write-offs up to the To date (earlier ones take the unit out of the chart)
      pool.query(
        `SELECT id, asset_id, sale_date, voucher_no, remarks
           FROM asset_sales_details
          WHERE branch_id = $1 AND sale_date <= $2::date`,
        [branchId, to]
      ),
      pool.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      pool.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const units: P11Unit[] = unitRows.map((r: any) => ({
      id: String(r.id),
      assetId: numOrNull(r.asset_id),
      serialNumber: r.serial_number ?? null,
      status: r.status ?? null,
      categoryId: numOrNull(r.category_id),
      categoryName: r.category_name ?? null,
      assetName: String(r.asset_name ?? "").trim(),
      purchaseDate: iso(r.purchase_date),
      cost: Number(r.purchase_value ?? 0),
      rate: numOrNull(r.depreciation_rate),
    }))
    const depreciation: P11Depreciation[] = depRows.map((r: any) => ({
      id: String(r.id),
      assetId: numOrNull(r.asset_id),
      date: iso(r.depreciation_date),
      amount: Number(r.depreciation_amount ?? 0),
      bookValue: numOrNull(r.book_value),
    }))
    const disposals: P11Disposal[] = saleRows.map((r: any) => ({
      id: String(r.id),
      assetId: numOrNull(r.asset_id),
      saleDate: iso(r.sale_date),
      voucherNo: r.voucher_no == null ? null : String(r.voucher_no),
      remarks: r.remarks ?? null,
    }))

    const report = buildProforma11(units, depreciation, disposals, from, to)

    return NextResponse.json({
      success: true,
      from,
      to,
      // The society the chart is for: the branch master's name (as on every printed register)
      societyName: String(branch?.branch_name || branch?.bank_name || "").trim(),
      generatedBy: String(user?.username || user?.full_name || "").trim(),
      ...report,
    })
  } catch (error) {
    console.error("[reports/fixed-assets/proforma-11]", error)
    return NextResponse.json({ error: "Failed to load the Depreciation Chart" }, { status: 500 })
  }
}
