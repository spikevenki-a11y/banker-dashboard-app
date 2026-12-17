import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { DAY_BOOK_CASH_GL, DAY_BOOK_PASSED, LEDGER_CATEGORIES, SUBHEAD_CATEGORIES, dayBookLinesQuery, groupDayBookLines } from "@/lib/reports/day-book"
import type { DayBookLine, DayBookSection } from "@/lib/print/day-book"

/**
 * GET /api/reports/day-book?date=YYYY-MM-DD
 *
 * Data for the printed Day Book (Receipt / Payment × Cash / Transfer).
 *
 * Rules
 *  - Passed vouchers only (same statuses as the on-screen Day Book).
 *  - Cash or Transfer comes from gl_batches.voucher_type.
 *  - The cash account's own lines are not listed; they become the
 *    Opening / Closing balance instead.
 *  - Credit to an account = Receipt, Debit = Payment.
 *  - Lines are grouped Category → Scheme (see lib/reports/day-book.ts):
 *    Loans, Savings, Deposits — one group per scheme (names from the scheme masters);
 *    Borrowings, Investments — one group per subhead (the account's head, named from the
 *       Chart of Accounts);
 *    Sundry Debtors, Sundry Creditors — one group per ledger posted to (named from the
 *       Chart of Accounts), each line naming its sundry account; lines without a scheme / subhead / account under "Others / Unmapped";
 *    Other Transactions — member lines (e.g. shares) under the posted GL, other
 *       lines under their Parent Head (e.g. "Other Incomes"), as before.
 *  - Member lines show "Mem. No + Name"; other lines show the GL account name.
 */

const CASH_GL = DAY_BOOK_CASH_GL
const PASSED = DAY_BOOK_PASSED

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const date = new URL(req.url).searchParams.get("date") || ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Please select a valid date" }, { status: 400 })
  }

  try {
    const branchId = session.branch

    const lineQuery = dayBookLinesQuery(branchId, date, { excludeGl: CASH_GL })
    const [{ rows: lines }, { rows: [open] }, { rows: [branch] }] = await Promise.all([
      pool.query(lineQuery.text, lineQuery.values),
      pool.query(
        `SELECT COALESCE(SUM(gbl.debit_amount - gbl.credit_amount), 0)::float8 AS opening
           FROM gl_batch_lines gbl
           JOIN gl_batches gb ON gb.branch_id = gbl.branch_id AND gb.batch_id = gbl.batch_id
          WHERE gbl.branch_id = $1
            AND gbl.accountcode = $2
            AND gb.business_date::date < $3::date
            AND UPPER(TRIM(gb.status)) = ANY($4::text[])`,
        [branchId, CASH_GL, date, PASSED]
      ),
      pool.query(
        `SELECT bank_name, branch_name, to_jsonb(bp) ->> 'region_office' AS region_office
           FROM branchparameters bp WHERE branch_id = $1`,
        [branchId]
      ),
    ])

    // ── Category → Scheme groups; each line split into Receipt/Payment × Cash/Transfer ──
    const toLine = (r: any): DayBookLine => {
      const isCash = r.voucher_type === "CASH"
      const cr = Number(r.credit_amount || 0)
      const dr = Number(r.debit_amount || 0)
      const hasMember = r.membership_no != null
      const isScheme = r.category !== "OTHER"
      const isSubhead = (SUBHEAD_CATEGORIES as string[]).includes(r.category)
      const isLedger = (LEDGER_CATEGORIES as string[]).includes(r.category)
      const postedElsewhere = String(r.accountcode) !== String(r.scheme_id ?? "")
      return {
        voucherNo: r.voucher_no,
        accountNo: Number(r.ref_account_id) ? String(r.ref_account_id) : "",
        particulars: hasMember
          ? [r.membership_no, r.member_name].filter(Boolean).join(" ")
          : isLedger
            // the ledger is the group heading; the line names the individual sundry account
            ? r.sundry_name || r.narration || r.accountname || ""
          : isSubhead
            ? r.ref_description || r.narration || r.accountname || ""
            : r.accountname || r.narration || "",
        // Under a scheme / subhead, principal and interest lines sit together: name the posted GL
        // (a subhead line posted to the subhead itself needs no second name)
        head:
          (isScheme && hasMember) || (isSubhead && postedElsewhere) ? r.accountname || undefined : undefined,
        receiptCash: isCash ? cr : 0,
        receiptTransfer: isCash ? 0 : cr,
        paymentCash: isCash ? dr : 0,
        paymentTransfer: isCash ? 0 : dr,
      }
    }

    const sections: DayBookSection[] = groupDayBookLines(lines).map((s) => ({
      key: s.key,
      title: s.title,
      groups: s.groups.map((g) => ({ code: g.code, name: g.name, lines: g.rows.map(toLine) })),
    }))
    const allLines = sections.flatMap((s) => s.groups.flatMap((g) => g.lines))

    const openingBalance = Number(open?.opening || 0)
    const receiptCash = allLines.reduce((a, l) => a + l.receiptCash, 0)
    const paymentCash = allLines.reduce((a, l) => a + l.paymentCash, 0)

    // "Generated By" on the printed footer: the logged-in user's name (never their id)
    let generatedBy = String(session.fullName ?? "").trim()
    if (!generatedBy) {
      const { rows: u } = await pool.query(`SELECT full_name FROM users WHERE id = $1`, [session.userId])
      generatedBy = String(u[0]?.full_name ?? "").trim()
    }

    return NextResponse.json({
      date,
      bankName: branch?.bank_name ?? "",
      branchName: branch?.branch_name ?? "",
      regionOffice: branch?.region_office ?? "",
      generatedBy,
      sections,
      openingBalance,
      closingBalance: openingBalance + receiptCash - paymentCash,
    })
  } catch (err: any) {
    console.error("Day book print error:", err)
    return NextResponse.json({ error: err.message || "Failed to load day book" }, { status: 500 })
  }
}
