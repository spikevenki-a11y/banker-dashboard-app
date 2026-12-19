/**
 * Accounts Opened and Closed Register (Proforma 23) — where each module's accounts and their
 * opening / closure dates come from. Read-only; every query is limited to one branch ($1).
 *
 * Every module's query returns the same columns (see SourceRow) and the calculation is shared
 * (accounts-register.ts). Only dates the application records are used:
 *
 *   Membership    memberships: join_date opens; close_date closes (written by Member Closure
 *                 with the business date, status CLOSED). Type: membership class (A / B).
 *                 Remarks: the closure reason; initials: the officer who closed it.
 *   Savings       savings_accounts: opening_date opens; account_closed_date closes (written with
 *                 the CLOSURE transaction's date when the closure is completed, status CLOSED).
 *                 Type: savings scheme. Remarks: the reason in the CLOSURE narration;
 *                 initials: the officer who entered the closure.
 *   Term Deposit  deposit_account (FD / RD): accountopendate opens; accountclosedate closes
 *                 (written by FAS approval of the CLOSURE voucher with its date; status 3, or
 *                 9 Closed / 10 Premature Closure). Pending (0, initial deposit not yet
 *                 verified) and Rejected (11) applications never became accounts and are left
 *                 out. Type: deposit scheme. Initials: who opened it / entered the closure.
 *   Loans         loan_applications with the loan ledger (loan_transaction_details): the first
 *                 DISBURSEMENT opens the loan account; a loan is closed (status CLOSED) by the
 *                 repayment that settles its last instalment, in the same database transaction,
 *                 so its latest REPAYMENT date is the closure date. Applications never disbursed
 *                 are not accounts. Type: loan scheme. Initials: the officer who approved the
 *                 disbursement / closing repayment voucher.
 *   Locker        locker_deposits: opening_date opens; the locker's RELEASED entry in
 *                 locker_assignment_history (written when the locker account is closed or the
 *                 locker broken open) gives the closure date, status CLOSED. Type: locker type.
 *                 Initials: the officer who released the locker.
 *
 * Branch transfers: the application has no transfer workflow and keeps no transfer history,
 * so column 5 can only show closures; no transfer is ever inferred.
 */
import { initialsOf } from "./proforma-1"
import { memberClosureReasonLabel } from "@/lib/member-closure-shared"
import { REGISTER_MODULES, remarkText, type RegisterAccount, type RegisterModule } from "./accounts-register"
import { loanTxnNotRejectedSql } from "@/lib/loan-transaction-status"

export type SourceRow = {
  account_no: string
  membership_no: string | null
  type_key: string | null
  type_name: string | null
  open_date: string | null
  closed: boolean
  close_date: string | null
  close_remark: string | null
  open_user_name: string | null
  open_username: string | null
  close_user_name: string | null
  close_username: string | null
}

const D = (expr: string) => `TO_CHAR(${expr}, 'YYYY-MM-DD')`

/** The officer who approved a GL voucher (gl_batches.checker_id) — the register's Initials. */
const checkerOf = (alias: string, where: string) => `LEFT JOIN LATERAL (
    SELECT u.full_name, u.username FROM gl_batches g JOIN users u ON u.id::text = g.checker_id::text
     WHERE ${where} LIMIT 1
  ) ${alias} ON true`

