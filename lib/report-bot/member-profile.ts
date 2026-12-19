// Report Bot → one member's consolidated profile ("member no 101 details", "profile of Ravi Kumar").
//
// The queries follow Members → View Member (app/api/members/profile, /accounts, /nominees) so the
// bot shows the same figures as that screen. Every query is parameterized and limited to the
// signed-in user's branch; the caller runs them inside one READ ONLY transaction.
// Personal data follows the user's KYC access (access.ts): without it Aadhaar / PAN / ID numbers and
// the street address are "Restricted"; with it they are masked (last 4 digits, locality only).
// The profile never unmasks — full numbers come from a report with a stated purpose.
// Loans show the Loan Collection screen's interest / penal / total outstanding on the business date.
import type { PoolClient } from "pg"
import type { KycLevel } from "./catalog-types"
import { PERSON_JOIN, GOLD_SCHEME, HAS_GOLD_SECURITY, kycJoinSql } from "./person"
import { extractIds } from "./person-parse"
import { loadLoanOutstanding } from "@/lib/loan-dues-context"

export type ProfileRequest = { membershipNo?: string; name?: string; mobile?: string; aadhaar?: string; pan?: string }

export type ProfileHeader = { key: string; label: string; type: string; unit?: string }
export type ProfileSection =
  | { title: string; kind: "fields"; items: { label: string; value: string | number | null; type?: "date" | "money" }[] }
  | { title: string; kind: "table"; headers: ProfileHeader[]; rows: Record<string, unknown>[]; totals: Record<string, number>; empty: string }
export type MemberProfile = {
  membershipNo: string
  name: string
  sections: ProfileSection[]
  /** personal-data items shown (masked) — for the audit log; empty when withheld */
  kycShown?: string[]
  /** personal data withheld from this user */
  kycRestricted?: boolean
}
export type MemberMatch = { membership_no: string; member_name: string; mobile: string | null; village: string | null; status: string | null }

// words that make "member 101 …" a module report (loans of member 101) instead of a profile
const MODULE_WORDS = /\b(loans?|savings|sb|deposits?|fd|rd|pigmy|lockers?|transactions?|txns?|statement|ledger|dues?|collections?|instalments?|installments?|interest|nominees?|kyc|shares?|sureties|surety|securit(y|ies)|history|changes?)\b/
const PROFILE_CUE = /\b(details?|profile|full|complete|everything|all about|360|info|information|who is|consolidated|overview|particulars)\b/
const ALL_MODULES = /\b(full|complete|everything|all about|360|consolidated|overview|all details|all particulars)\b/
const NOT_A_NAME = /^(no|number|list|details?|profile|with|by|wise|count|register|summary|all|active|inactive|closed|members?|wise)\b/

