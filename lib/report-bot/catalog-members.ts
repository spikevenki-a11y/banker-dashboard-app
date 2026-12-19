// Members × other modules: one row per member, every module pre-aggregated per member.
//
// Each module is a GROUP BY (branch_id, membership_no) subquery joined once, so a member with
// three savings accounts is still ONE row (account numbers listed, balances summed). The joins
// are lazy (Field.joins): "active members" reads none of them, "members with savings and loan
// details" reads two. Every subquery is limited to the report's branches ($1).
//
// Member links in the schema (see SCHEMA_NOTES.md):
//   savings_accounts.membership_no  BIGINT   — open accounts = status not CLOSED
//   deposit_account.membership_no   NUMERIC  — open accounts = accountstatus 1 (ref_account_status: Active)
//   loan_applications.membership_no TEXT     — live loans = loan_outstanding > 0
//   locker_assignments.membership_no NUMERIC — status ACTIVE
//   nominee_details → savings account no, or 'DEP' || deposit account no
//   customer_kycdetails.customer_code → customers
// Borrowings and investments (bank level) belong to the society, not to members — no member link exists.
import type { Field, LazyJoin } from "./catalog-types"
import { GOLD_SCHEME, HAS_GOLD_SECURITY, KYC_JOIN } from "./person"

const PER_MEMBER = (alias: string) => `${alias}.branch_id = m.branch_id AND ${alias}.mno = m.membership_no::text`