export const SOURCE_SQL: Record<RegisterModule, string> = {
  membership: `
SELECT m.membership_no::text AS account_no, m.membership_no::text AS membership_no,
       NULLIF(TRIM(m.membership_class), '') AS type_key, NULL::text AS type_name,
       ${D("m.join_date")} AS open_date,
       UPPER(TRIM(COALESCE(m.status, ''))) = 'CLOSED' AS closed,
       ${D("m.close_date")} AS close_date, m.closure_reason AS close_remark,
       NULL::text AS open_user_name, NULL::text AS open_username,
       COALESCE(cu.full_name, m.closed_by_name) AS close_user_name, cu.username AS close_username
  FROM memberships m
  LEFT JOIN users cu ON cu.id::text = m.closed_by
 WHERE m.branch_id = $1::bigint`,

  savings: `
SELECT sa.account_number::text AS account_no, sa.membership_no::text AS membership_no,
       sa.scheme_id::text AS type_key, sch.scheme_name AS type_name,
       ${D("sa.opening_date")} AS open_date,
       UPPER(TRIM(COALESCE(sa.account_status, ''))) = 'CLOSED' AS closed,
       ${D("sa.account_closed_date")} AS close_date, cl.narration AS close_remark,
       NULL::text AS open_user_name, NULL::text AS open_username,
       cu.full_name AS close_user_name, cu.username AS close_username
  FROM savings_accounts sa
  LEFT JOIN LATERAL (
    SELECT s.scheme_name FROM savings_schemes s WHERE s.scheme_id = sa.scheme_id
     ORDER BY (s.branch_id = sa.branch_id) DESC LIMIT 1
  ) sch ON true
  LEFT JOIN LATERAL (
    SELECT st.narration, st.created_by FROM savings_transactions st
     WHERE st.branch_id = sa.branch_id AND st.account_number = sa.account_number
       AND st.transaction_type = 'CLOSURE' AND st.status = 'COMPLETED'
     ORDER BY st.transaction_date DESC, st.created_at DESC LIMIT 1
  ) cl ON UPPER(TRIM(COALESCE(sa.account_status, ''))) = 'CLOSED'
  LEFT JOIN users cu ON cu.id::text = cl.created_by::text
 WHERE sa.branch_id = $1::bigint`,

  "term-deposit": `
SELECT da.accountnumber::text AS account_no, da.membership_no::text AS membership_no,
       da.schemeid::text AS type_key, sch.scheme_name AS type_name,
       ${D("da.accountopendate")} AS open_date,
       da.accountstatus IN (3, 9, 10) AS closed,
       ${D("da.accountclosedate")} AS close_date,
       CASE WHEN da.accountstatus = 10 THEN 'Premature Closure' END AS close_remark,
       ou.full_name AS open_user_name, ou.username AS open_username,
       cu.full_name AS close_user_name, cu.username AS close_username
  FROM deposit_account da
  LEFT JOIN LATERAL (
    SELECT s.scheme_name FROM deposit_schemes s WHERE s.scheme_id::numeric = da.schemeid
     ORDER BY (s.branch_id = da.branch_id) DESC LIMIT 1
  ) sch ON true
  LEFT JOIN users ou ON ou.id::text = da.createdby::text
  LEFT JOIN LATERAL (
    SELECT t.created_by FROM deposit_transactions t
     WHERE t.branch_id = da.branch_id AND t.accountnumber = da.accountnumber
       AND t.transaction_type = 'CLOSURE' AND t.status = 'COMPLETED'
     ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT 1
  ) cl ON da.accountstatus IN (3, 9, 10)
  LEFT JOIN users cu ON cu.id::text = cl.created_by::text
 WHERE da.branch_id = $1::bigint AND da.accountstatus NOT IN (0, 11)`,

  loans: `
SELECT la.loan_application_id::text AS account_no, la.membership_no::text AS membership_no,
       la.scheme_id::text AS type_key, sch.scheme_name AS type_name,
       ${D("op.transaction_date")} AS open_date,
       UPPER(TRIM(COALESCE(la.application_status, ''))) = 'CLOSED' AS closed,
       ${D("cl.transaction_date")} AS close_date, NULL::text AS close_remark,
       ou.full_name AS open_user_name, ou.username AS open_username,
       cu.full_name AS close_user_name, cu.username AS close_username
  FROM loan_applications la
  LEFT JOIN LATERAL (
    SELECT s.scheme_name FROM loan_schemes s WHERE s.scheme_id = la.scheme_id
     ORDER BY (s.branch_id = la.branch_id) DESC LIMIT 1
  ) sch ON true
  LEFT JOIN LATERAL (
    SELECT t.transaction_date, t.voucher_no FROM loan_transaction_details t
     WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text
       AND t.transaction_type = 'DISBURSEMENT'
     ORDER BY t.transaction_date, t.created_at LIMIT 1
  ) op ON true
  LEFT JOIN LATERAL (
    SELECT t.transaction_date, t.voucher_no FROM loan_transaction_details t
     WHERE t.branch_id = la.branch_id AND t.loan_account_no = la.loan_application_id::text
       AND t.transaction_type = 'REPAYMENT' AND ${loanTxnNotRejectedSql("t")}
     ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT 1
  ) cl ON UPPER(TRIM(COALESCE(la.application_status, ''))) = 'CLOSED'
  ${checkerOf("ou", "g.branch_id = la.branch_id AND g.business_date = op.transaction_date AND g.voucher_id = op.voucher_no")}
  ${checkerOf("cu", "g.branch_id = la.branch_id AND g.business_date = cl.transaction_date AND g.voucher_id = cl.voucher_no")}
 WHERE la.branch_id = $1::bigint
   AND (op.transaction_date IS NOT NULL OR UPPER(TRIM(COALESCE(la.application_status, ''))) IN ('ACTIVE', 'OVERDUE', 'CLOSED'))`,

  locker: `
SELECT ld.account_number::text AS account_no, ld.membership_no::text AS membership_no,
       l.locker_type_id::text AS type_key, lt.type_name AS type_name,
       ${D("ld.opening_date")} AS open_date,
       UPPER(TRIM(COALESCE(ld.status, ''))) = 'CLOSED' AS closed,
       ${D("h.released_date")} AS close_date, NULL::text AS close_remark,
       NULL::text AS open_user_name, NULL::text AS open_username,
       cu.full_name AS close_user_name, cu.username AS close_username
  FROM locker_deposits ld
  LEFT JOIN lockers l ON l.id = ld.locker_id
  LEFT JOIN LATERAL (
    SELECT t.type_name FROM locker_types t WHERE t.locker_type_id = l.locker_type_id
     ORDER BY (t.branch_id = ld.branch_id) DESC LIMIT 1
  ) lt ON true
  LEFT JOIN LATERAL (
    SELECT x.released_date, x.performed_by FROM locker_assignment_history x
     WHERE x.locker_id = ld.locker_id AND x.membership_no::text = ld.membership_no::text
       AND x.action = 'RELEASED' AND x.released_date >= ld.opening_date
     ORDER BY x.released_date, x.created_at LIMIT 1
  ) h ON UPPER(TRIM(COALESCE(ld.status, ''))) = 'CLOSED'
  LEFT JOIN users cu ON cu.id::text = h.performed_by::text
 WHERE ld.branch_id = $1::bigint`,
}