const clean = (t: string) => " " + t.toLowerCase().replace(/[“”"'`?!]/g, " ").replace(/\s+/g, " ").trim() + " "

/** Is this a question about ONE member? Returns how to find them, or null. */
export function profileRequest(message: string): ProfileRequest | null {
  // "member profile of aadhaar 1234 5678 9012", "details of PAN ABCDE1234F", or just the number
  const ids = extractIds(message)
  const q = clean(ids.text)
  const cue = PROFILE_CUE.test(q)
  const moduleAsked = MODULE_WORDS.test(q) && !ALL_MODULES.test(q)
  if (moduleAsked) return null
  // nothing but the number ("aadhaar 1234 5678 9012", "find member with pan ABCDE1234F") is a lookup too
  const rest = q.replace(/\b(aadhaa?r|pan|card|no|number|show|find|get|open|search|the|member|customer|with|of|for|by)\b/g, " ").trim()
  if (ids.filters.length && (cue || !rest)) {
    const f = ids.filters[0]
    return f.field === "pan" ? { pan: String(f.value) } : { aadhaar: String(f.value) }
  }

  const no = q.match(/\b(?:member|membership|mem|m)\s*(?:no|number|id|#)?\.?\s*[:#-]?\s*(\d{1,12})\b/)
  if (no && (cue || /^ (?:show |find |get |open )?(?:the )?(?:member|membership|mem)\s*(?:no|number|id)?\.?\s*[:#-]?\s*\d{1,12} $/.test(q))) return { membershipNo: no[1] }

  if (!cue) return null
  const mob = q.match(/(?<![\d.])(?:\+?91[\s-]?)?([6-9]\d{9})(?![\d.])/)
  if (mob) return { mobile: mob[1] }
  const patterns = [
    /\b(?:profile|details?|information|info|overview|particulars|everything|all about)\s+(?:of|for|about|on)\s+(?:the\s+)?(?:member\s+)?(?:named\s+)?([a-z][a-z. ]{1,40}?)\s*$/,
    /\bmember\s+(?:named\s+)?([a-z][a-z. ]{1,40}?)\s+(?:full |complete |all )?(?:profile|details?|information|info|overview)\s*$/,
    /\bwho is\s+(?:member\s+)?([a-z][a-z. ]{1,40}?)\s*$/,
  ]
  for (const re of patterns) {
    const m = q.match(re)
    const name = m?.[1].trim().replace(/\.$/, "")
    if (name && name.length >= 2 && !NOT_A_NAME.test(name) && !/\b(all|members|list|wise)\b/.test(name)) return { name }
  }
  return null
}

/**
 * Members matching a name, mobile, or an exact Aadhaar / PAN in the branch (at most 50).
 * The caller checks KYC access before an Aadhaar / PAN search.
 */
export async function findMembers(client: PoolClient, branchId: string | number, req: ProfileRequest): Promise<MemberMatch[]> {
  const byId = !!(req.aadhaar || req.pan)
  const { rows } = await client.query(
    `SELECT m.membership_no::text AS membership_no, c.full_name AS member_name, c.mobile_no AS mobile,
            ca.village, UPPER(m.status) AS status
       FROM memberships m${PERSON_JOIN}
       ${byId ? kycJoinSql("ky") : ""}
      WHERE m.branch_id = $1 AND c.customer_code IS NOT NULL
        AND ($2::text IS NULL OR c.full_name ILIKE '%' || $2 || '%')
        AND ($3::text IS NULL OR regexp_replace(COALESCE(c.mobile_no,''), '\\D', '', 'g') LIKE '%' || $3 || '%')
        ${byId ? `AND ($4::text IS NULL OR regexp_replace(COALESCE(ky.aadhaar_no,''), '\\D', '', 'g') = $4)
        AND ($5::text IS NULL OR UPPER(TRIM(COALESCE(ky.pan_no,''))) = $5)` : ""}
      ORDER BY c.full_name, m.membership_no
      LIMIT 50`,
    byId
      ? [branchId, null, null, req.aadhaar?.replace(/\D/g, "") || null, req.pan?.replace(/\s+/g, "").toUpperCase() || null]
      : [branchId, req.name ?? null, req.mobile ?? null],
  )
  return rows
}

const mask = (v: unknown, keep = 4) => {
  const s = String(v ?? "").trim()
  return s ? "XXXX " + s.slice(-keep) : null
}
const money = (key: string, label: string): ProfileHeader => ({ key, label, type: "number", unit: "money" })
const txt = (key: string, label: string): ProfileHeader => ({ key, label, type: "text" })
const dt = (key: string, label: string): ProfileHeader => ({ key, label, type: "date" })
const sum = (rows: Record<string, unknown>[], key: string) => rows.reduce((s, r) => s + Number(r[key] ?? 0), 0)

/** The consolidated profile, or null when the member is not in this branch. */
export type ProfileOptions = {
  /** the user's KYC access; "full" is treated as "masked" here */
  kyc: KycLevel
  /** business date: the Loan Collection figures are worked out as on it */
  asOf: string
}

export async function loadMemberProfile(client: PoolClient, branchId: string | number, membershipNo: string, opts: ProfileOptions = { kyc: "none", asOf: new Date().toISOString().slice(0, 10) }): Promise<MemberProfile | null> {
  const b = String(branchId)
  const kycOk = opts.kyc !== "none"
  const { rows: [p] } = await client.query(
    `SELECT m.membership_no::text AS membership_no, m.membership_class, m.member_type, UPPER(m.status) AS status,
            TO_CHAR(m.join_date, 'YYYY-MM-DD') AS join_date, TO_CHAR(m.close_date, 'YYYY-MM-DD') AS close_date,
            m.ledger_folio_number, bp.branch_name,
            c.full_name, c.father_name, c.spouse_name, c.gender, TO_CHAR(c.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
            c.marital_status, c.occupation, c.caste_category, c.mobile_no, c.email,
            ca.house_no, ca.street, ca.village, ca.thaluk, ca.district, ca.state, ca.pincode,
            ck.aadhaar_no, ck.pan_no, ck.ration_no, ck.driving_license_no, ck.passport_no
       FROM memberships m${PERSON_JOIN}
       LEFT JOIN LATERAL (SELECT * FROM customer_kycdetails k WHERE k.customer_code = m.customer_code ORDER BY k.is_active DESC NULLS LAST LIMIT 1) ck ON true
       LEFT JOIN branchparameters bp ON bp.branch_id = m.branch_id
      WHERE m.membership_no::text = $1 AND m.branch_id = $2 AND c.customer_code IS NOT NULL`,
    [membershipNo, branchId],
  )
  if (!p) return null

  const nominees = (await client.query(
    `SELECT account_type, account_number, nominee_name, nominee_relation, nominee_age, nominee_percentage::float AS nominee_percentage
       FROM (
         SELECT 'Membership' AS account_type, 0 AS g, nd.account_number::text AS account_number, nd.nominee_name, nd.nominee_relation, nd.nominee_age, nd.nominee_percentage
           FROM nominee_details nd WHERE nd.account_number = $1 AND nd.branch_id = $2
         UNION ALL
         SELECT 'Savings', 1, nd.account_number::text, nd.nominee_name, nd.nominee_relation, nd.nominee_age, nd.nominee_percentage
           FROM nominee_details nd
           JOIN savings_accounts sa ON sa.account_number = nd.account_number AND CAST(sa.branch_id AS VARCHAR) = nd.branch_id
          WHERE CAST(sa.membership_no AS VARCHAR) = $1 AND CAST(sa.branch_id AS VARCHAR) = $2
         UNION ALL
         SELECT 'Deposit', 2, da.accountnumber::text, nd.nominee_name, nd.nominee_relation, nd.nominee_age, nd.nominee_percentage
           FROM nominee_details nd
           JOIN deposit_account da ON nd.account_number = 'DEP' || CAST(da.accountnumber AS VARCHAR) AND CAST(da.branch_id AS VARCHAR) = nd.branch_id
          WHERE CAST(da.membership_no AS VARCHAR) = $1 AND CAST(da.branch_id AS VARCHAR) = $2
       ) x ORDER BY g, account_number`,
    [membershipNo, b],
  )).rows

  const savings = (await client.query(
    `SELECT sa.account_number::text AS account_no, ss.scheme_name AS scheme, UPPER(sa.account_status) AS status,
            TO_CHAR(sa.opening_date, 'YYYY-MM-DD') AS opened, sa.interest_rate::float AS rate,
            COALESCE(sa.available_balance,0)::float AS balance
       FROM savings_accounts sa
       LEFT JOIN savings_schemes ss ON ss.scheme_id = sa.scheme_id AND ss.branch_id = sa.branch_id
      WHERE CAST(sa.membership_no AS TEXT) = $1 AND sa.branch_id = $2
      ORDER BY sa.opening_date DESC NULLS LAST`,
    [membershipNo, branchId],
  )).rows

  const deposits = (await client.query(
    `SELECT da.accountnumber::text AS account_no, COALESCE(ds.scheme_name, da.deposittype) AS scheme,
            UPPER(ras.account_status_name) AS status, TO_CHAR(da.accountopendate, 'YYYY-MM-DD') AS opened,
            TO_CHAR(COALESCE(td.maturitydate, rd.maturitydate), 'YYYY-MM-DD') AS maturity_date,
            da.rateofinterest::float AS rate,
            COALESCE(td.maturityamount, rd.maturityamount)::float AS maturity_amount,
            COALESCE(da.clearbalance,0)::float AS balance
       FROM deposit_account da
       LEFT JOIN ref_account_status ras ON ras.account_status_id = da.accountstatus
       LEFT JOIN deposit_schemes ds ON ds.scheme_id = da.schemeid AND ds.branch_id = da.branch_id
       LEFT JOIN LATERAL (SELECT * FROM term_deposit_details x WHERE x.accountnumber = da.accountnumber ORDER BY x.maturitydate DESC NULLS LAST LIMIT 1) td ON true
       LEFT JOIN LATERAL (SELECT * FROM recurring_deposit_details x WHERE x.accountnumber = da.accountnumber ORDER BY x.maturitydate DESC NULLS LAST LIMIT 1) rd ON true
      WHERE CAST(da.membership_no AS TEXT) = $1 AND da.branch_id = $2
      ORDER BY da.accountopendate DESC NULLS LAST`,
    [membershipNo, branchId],
  )).rows

  const loans = (await client.query(
    `SELECT la.loan_application_id::text AS loan_no, ls.scheme_name AS scheme, UPPER(la.application_status) AS status,
            TO_CHAR(lsd.sanction_date, 'YYYY-MM-DD') AS sanctioned_on, lsd.interest_rate::float AS rate,
            COALESCE(lsd.sanctioned_amount,0)::float AS sanctioned,
            COALESCE(sched.overdue,0)::float AS overdue,
            CASE WHEN la.npa_flag THEN 'NPA' ELSE 'STANDARD' END AS asset_class,
            CASE WHEN ${GOLD_SCHEME("ls")} OR ${HAS_GOLD_SECURITY("la")} THEN 'Gold' ELSE 'Other' END AS loan_kind,
            COALESCE(la.loan_outstanding,0)::float AS outstanding
       FROM loan_applications la
       -- latest sanction only, so a re-sanctioned loan is listed once
       LEFT JOIN LATERAL (
         SELECT * FROM loan_sanction_details x WHERE x.loan_application_id = la.loan_application_id AND x.branch_id = la.branch_id
          ORDER BY x.sanction_date DESC NULLS LAST, x.created_at DESC NULLS LAST LIMIT 1
       ) lsd ON true
       LEFT JOIN LATERAL (SELECT scheme_name FROM loan_schemes s WHERE s.scheme_id = la.scheme_id ORDER BY (s.branch_id = la.branch_id) DESC LIMIT 1) ls ON true
       LEFT JOIN LATERAL (
         SELECT SUM(total_installment) AS overdue FROM loan_repayment_schedule_details
          WHERE CAST(loan_account_no AS TEXT) = CAST(la.loan_application_id AS TEXT) AND payment_status = 'OVERDUE'
       ) sched ON true
      WHERE CAST(la.membership_no AS TEXT) = $1 AND la.branch_id = $2
        AND UPPER(la.application_status) IN ('ACTIVE', 'OVERDUE', 'CLOSED', 'DISBURSED')
      ORDER BY la.loan_application_id DESC`,
    [membershipNo, branchId],
  )).rows

  const shares = (await client.query(
    `SELECT UPPER(ms.status) AS status, TO_CHAR(ms.share_opened_date, 'YYYY-MM-DD') AS opened,
            COALESCE(ms.share_balance,0)::float AS balance
       FROM member_shares ms WHERE CAST(ms.membership_no AS TEXT) = $1 AND ms.branch_id = $2`,
    [membershipNo, branchId],
  )).rows

  const lockers = (await client.query(
    `SELECT l.locker_no::text AS locker_no, lt.type_name AS locker_type, UPPER(a.status) AS status,
            TO_CHAR(a.assigned_date, 'YYYY-MM-DD') AS allotted_on, TO_CHAR(a.expiry_date, 'YYYY-MM-DD') AS expiry_date,
            COALESCE(a.annual_rent,0)::float AS annual_rent, COALESCE(a.deposit_amount,0)::float AS deposit
       FROM locker_assignments a
       JOIN lockers l ON l.id = a.locker_id
       LEFT JOIN locker_types lt ON lt.locker_type_id = l.locker_type_id AND lt.branch_id = l.branch_id
      WHERE a.membership_no::text = $1 AND COALESCE(a.branch_id, l.branch_id) = $2
      ORDER BY a.assigned_date DESC`,
    [membershipNo, branchId],
  )).rows

  // loans this member has guaranteed for others
  const sureties = (await client.query(
    `SELECT la.loan_application_id::text AS loan_no, bc.full_name AS borrower, la.membership_no::text AS borrower_no,
            UPPER(la.application_status) AS status, COALESCE(la.loan_outstanding,0)::float AS outstanding
       FROM personal_surety_details ps
       JOIN loan_applications la ON la.loan_application_id = ps.loan_application_id
       LEFT JOIN memberships bm ON bm.membership_no::text = la.membership_no::text AND bm.branch_id = la.branch_id
       LEFT JOIN customers bc ON bc.customer_code = bm.customer_code
      WHERE ps.membership_no::text = $1 AND la.branch_id = $2
      ORDER BY la.loan_application_id DESC`,
    [membershipNo, branchId],
  )).rows

  // interest / penal / total as on the Loan Collection screen, for loans still owing (one batch, not per loan)
  const live = loans.filter(l => Number(l.outstanding) > 0).map(l => String(l.loan_no))
  const dues = await loadLoanOutstanding(client, live, b, opts.asOf)
  for (const l of loans) {
    const d = dues.get(String(l.loan_no))
    if (d) { l.outstanding = d.principal; l.interest = d.interest; l.penal = d.penal; l.total = d.total }
    else { l.interest = null; l.penal = null; l.total = Number(l.outstanding) > 0 ? null : 0 }
  }

  const isOpen = (s: unknown) => !/CLOSED|REJECTED|INACTIVE|PREMATURE/.test(String(s ?? "").toUpperCase())
  const sbTotal = sum(savings.filter(r => isOpen(r.status)), "balance")
  const depTotal = sum(deposits.filter(r => isOpen(r.status)), "balance")
  const shareTotal = sum(shares, "balance")
  const loanTotal = sum(loans, "outstanding")
  // masked address = locality (as in the reports); the house no / street need a report with unmask access
  const address = [p.village, p.thaluk, p.district, p.state, p.pincode].filter(Boolean).join(", ")
  const RESTRICTED = "Restricted (needs KYC access)"
  const kycValue = (v: unknown) => (kycOk ? mask(v) : v ? RESTRICTED : null)

  const table = (title: string, headers: ProfileHeader[], rows: Record<string, unknown>[], totalKeys: string[], empty: string): ProfileSection => ({
    title, kind: "table", headers, rows, empty,
    totals: rows.length > 1 ? Object.fromEntries(totalKeys.map(k => [k, sum(rows, k)])) : {},
  })

  const sections: ProfileSection[] = [
    {
      title: "Summary", kind: "fields", items: [
        { label: "Savings balance", value: sbTotal, type: "money" },
        { label: "Deposits balance", value: depTotal, type: "money" },
        { label: "Share capital", value: shareTotal, type: "money" },
        { label: "Total with the bank", value: sbTotal + depTotal + shareTotal, type: "money" },
        { label: "Loan outstanding", value: loanTotal, type: "money" },
        { label: "Net (assets − loans)", value: sbTotal + depTotal + shareTotal - loanTotal, type: "money" },
      ],
    },
    {
      title: "Personal details", kind: "fields", items: [
        { label: "Name", value: p.full_name },
        { label: "Father / Husband", value: p.father_name },
        { label: "Spouse", value: p.spouse_name },
        { label: "Gender", value: p.gender },
        { label: "Date of birth", value: p.date_of_birth, type: "date" },
        { label: "Marital status", value: p.marital_status },
        { label: "Occupation", value: p.occupation },
        { label: "Caste category", value: p.caste_category },
      ],
    },
    {
      title: "Membership", kind: "fields", items: [
        { label: "Member no", value: p.membership_no },
        { label: "Class", value: p.membership_class },
        { label: "Member type", value: p.member_type },
        { label: "Status", value: p.status },
        { label: "Joined on", value: p.join_date, type: "date" },
        { label: "Closed on", value: p.close_date, type: "date" },
        { label: "Ledger folio", value: p.ledger_folio_number },
        { label: "Branch", value: p.branch_name },
      ],
    },
    {
      title: "Address & contact", kind: "fields", items: [
        { label: "Mobile", value: p.mobile_no },
        { label: "Email", value: p.email },
        { label: "Address", value: kycOk ? address || null : address ? RESTRICTED : null },
        { label: "Village", value: p.village },
        { label: "Taluk", value: p.thaluk },
        { label: "District", value: p.district },
      ],
    },
    {
      title: "KYC", kind: "fields", items: [
        { label: "Aadhaar", value: kycValue(p.aadhaar_no) },
        { label: "PAN", value: kycValue(p.pan_no) },
        { label: "Ration card", value: kycValue(p.ration_no) },
        { label: "Driving licence", value: kycValue(p.driving_license_no) },
        { label: "Passport", value: kycValue(p.passport_no) },
        { label: "KYC complete", value: p.aadhaar_no && p.pan_no ? "YES" : "NO" },
      ],
    },
    table("Nominees", [txt("account_type", "On"), txt("account_number", "Account No"), txt("nominee_name", "Nominee"), txt("nominee_relation", "Relation"),
      { key: "nominee_age", label: "Age", type: "number", unit: "num" }, { key: "nominee_percentage", label: "Share %", type: "number", unit: "pct" }],
      nominees, [], "No nominees registered."),
    table("Savings accounts", [txt("account_no", "Account No"), txt("scheme", "Scheme"), txt("status", "Status"), dt("opened", "Opened On"),
      { key: "rate", label: "ROI %", type: "number", unit: "pct" }, money("balance", "Balance")],
      savings, ["balance"], "No savings accounts."),
    table("Fixed / recurring deposits", [txt("account_no", "Account No"), txt("scheme", "Scheme"), txt("status", "Status"), dt("opened", "Opened On"),
      dt("maturity_date", "Maturity"), { key: "rate", label: "ROI %", type: "number", unit: "pct" }, money("maturity_amount", "Maturity Amount"), money("balance", "Balance")],
      deposits, ["balance", "maturity_amount"], "No deposit accounts."),
    table("Loans", [txt("loan_no", "Loan No"), txt("loan_kind", "Type"), txt("scheme", "Scheme"), txt("status", "Status"), dt("sanctioned_on", "Sanctioned On"),
      { key: "rate", label: "ROI %", type: "number", unit: "pct" }, money("sanctioned", "Sanctioned"), money("overdue", "Overdue"), txt("asset_class", "Class"),
      money("outstanding", "Principal Outstanding"), money("interest", "Interest"), money("penal", "Penal Interest"), money("total", "Total Outstanding")],
      loans, ["sanctioned", "overdue", "outstanding", "interest", "penal", "total"], "No loans."),
    table("Share capital", [txt("status", "Status"), dt("opened", "Opened On"), money("balance", "Share Balance")], shares, ["balance"], "No share account."),
    table("Lockers", [txt("locker_no", "Locker No"), txt("locker_type", "Type"), txt("status", "Status"), dt("allotted_on", "Allotted On"),
      dt("expiry_date", "Expiry"), money("annual_rent", "Annual Rent"), money("deposit", "Deposit")],
      lockers, ["annual_rent", "deposit"], "No lockers."),
    table("Loans guaranteed (as surety)", [txt("loan_no", "Loan No"), txt("borrower_no", "Borrower No"), txt("borrower", "Borrower"), txt("status", "Status"), money("outstanding", "Outstanding")],
      sureties, ["outstanding"], "Not a surety for any loan."),
    {
      title: "Not linked to members", kind: "fields", items: [
        { label: "Borrowings & investments", value: "Society-level accounts (Bank Level) — not held by members" },
      ],
    },
  ]
  const kycShown = kycOk ? [p.aadhaar_no && "aadhaar", p.pan_no && "pan", address && "address", (p.ration_no || p.driving_license_no || p.passport_no) && "other_id"].filter(Boolean) as string[] : []
  return { membershipNo: p.membership_no, name: p.full_name ?? "", sections, kycShown, kycRestricted: !kycOk }
}