export const MEMBER_MODULE_JOINS: LazyJoin[] = [
  {
    key: "sv",
    sql: `LEFT JOIN (
    SELECT branch_id::bigint AS branch_id, membership_no::text AS mno, COUNT(*) AS n,
           STRING_AGG(account_number::text, ', ' ORDER BY account_number) AS accts,
           SUM(COALESCE(available_balance,0)) AS bal
      FROM savings_accounts
     WHERE branch_id = ANY($1::bigint[]) AND UPPER(COALESCE(account_status,'')) <> 'CLOSED'
     GROUP BY 1, 2
  ) sv ON ${PER_MEMBER("sv")}`,
  },
  {
    key: "dp",
    sql: `LEFT JOIN (
    SELECT da.branch_id::bigint AS branch_id, da.membership_no::text AS mno, COUNT(*) AS n,
           STRING_AGG(da.accountnumber::text, ', ' ORDER BY da.accountnumber) AS accts,
           SUM(COALESCE(da.clearbalance,0)) AS bal,
           SUM(CASE WHEN UPPER(COALESCE(ds.deposit_type, da.deposittype)) LIKE 'T%' THEN COALESCE(da.clearbalance,0) ELSE 0 END) AS fd_bal,
           SUM(CASE WHEN UPPER(COALESCE(ds.deposit_type, da.deposittype)) LIKE 'R%' THEN COALESCE(da.clearbalance,0) ELSE 0 END) AS rd_bal
      FROM deposit_account da
      LEFT JOIN deposit_schemes ds ON ds.scheme_id = da.schemeid AND ds.branch_id = da.branch_id
     WHERE da.branch_id = ANY($1::bigint[]) AND da.accountstatus = 1
     GROUP BY 1, 2
  ) dp ON ${PER_MEMBER("dp")}`,
  },
  {
    key: "ln",
    sql: `LEFT JOIN (
    SELECT branch_id::bigint AS branch_id, membership_no::text AS mno, COUNT(*) AS n,
           STRING_AGG(loan_application_id::text, ', ' ORDER BY loan_application_id) AS accts,
           SUM(COALESCE(loan_outstanding,0)) AS bal,
           SUM(CASE WHEN npa_flag THEN COALESCE(loan_outstanding,0) ELSE 0 END) AS npa_bal
      FROM loan_applications
     WHERE branch_id = ANY($1::bigint[]) AND COALESCE(loan_outstanding,0) > 0
     GROUP BY 1, 2
  ) ln ON ${PER_MEMBER("ln")}`,
  },
  {
    key: "lk",
    sql: `LEFT JOIN (
    SELECT COALESCE(a.branch_id, l.branch_id)::bigint AS branch_id, a.membership_no::text AS mno, COUNT(*) AS n,
           STRING_AGG(l.locker_no::text, ', ' ORDER BY l.locker_no) AS accts,
           SUM(COALESCE(a.annual_rent,0)) AS rent
      FROM locker_assignments a
      JOIN lockers l ON l.id = a.locker_id
     WHERE COALESCE(a.branch_id, l.branch_id) = ANY($1::bigint[]) AND UPPER(a.status) = 'ACTIVE'
     GROUP BY 1, 2
  ) lk ON ${PER_MEMBER("lk")}`,
  },
  {
    key: "nm",
    sql: `LEFT JOIN (
    SELECT branch_id, mno, COUNT(*) AS n, STRING_AGG(DISTINCT TRIM(nominee_name::text), ', ') AS names
      FROM (
        SELECT sa.branch_id::bigint AS branch_id, sa.membership_no::text AS mno, nd.nominee_name
          FROM nominee_details nd
          JOIN savings_accounts sa ON sa.account_number = nd.account_number AND CAST(sa.branch_id AS VARCHAR) = nd.branch_id
         WHERE sa.branch_id = ANY($1::bigint[])
        UNION ALL
        SELECT da.branch_id::bigint, da.membership_no::text, nd.nominee_name
          FROM nominee_details nd
          JOIN deposit_account da ON nd.account_number = 'DEP' || CAST(da.accountnumber AS VARCHAR) AND CAST(da.branch_id AS VARCHAR) = nd.branch_id
         WHERE da.branch_id = ANY($1::bigint[])
      ) x
     GROUP BY 1, 2
  ) nm ON ${PER_MEMBER("nm")}`,
  },
  {
    // live gold loans per member (same gold rule as Loans → Gold Loan), with what is overdue on them
    key: "gl",
    sql: `LEFT JOIN (
    SELECT la.branch_id::bigint AS branch_id, la.membership_no::text AS mno, COUNT(*) AS n,
           STRING_AGG(la.loan_application_id::text, ', ' ORDER BY la.loan_application_id) AS accts,
           SUM(COALESCE(la.loan_outstanding,0)) AS bal,
           COUNT(*) FILTER (WHERE COALESCE(od.amt,0) > 0) AS od_n,
           SUM(COALESCE(od.amt,0)) AS od_amt
      FROM loan_applications la
      LEFT JOIN loan_schemes ls ON ls.scheme_id = la.scheme_id AND ls.branch_id = la.branch_id
      LEFT JOIN LATERAL (
        SELECT SUM(s.total_installment) AS amt FROM loan_repayment_schedule_details s
         WHERE s.loan_account_no = la.loan_application_id::text AND s.payment_status = 'OVERDUE'
      ) od ON true
     WHERE la.branch_id = ANY($1::bigint[]) AND COALESCE(la.loan_outstanding,0) > 0
       AND (${GOLD_SCHEME("ls")} OR ${HAS_GOLD_SECURITY("la")})
     GROUP BY 1, 2
  ) gl ON ${PER_MEMBER("gl")}`,
  },
  // Aadhaar / PAN (shared with every other report, see person.ts)
  KYC_JOIN,
]

const money = (key: string, sql: string, label: string, joins: string[], synonyms: string[]): Field =>
  ({ key, sql, label, type: "number", aggregate: "SUM", unit: "money", joins, synonyms })
const num = (key: string, sql: string, label: string, joins: string[], synonyms: string[]): Field =>
  ({ key, sql, label, type: "number", aggregate: "SUM", unit: "num", joins, synonyms })
const text = (key: string, sql: string, label: string, joins: string[], synonyms: string[]): Field =>
  ({ key, sql, label, type: "text", joins, synonyms })
