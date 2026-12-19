import "server-only"
import { add, sub, toPaise, ZERO_PAISE, type Paise } from "@/lib/money"
import { PASSED_STATUSES } from "@/lib/porting/ledger-balances"

// Cash position for one branch and business date, as shown in the Day End
// Cash Flow Summary.
//
// Conventions are the ones the ledger, Day Book and Cash Book already use:
//   • Cash accounts:  the "Cash In Hand" account(s) in the branch's chart of accounts
//                     and their child accounts (same lookup as the dashboard header)
//   • Transactions:   gl_batch_lines joined to gl_batches on (branch_id, batch_id)
//   • Date:           gl_batches.business_date (the voucher's business date)
//   • Counted:        passed vouchers only (COMPLETED / APPROVED / PASSED / POSTED);
//                     PENDING, REJECTED, CANCELLED and drafts are ignored
//   • Sign:           balance = debit − credit (Dr Cash = receipt, Cr Cash = payment)
//
// Opening = closing balance of the cash accounts at the end of the previous day:
//   per cash account, the latest day_end_balances row dated before `date` (a ported
//   opening or a rebuilt ledger balance) plus every passed movement after that row's
//   date and before `date`. With no stored row, all passed movements before `date`.
//   This is the same carry-forward Update Ledger Balances uses, so a missing
//   day_end_balances row for yesterday never means a zero opening.
//
// Receipts / Payments = Dr / Cr to the cash accounts on CASH vouchers dated `date`
// (transfer vouchers are not cash flows).
//
// Closing = Opening + Receipts − Payments.

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }

export type CashAccount = { code: number; name: string; balance: Paise }

export async function getCashAccounts(client: Queryable, branchId: string | number): Promise<CashAccount[]> {
  const { rows } = await client.query(
    `WITH cash_root AS (
       SELECT accountcode
         FROM chart_of_accounts
        WHERE branch_id = $1
          AND accountname ILIKE '%Cash In Hand%'
     )
     SELECT c.accountcode, c.accountname, c.accountbalance
       FROM chart_of_accounts c
      WHERE c.branch_id = $1
        AND (
          c.accountcode IN (SELECT accountcode FROM cash_root)
          OR c.parentaccountcode IN (SELECT accountcode FROM cash_root)
        )
      ORDER BY c.accountcode`,
    [branchId]
  )
  return rows.map((r: any) => ({
    code: Number(r.accountcode),
    name: r.accountname,
    balance: toPaise(r.accountbalance),
  }))
}

export type CashPosition = {
  opening: Paise
  receipts: Paise
  payments: Paise
  closing: Paise
}

export async function getCashPosition(
  client: Queryable,
  branchId: string | number,
  cashCodes: number[],
  date: string
): Promise<CashPosition> {
  if (cashCodes.length === 0) {
    return { opening: ZERO_PAISE, receipts: ZERO_PAISE, payments: ZERO_PAISE, closing: ZERO_PAISE }
  }

  const [openingRes, flowRes] = await Promise.all([
    client.query(
      `WITH anchor AS (
         SELECT DISTINCT ON (accountcode) accountcode, business_date, closing_balance
           FROM day_end_balances
          WHERE branch_id   = $1
            AND accountcode = ANY($2::bigint[])
            AND business_date < $3::date
          ORDER BY accountcode, business_date DESC
       ),
       movement AS (
         SELECT COALESCE(SUM(COALESCE(gbl.debit_amount, 0) - COALESCE(gbl.credit_amount, 0)), 0) AS net
           FROM gl_batch_lines gbl
           JOIN gl_batches gb
             ON gb.branch_id = gbl.branch_id AND gb.batch_id = gbl.batch_id
           LEFT JOIN anchor a
             ON a.accountcode = gbl.accountcode
          WHERE gbl.branch_id   = $1
            AND gbl.accountcode = ANY($2::bigint[])
            AND UPPER(TRIM(gb.status)) = ANY($4::text[])
            AND gb.business_date::date < $3::date
            AND (a.business_date IS NULL OR gb.business_date::date > a.business_date)
       )
       SELECT (SELECT COALESCE(SUM(closing_balance), 0) FROM anchor) + (SELECT net FROM movement) AS opening`,
      [branchId, cashCodes, date, PASSED_STATUSES]
    ),
    client.query(
      `SELECT COALESCE(SUM(gbl.debit_amount),  0) AS receipts,
              COALESCE(SUM(gbl.credit_amount), 0) AS payments
         FROM gl_batch_lines gbl
         JOIN gl_batches gb
           ON gb.branch_id = gbl.branch_id AND gb.batch_id = gbl.batch_id
        WHERE gbl.branch_id   = $1
          AND gbl.accountcode = ANY($2::bigint[])
          AND UPPER(TRIM(gb.status))       = ANY($4::text[])
          AND UPPER(TRIM(gb.voucher_type)) = 'CASH'
          AND gb.business_date::date = $3::date`,
      [branchId, cashCodes, date, PASSED_STATUSES]
    ),
  ])

  const opening = toPaise(openingRes.rows[0]?.opening)
  const receipts = toPaise(flowRes.rows[0]?.receipts)
  const payments = toPaise(flowRes.rows[0]?.payments)
  return { opening, receipts, payments, closing: sub(add(opening, receipts), payments) }
}