/** Names of the account holders (the member's customer record), for the given membership numbers. */
export const HOLDER_NAMES_SQL = `
SELECT m.membership_no::text AS membership_no, c.full_name
  FROM memberships m
  LEFT JOIN LATERAL (
    SELECT c.full_name FROM customers c WHERE c.customer_code = m.customer_code
     ORDER BY (c.branch_id = m.branch_id) DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
  ) c ON true
 WHERE m.branch_id = $1::bigint AND m.membership_no::text = ANY($2::text[])`

const str = (v: unknown) => (v == null ? "" : String(v).trim())

/** "Savings Account Closure - Request of the member" → "Request of the member". */
function closeRemarkOf(module: RegisterModule, raw: unknown): string {
  const t = str(raw)
  if (module === "savings") return t.replace(/^Savings Account Closure\s*-\s*/i, "")
  // Member Closure stores a reason code (RELOCATION, MEMBER_REQUEST …): print its label
  if (module === "membership") return remarkText(memberClosureReasonLabel(t))
  return remarkText(t)
}

function typeNameOf(module: RegisterModule, r: SourceRow): string {
  const key = str(r.type_key)
  const name = str(r.type_name)
  if (module === "membership") return key ? `${key} Class` : "Class not recorded"
  if (name) return name
  return key ? `${REGISTER_MODULES[module].typeLabel} ${key}` : `${REGISTER_MODULES[module].typeLabel} not recorded`
}

/** One query row as a RegisterAccount (holder name filled in later). */
export function toRegisterAccount(module: RegisterModule, r: SourceRow): RegisterAccount & { membershipNo: string } {
  return {
    accountNo: str(r.account_no),
    membershipNo: str(r.membership_no),
    holderName: "",
    typeKey: str(r.type_key),
    typeName: typeNameOf(module, r),
    openDate: r.open_date || null,
    closed: !!r.closed,
    closeDate: r.close_date || null,
    closeRemark: closeRemarkOf(module, r.close_remark),
    openInitials: initialsOf(r.open_user_name, r.open_username),
    closeInitials: initialsOf(r.close_user_name, r.close_username),
  }
}

export type QueryFn = (sql: string, params: unknown[]) => Promise<{ rows: any[] }>

/**
 * A module's accounts for one branch, with holder names for the accounts that appear on the
 * register for the period (events or exceptions) — not the whole book.
 */
export async function loadRegisterAccounts(
  query: QueryFn,
  module: RegisterModule,
  branchId: string | number,
  from: string,
  to: string,
): Promise<RegisterAccount[]> {
  const { rows } = await query(SOURCE_SQL[module], [branchId])
  const accounts = (rows as SourceRow[]).map((r) => toRegisterAccount(module, r))

  const shown = (a: (typeof accounts)[number]) =>
    !a.openDate || (a.closed && !a.closeDate) || (a.openDate >= from && a.openDate <= to) ||
    (a.closed && !!a.closeDate && a.closeDate >= from && a.closeDate <= to) || (a.closeDate !== null && a.closed && a.closeDate < a.openDate)
  const wanted = [...new Set(accounts.filter(shown).map((a) => a.membershipNo).filter(Boolean))]
  if (wanted.length) {
    const names = await query(HOLDER_NAMES_SQL, [branchId, wanted])
    const nameOf = new Map((names.rows as any[]).map((n) => [String(n.membership_no), str(n.full_name)]))
    for (const a of accounts) a.holderName = nameOf.get(a.membershipNo) ?? ""
  }
  // Duplicate account numbers are reported by the calculation, so they are kept here
  return accounts.map(({ membershipNo: _m, ...a }) => a)
}