const yesNo = (cond: string) => `CASE WHEN ${cond} THEN 'YES' ELSE 'NO' END`

const SB = "COALESCE(sv.bal,0)", DEP = "COALESCE(dp.bal,0)", LOAN = "COALESCE(ln.bal,0)", SHARE = "COALESCE(sh.share_balance,0)"

export const MEMBER_MODULE_FIELDS: Field[] = [
  // savings
  text("has_savings", yesNo("COALESCE(sv.n,0) > 0"), "Has Savings", ["sv"], []),
  num("sb_count", "COALESCE(sv.n,0)", "SB A/cs", ["sv"], ["no of savings accounts", "savings account count"]),
  text("sb_accounts", "sv.accts", "SB A/c Nos", ["sv"], ["savings account no", "savings account number", "savings account numbers", "sb account no", "sb account number"]),
  money("sb_balance", SB, "Savings Balance", ["sv"], ["savings balance", "sb balance", "savings amount", "current savings balance", "total savings", "total savings balance"]),
  // deposits
  text("has_deposit", yesNo("COALESCE(dp.n,0) > 0"), "Has Deposit", ["dp"], []),
  num("dep_count", "COALESCE(dp.n,0)", "Deposit A/cs", ["dp"], ["no of deposits", "deposit account count", "fd count"]),
  text("dep_accounts", "dp.accts", "Deposit A/c Nos", ["dp"], ["deposit account no", "deposit account number", "fd account no", "fd account number", "fd number", "fd numbers"]),
  money("dep_balance", DEP, "Deposit Balance", ["dp"], ["deposit balance", "fd balance", "fixed deposit balance", "total deposits", "total fixed deposits", "total fd", "deposit amount"]),
  money("fd_balance", "COALESCE(dp.fd_bal,0)", "FD Balance", ["dp"], ["term deposit balance", "only fd balance"]),
  money("rd_balance", "COALESCE(dp.rd_bal,0)", "RD Balance", ["dp"], ["rd balance", "recurring deposit balance"]),
  // loans
  text("has_loan", yesNo("COALESCE(ln.n,0) > 0"), "Has Loan", ["ln"], []),
  num("loan_count", "COALESCE(ln.n,0)", "Live Loans", ["ln"], ["no of loans", "loan count", "number of loans"]),
  text("loan_accounts", "ln.accts", "Loan Nos", ["ln"], ["loan account no", "loan account number", "loan account numbers", "loan numbers"]),
  money("loan_outstanding", LOAN, "Loan Outstanding", ["ln"], ["outstanding", "loan outstanding", "outstanding loan", "outstanding loan amount", "outstanding loans", "loan balance", "loan amount", "total loans", "total outstanding"]),
  money("npa_outstanding", "COALESCE(ln.npa_bal,0)", "NPA Outstanding", ["ln"], ["npa outstanding", "npa amount"]),
  // gold loans
  text("has_gold_loan", yesNo("COALESCE(gl.n,0) > 0"), "Has Gold Loan", ["gl"], []),
  num("gold_loan_count", "COALESCE(gl.n,0)", "Gold Loans", ["gl"], ["no of gold loans", "gold loan count", "number of gold loans", "no of jewel loans"]),
  text("gold_loan_accounts", "gl.accts", "Gold Loan Nos", ["gl"], ["gold loan account no", "gold loan account number", "gold loan numbers", "jewel loan numbers"]),
  money("gold_outstanding", "COALESCE(gl.bal,0)", "Gold Loan Outstanding", ["gl"], ["gold loan outstanding", "gold outstanding", "gold loan balance", "jewel loan outstanding", "jewel loan balance"]),
  text("has_overdue_gold", yesNo("COALESCE(gl.od_n,0) > 0"), "Gold Loan Overdue", ["gl"], []),
  money("gold_overdue", "COALESCE(gl.od_amt,0)", "Gold Loan Overdue Amount", ["gl"], ["gold loan overdue", "gold overdue", "jewel loan overdue"]),
  // lockers
  text("has_locker", yesNo("COALESCE(lk.n,0) > 0"), "Has Locker", ["lk"], []),
  text("locker_nos", "lk.accts", "Locker Nos", ["lk"], ["locker no", "locker number", "locker numbers"]),
  money("locker_rent", "COALESCE(lk.rent,0)", "Locker Rent", ["lk"], ["locker rent", "annual rent"]),
  // nominees
  num("nominee_count", "COALESCE(nm.n,0)", "Nominees", ["nm"], ["no of nominees", "nominee count"]),
  text("nominee_names", "nm.names", "Nominee Names", ["nm"], ["nominee name", "nominee names", "nominee"]),
  // KYC (completeness only — numbers stay masked)
  text("kyc_complete", yesNo("NULLIF(TRIM(ky.aadhaar_no),'') IS NOT NULL AND NULLIF(TRIM(ky.pan_no),'') IS NOT NULL"), "KYC Complete", ["ky"], ["kyc", "kyc status", "kyc complete"]),
  text("aadhaar_given", yesNo("NULLIF(TRIM(ky.aadhaar_no),'') IS NOT NULL"), "Aadhaar Given", ["ky"], ["aadhaar", "aadhar"]),
  text("pan_given", yesNo("NULLIF(TRIM(ky.pan_no),'') IS NOT NULL"), "PAN Given", ["ky"], ["pan"]),
  // consolidated
  money("member_deposits", `${SB} + ${DEP}`, "Savings + Deposits", ["sv", "dp"], ["savings and deposits", "total deposit and savings", "member deposits"]),
  money("total_assets", `${SB} + ${DEP} + ${SHARE}`, "Savings + Deposits + Shares", ["sv", "dp"], ["total assets", "assets", "total holdings"]),
  money("net_position", `${SB} + ${DEP} + ${SHARE} - ${LOAN}`, "Net (Assets − Loans)", ["sv", "dp", "ln"], ["net position", "net worth", "assets and liabilities", "net balance"]),
]

