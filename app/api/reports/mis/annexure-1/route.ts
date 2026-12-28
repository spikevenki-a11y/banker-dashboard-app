import { NextRequest, NextResponse } from "next/server"
import pool from "@/lib/connection/db"
import { getSession } from "@/lib/auth/session"
import { toPaise } from "@/lib/money"
import { duesFor, loadLoanContexts } from "@/lib/loan-dues-context"
import type { DuesScheduleRow } from "@/lib/loan-collection-dues"
import { buildAnnexure1, loanBalances, type A1LedgerRow, type A1Member } from "@/lib/reports/mis-annexure-1"

/**
 * GET /api/reports/mis/annexure-1?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * MIS Annexure I (Coverage of Membership) of the signed-in user's branch (session.branch, as every
 * other report). Read-only. What is counted and how: see lib/reports/mis-annexure-1.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
const str = (v: unknown) => (v == null ? "" : String(v).trim())
const CHUNK = 1000

type MemberRow = {
  membership_no: string
  join_date: string | null
  close_date: string | null
  status: string | null
  gender: string | null
  caste_category: string | null
  religion: string | null
}
type LedgerRow = {
  loan_no: string
  membership_no: string | null
  date: string
  transaction_type: string
  debit_amount: string | null
  credit_principal_amount: string | null
  voucher_status: string | null
}

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const branchId = session.branch
  const sp = req.nextUrl.searchParams

  const from = sp.get("from") || ""
  const to = sp.get("to") || ""
  if (!validDate(from) || !validDate(to)) return NextResponse.json({ error: "Please select a valid From Date and To Date" }, { status: 400 })
  if (to < from) return NextResponse.json({ error: "To Date must be on or after From Date" }, { status: 400 })

  const client = await pool.connect()
  try {
    await client.query("BEGIN READ ONLY")
    await client.query("SET LOCAL statement_timeout = '60s'")

    const [members, ledger, branch, user] = await Promise.all([
      // Every membership of the branch with the member's recorded gender, caste category and religion
      client.query<MemberRow>(
        `SELECT m.membership_no::text AS membership_no, TO_CHAR(m.join_date, 'YYYY-MM-DD') AS join_date,
                TO_CHAR(m.close_date, 'YYYY-MM-DD') AS close_date, m.status,
                c.gender, c.caste_category, c.religion
           FROM memberships m
           LEFT JOIN LATERAL (
             SELECT c.gender, c.caste_category, c.religion FROM customers c
              WHERE TRIM(c.customer_code) = TRIM(m.customer_code)
              ORDER BY (c.branch_id = m.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
           ) c ON true
          WHERE m.branch_id = $1::bigint`,
        [branchId]
      ),
      // Loan ledger rows up to the To Date with the status of their voucher (Loan Disbursement and
      // Loan Collection open it in gl_batches: same branch, business date and voucher number) and
      // the member on the loan application
      client.query<LedgerRow>(
        `SELECT t.loan_account_no::text AS loan_no, TRIM(la.membership_no::text) AS membership_no,
                TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date, t.transaction_type,
                t.debit_amount, t.credit_principal_amount, g.status AS voucher_status
           FROM loan_transaction_details t
           JOIN loan_applications la ON la.branch_id = t.branch_id AND la.loan_application_id::text = t.loan_account_no::text
           LEFT JOIN LATERAL (
             SELECT b.status FROM gl_batches b
              WHERE b.branch_id = t.branch_id AND b.business_date = t.transaction_date AND b.voucher_id = t.voucher_no
              ORDER BY (b.status = 'COMPLETED') DESC, b.batch_id DESC LIMIT 1
           ) g ON true
          WHERE t.branch_id = $1::bigint AND t.transaction_date <= $2::date
            AND t.transaction_type IN ('DISBURSEMENT', 'REPAYMENT')`,
        [branchId, to]
      ),
      client.query(`SELECT bank_name, branch_name FROM branchparameters WHERE branch_id = $1`, [branchId]),
      client.query(`SELECT username, full_name FROM users WHERE id = $1`, [session.userId]),
    ])

    const memberRows: A1Member[] = members.rows.map((r) => ({
      membershipNo: str(r.membership_no),
      joinDate: r.join_date ?? null,
      closeDate: r.close_date ?? null,
      status: r.status ?? null,
      gender: r.gender ?? null,
      casteCategory: r.caste_category ?? null,
      religion: r.religion ?? null,
    }))
    const ledgerRows: A1LedgerRow[] = ledger.rows.map((r) => {
      const type = str(r.transaction_type).toUpperCase()
      return {
        loanNo: str(r.loan_no),
        membershipNo: r.membership_no ? str(r.membership_no) : null,
        date: r.date,
        debit: type === "DISBURSEMENT" ? toPaise(r.debit_amount) : 0,
        principal: type === "REPAYMENT" ? toPaise(r.credit_principal_amount) : 0,
        voucherStatus: r.voucher_status ?? null,
      }
    })

    // Defaulters: loans outstanding at the end of the To Date with an instalment overdue on it,
    // by the Loan Collection dues calculation
    const outstanding = [...loanBalances(ledgerRows, { upTo: to })].filter(([, bal]) => bal > 0).map(([n]) => n)
    const defaulterLoans = new Set<string>()
    let unchecked = 0
    for (let i = 0; i < outstanding.length; i += CHUNK) {
      const chunk = outstanding.slice(i, i + CHUNK)
      const contexts = await loadLoanContexts(client, chunk, String(branchId))
      unchecked += chunk.filter((n) => !contexts.has(n)).length
      const wanted = chunk.filter((n) => contexts.has(n))
      if (!wanted.length) continue
      const { rows } = await client.query(
        `SELECT * FROM loan_repayment_schedule_details WHERE loan_account_no = ANY($1::text[]) ORDER BY loan_account_no, installment_no`,
        [wanted]
      )
      const byLoan = new Map<string, DuesScheduleRow[]>()
      for (const r of rows) {
        const k = String(r.loan_account_no)
        if (!byLoan.has(k)) byLoan.set(k, [])
        byLoan.get(k)!.push(r)
      }
      for (const n of wanted) {
        const t = duesFor(byLoan.get(n) ?? [], contexts.get(n)!, to).totals
        if (t.principal_overdue > 0 || t.interest_overdue > 0) defaulterLoans.add(n)
      }
    }
    await client.query("COMMIT")

    const report = buildAnnexure1({ from, to, members: memberRows, ledger: ledgerRows, defaulterLoans })
    if (unchecked) {
      report.notes.push(`${unchecked} outstanding loan(s) could not be checked for overdue instalments (loan scheme settings missing) and are not counted as defaulters.`)
    }
    if (session.businessDate && to < String(session.businessDate).slice(0, 10)) {
      report.notes.push(
        "Defaulters are worked out from the repayment schedules as they stand now: an instalment overdue on the To Date but paid after it is not counted."
      )
    }

    return NextResponse.json({
      success: true,
      from,
      to,
      societyName: str(branch.rows[0]?.branch_name || branch.rows[0]?.bank_name),
      generatedBy: str(user.rows[0]?.username || user.rows[0]?.full_name),
      report,
    })
  } catch (error) {
    try { await client.query("ROLLBACK") } catch { /* ignore */ }
    console.error("[reports/mis/annexure-1]", error)
    return NextResponse.json({ error: "Failed to load MIS Annexure I" }, { status: 500 })
  } finally {
    client.release()
  }
}