/** Columns each module adds to a member list ("members with savings details", "add their loans"). */
export const MEMBER_BUNDLES: { module: string; words: RegExp; columns: string[]; has: string }[] = [
  { module: "savings", words: /\b(savings?|sb)\b/, columns: ["sb_accounts", "sb_balance"], has: "has_savings" },
  { module: "deposit", words: /\b(?<!share )(fd|fds|fixed deposits?|term deposits?|deposits?|rd|recurring deposits?)\b/, columns: ["dep_accounts", "dep_balance"], has: "has_deposit" },
  // gold before loans: "members with gold loans" is about gold loans only
  { module: "gold loan", words: /\b(?:gold|jewel|நகை)(?: ?loans?| ?borrowers?)?\b/, columns: ["gold_loan_accounts", "gold_outstanding"], has: "has_gold_loan" },
  { module: "loan", words: /(?<!\b(?:gold|jewel|நகை) ?)\b(loans?|borrowers?)\b/, columns: ["loan_accounts", "loan_outstanding"], has: "has_loan" },
  { module: "locker", words: /\blockers?\b/, columns: ["locker_nos"], has: "has_locker" },
  { module: "nominee", words: /\bnominees?\b/, columns: ["nominee_names"], has: "" },
  // numbers are masked or withheld by the user's KYC access; KYC Complete is shown to everyone
  { module: "kyc", words: /\b(kyc|aadhaa?r|pan)\b/, columns: ["aadhaar", "pan", "kyc_complete"], has: "" },
  { module: "share", words: /\b(shares?|share capital|share deposits?)\b/, columns: ["share_balance"], has: "" },
]

/** Every module, for "complete financial summary" / "account summary across all modules" */
export const MEMBER_SUMMARY_COLUMNS = ["sb_balance", "dep_balance", "share_balance", "loan_outstanding", "net_position"]
