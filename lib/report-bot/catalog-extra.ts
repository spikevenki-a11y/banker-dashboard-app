// Third part of the catalog: the remaining business tables (nominees, KYC, sureties, security
// details, locker deposits & history, interest accruals, savings interest runs, day-end balances,
// member change history, scheme master, gold rate, appraisers). Same rules as catalog.ts — only
// what is listed here can reach SQL, every query is branch-scoped, read-only and time-boxed.
//
// Deliberately NOT reportable (never add them here):
//   users / staff_users / staff_roles / staff_role_assignments / role_permissions / permissions / profiles,
//   staff_login_audit / staff_login_failures / security_audit_log / user_audit_logs  — credentials & audit trail
//   config_* / *_sequences / nextnumber / nextbranchcode / ui_menus / user_quick_actions        — app settings
//   report_bot_* / porting_utility_log / dayend_log / dayend_step_log                          — system logs
//   statecodes / districtcodes / branchcode / branchtypes / hierarchy_level / accounttypes      — code lists
import type { Dataset, Field } from "./catalog-types"
import { MEMBER_JOIN, BRANCH_JOIN, MEMBER_FIELDS, BRANCH_FIELD, month, count, money, text, date } from "./catalog-more"

const yesNo = (cond: string) => `CASE WHEN ${cond} THEN 'YES' ELSE 'NO' END`
const num = (key: string, sql: string, label: string, synonyms: string[], unit: Field["unit"] = "num"): Field =>
  ({ key, sql, label, type: "number", aggregate: "AVG", unit, synonyms })
const NO_DATE = date("none", "NULL::date", "-", [])

export const EXTRA_DATASETS: Dataset[] = [
  // ======================= NOMINEES (savings + deposits) =======================
  // nominee_details.account_number = savings account no, or 'DEP' || deposit account no; branch_id is text
  {
    key: "nominees",
    label: "Nominees",
    synonyms: ["nominee", "nominees", "nomination", "nominee list", "nominee details"],
    from: `(
    SELECT 'SAVINGS'::text AS account_kind, sa.branch_id::bigint AS branch_id, sa.account_number::text AS account_no,
           sa.membership_no::text AS membership_no, nd.nominee_name, nd.nominee_relation, nd.nominee_dob, nd.nominee_gender,
           nd.nominee_age, nd.nominee_percentage, nd.is_member, nd.member_id, nd.created_at
      FROM nominee_details nd
      JOIN savings_accounts sa ON sa.account_number = nd.account_number AND CAST(sa.branch_id AS VARCHAR) = nd.branch_id
    UNION ALL
    SELECT 'DEPOSIT'::text, da.branch_id::bigint, da.accountnumber::text,
           da.membership_no::text, nd.nominee_name, nd.nominee_relation, nd.nominee_dob, nd.nominee_gender,
           nd.nominee_age, nd.nominee_percentage, nd.is_member, nd.member_id, nd.created_at
      FROM nominee_details nd
      JOIN deposit_account da ON nd.account_number = 'DEP' || CAST(da.accountnumber AS VARCHAR) AND CAST(da.branch_id AS VARCHAR) = nd.branch_id
  ) n
  ${MEMBER_JOIN("n")}
  ${BRANCH_JOIN("n.branch_id")}`,
    branchColumn: "n.branch_id",
    dateField: "added_on",
    defaultColumns: ["account_kind", "account_no", "membership_no", "member_name", "nominee_name", "nominee_relation", "nominee_age", "nominee_share"],
    defaultMeasure: "count",
    fields: [
      text("account_kind", "n.account_kind", "Account Type", ["account type", "savings nominee", "deposit nominee"]),
      text("account_no", "n.account_no", "Account No", ["account no", "account wise"]),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("nominee_name", "n.nominee_name", "Nominee", ["nominee name"]),
      text("nominee_relation", "UPPER(n.nominee_relation)", "Relation", ["relation", "relationship", "relation wise"]),
      text("nominee_gender", "UPPER(n.nominee_gender)", "Gender", ["nominee gender"]),
      text("nominee_is_member", yesNo("n.is_member"), "Nominee is Member", ["nominee member"]),
      date("nominee_dob", "n.nominee_dob", "Nominee DOB", ["nominee dob", "date of birth"]),
      date("added_on", "n.created_at::date", "Added On", ["added on", "created"]),
      num("nominee_age", "n.nominee_age", "Age", ["nominee age", "age"]),
      num("nominee_share", "n.nominee_percentage", "Share %", ["share percent", "percentage"], "pct"),
      count("n.account_no", "No. of Nominees"),
    ],
  },

  // ======================= MEMBER KYC =======================
  // ID numbers are masked (last 4 digits) — the report is for checking completeness, not for copying IDs
  {
    key: "kyc",
    label: "Member KYC",
    synonyms: ["kyc", "aadhaar", "aadhar", "pan", "pan card", "ration card", "voter id", "driving licence", "driving license", "kyc pending", "kyc documents",
      "without pan", "without aadhaar", "without aadhar", "pan missing", "aadhaar missing", "pan not given", "aadhaar not given"],
    from: `memberships m
  LEFT JOIN customers c ON c.customer_code = m.customer_code
  LEFT JOIN LATERAL (SELECT * FROM customer_address x WHERE x.customer_code = m.customer_code LIMIT 1) ca ON true
  LEFT JOIN LATERAL (SELECT * FROM customer_kycdetails k WHERE k.customer_code = c.customer_code ORDER BY k.is_active DESC NULLS LAST LIMIT 1) ck ON true
  LEFT JOIN LATERAL (SELECT COUNT(*) AS docs FROM customer_documents d WHERE d.customer_code = c.customer_code AND COALESCE(d.is_active, true)) kd ON true
  ${BRANCH_JOIN("m.branch_id")}`,
    branchColumn: "m.branch_id",
    dateField: "join_date",
    defaultColumns: ["membership_no", "member_name", "mobile", "aadhaar", "pan", "ration_card", "kyc_complete", "documents"],
    defaultMeasure: "count",
    fields: [
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("member_status", "UPPER(m.status)", "Member Status", ["member status", "status"]),
      date("join_date", "m.join_date", "Joined On", ["joined", "join date"]),
      text("aadhaar", `CASE WHEN NULLIF(TRIM(ck.aadhaar_no),'') IS NULL THEN NULL ELSE 'XXXX-XXXX-' || RIGHT(TRIM(ck.aadhaar_no), 4) END`, "Aadhaar", ["aadhaar no", "aadhar no"]),
      text("pan", `CASE WHEN NULLIF(TRIM(ck.pan_no),'') IS NULL THEN NULL ELSE 'XXXXXX' || RIGHT(TRIM(ck.pan_no), 4) END`, "PAN", ["pan no"]),
      text("ration_card", `CASE WHEN NULLIF(TRIM(ck.ration_no),'') IS NULL THEN NULL ELSE '…' || RIGHT(TRIM(ck.ration_no), 4) END`, "Ration Card", ["ration no", "ration card no"]),
      text("has_aadhaar", yesNo("NULLIF(TRIM(ck.aadhaar_no),'') IS NOT NULL"), "Aadhaar Given", ["has aadhaar", "aadhaar given", "with aadhaar", "without aadhaar"]),
      text("has_pan", yesNo("NULLIF(TRIM(ck.pan_no),'') IS NOT NULL"), "PAN Given", ["has pan", "pan given", "with pan", "without pan"]),
      text("kyc_complete", yesNo("NULLIF(TRIM(ck.aadhaar_no),'') IS NOT NULL AND NULLIF(TRIM(ck.pan_no),'') IS NOT NULL"), "KYC Complete", ["kyc complete", "kyc status", "kyc incomplete"]),
      num("documents", "COALESCE(kd.docs,0)", "Documents", ["documents", "uploaded documents", "document count"]),
      count("m.membership_no", "No. of Members", true),
    ],
  },

  // ======================= LOAN SURETIES / GUARANTORS =======================
  {
    key: "sureties",
    label: "Loan Sureties / Guarantors",
    synonyms: ["surety", "sureties", "guarantor", "guarantors", "personal surety", "surety wise", "guarantor wise", "jamin", "ஜாமீன்"],
    from: `personal_surety_details ps
  JOIN loan_applications la ON la.loan_application_id = ps.loan_application_id
  LEFT JOIN loan_schemes ls ON ls.scheme_id = la.scheme_id AND ls.branch_id = la.branch_id
  LEFT JOIN memberships sm ON sm.membership_no::text = ps.membership_no::text AND sm.branch_id = la.branch_id
  LEFT JOIN customers sc ON sc.customer_code = sm.customer_code
  ${MEMBER_JOIN("la")}
  ${BRANCH_JOIN("la.branch_id")}`,
    branchColumn: "la.branch_id",
    dateField: "added_on",
    defaultColumns: ["loan_no", "membership_no", "member_name", "scheme", "outstanding", "surety_member_no", "surety_name", "surety_mobile", "surety_income"],
    defaultMeasure: "count",
    fields: [
      text("loan_no", "la.loan_application_id", "Loan No", ["loan no", "loan wise"]),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("scheme", "ls.scheme_name", "Scheme", ["scheme", "scheme wise"]),
      text("loan_status", "UPPER(la.application_status)", "Loan Status", ["loan status", "status"]),
      text("surety_member_no", "ps.membership_no", "Surety Member No", ["surety member", "guarantor member", "surety no"]),
      text("surety_name", "sc.full_name", "Surety Name", ["surety name", "guarantor name", "surety wise", "guarantor wise"]),
      text("surety_mobile", "sc.mobile_no", "Surety Mobile", ["surety mobile", "guarantor mobile"]),
      date("added_on", "ps.created_at::date", "Added On", ["added on"]),
      money("outstanding", "COALESCE(la.loan_outstanding,0)", "Loan Outstanding", ["outstanding", "balance"]),
      money("surety_income", "COALESCE(ps.surety_annual_income,0)", "Surety Income", ["income", "annual income"]),
      money("surety_eligible", "COALESCE(ps.surety_eligible_security_amount,0)", "Eligible Amount", ["eligible", "eligible amount"]),
      count("ps.id", "No. of Sureties"),
    ],
  },

  // ======================= SECURITY DETAILS (property / vehicle / deposit / insurance) =======================
  {
    key: "security_register",
    label: "Security Details (Property, Vehicle, Deposit, Insurance)",
    synonyms: ["property", "properties", "land", "building", "survey no", "patta", "vehicle", "vehicles", "rc book", "chassis",
      "deposit security", "lic policy", "insurance policy", "policy", "insurance expiry", "security register", "mortgage register"],
    from: `(
    SELECT 'PROPERTY'::text AS kind, p.security_id, UPPER(p.property_type)::text AS sub_type,
           CONCAT_WS('/', p.survey_no, p.sub_division_no)::text AS ref_no, p.owner_name::text AS holder,
           CONCAT_WS(', ', p.address_line1, p.city, p.district)::text AS details,
           COALESCE(p.market_value, p.guideline_value, 0)::numeric AS value, p.registration_date AS start_date, NULL::date AS expiry_date
      FROM security_property_details p
    UNION ALL
    SELECT 'VEHICLE', v.security_id, UPPER(v.vehicle_type), v.registration_no, NULL,
           CONCAT_WS(' ', v.manufacturer, v.model, v.year_of_manufacture::text),
           COALESCE(v.current_market_value, v.purchase_price, 0), v.registration_date, v.insurance_expiry
      FROM security_vehicle_details v
    UNION ALL
    SELECT 'DEPOSIT', d.security_id, UPPER(d.deposit_type), d.deposit_account_no, NULL,
           CONCAT_WS(', ', d.institution_name, d.institution_branch),
           COALESCE(d.lien_amount, d.deposit_amount, 0), d.deposit_date, d.maturity_date
      FROM security_deposit_details d
    UNION ALL
    SELECT 'INSURANCE', i.security_id, UPPER(i.policy_type), i.policy_no, i.insured_name, i.insurer_name,
           COALESCE(i.surrender_value, i.sum_assured, 0), i.policy_start_date, i.policy_maturity_date
      FROM security_insurance_details i
  ) sd
  JOIN loan_securities sec ON sec.id = sd.security_id
  JOIN loan_applications la ON la.loan_application_id = sec.loan_application_id AND la.branch_id = sec.branch_id
  LEFT JOIN loan_schemes ls ON ls.scheme_id = la.scheme_id AND ls.branch_id = la.branch_id
  ${MEMBER_JOIN("la")}
  ${BRANCH_JOIN("sec.branch_id")}`,
    branchColumn: "sec.branch_id",
    baseWhere: ["COALESCE(sec.is_deleted, false) = false"],
    dateField: "expiry_date",
    defaultColumns: ["loan_no", "member_name", "kind", "sub_type", "ref_no", "holder", "details", "value", "expiry_date"],
    defaultMeasure: "value",
    fields: [
      text("loan_no", "la.loan_application_id", "Loan No", ["loan no", "loan wise"]),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("scheme", "ls.scheme_name", "Scheme", ["scheme", "scheme wise"]),
      text("kind", "sd.kind", "Security", ["security kind", "kind", "kind wise"]),
      text("sub_type", "sd.sub_type", "Type", ["type", "type wise", "property type", "vehicle type", "policy type"]),
      text("ref_no", "sd.ref_no", "Ref / Reg No", ["registration no", "reg no", "policy no", "survey number"]),
      text("holder", "sd.holder", "Owner / Insured", ["owner", "owner name", "insured"]),
      text("details", "sd.details", "Details", ["address", "details", "institution", "insurer"]),
      text("security_status", "UPPER(sec.security_status)", "Status", ["status"]),
      date("start_date", "sd.start_date", "Reg / Start Date", ["registration date", "start date"]),
      date("expiry_date", "sd.expiry_date", "Expiry / Maturity", ["expiry", "expiring", "expired", "maturity", "insurance expiry"]),
      money("value", "sd.value", "Value", ["value", "market value", "security value"]),
      count("sd.security_id", "No. of Securities"),
    ],
  },

  // ======================= LOCKER DEPOSITS =======================
  {
    key: "locker_deposits",
    label: "Locker Deposits",
    synonyms: ["locker deposit", "locker deposits", "locker security deposit", "locker fd"],
    from: `locker_deposits ld
  LEFT JOIN lockers l ON l.id = ld.locker_id
  ${MEMBER_JOIN("ld")}
  ${BRANCH_JOIN("ld.branch_id")}`,
    branchColumn: "ld.branch_id",
    dateField: "opening_date",
    defaultColumns: ["account_no", "locker_no", "membership_no", "member_name", "opening_date", "expiry_date", "deposit_amount", "rate", "status"],
    defaultMeasure: "deposit_amount",
    fields: [
      text("account_no", "ld.account_number", "Account No", ["account no", "account wise"]),
      text("locker_no", "l.locker_no", "Locker No", ["locker no"]),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("status", "UPPER(ld.status)", "Status", ["status"]),
      text("nominee_name", "ld.nominee_name", "Nominee", ["nominee"]),
      date("opening_date", "ld.opening_date", "Opened On", ["opened", "opening date"]),
      date("expiry_date", "ld.expiry_date", "Expiry", ["expiry", "expiring", "maturity"]),
      month("ld.opening_date"),
      money("deposit_amount", "COALESCE(ld.deposit_amount,0)", "Deposit", ["deposit", "amount"]),
      num("rate", "ld.interest_rate", "ROI %", ["interest rate", "rate", "roi"], "pct"),
      num("period_years", "ld.period_years", "Period (yrs)", ["period", "years"]),
      count("ld.id", "No. of Deposits"),
    ],
  },

  // ======================= LOCKER HISTORY (allot / renew / release / break-open / maintenance) =======================
  {
    key: "locker_events",
    label: "Locker History",
    synonyms: ["locker history", "locker allotment", "locker allotments", "locker renewal", "locker renewals", "locker release",
      "locker released", "locker surrender", "locker break", "break open", "breaking", "locker maintenance", "locker transfer"],
    from: `(
    SELECT UPPER(h.action)::text AS event, COALESCE(h.released_date, h.assigned_date) AS event_date, h.locker_id,
           h.membership_no::text AS membership_no, h.branch_id::bigint AS branch_id,
           COALESCE(h.annual_rent,0)::numeric AS amount, NULL::text AS remarks
      FROM locker_assignment_history h
    UNION ALL
    SELECT 'BREAK OPEN', b.created_at::date, b.locker_id, b.membership_no::text, b.branch_id::bigint,
           COALESCE(b.breaking_charge,0), CONCAT_WS(' — ', b.break_reason, b.remarks)
      FROM locker_break_events b
    UNION ALL
    SELECT 'MAINTENANCE ' || UPPER(mt.status), mt.start_date, mt.locker_id, NULL, mt.branch_id::bigint, 0, mt.reason
      FROM locker_maintenance mt
  ) e
  LEFT JOIN lockers l ON l.id = e.locker_id
  ${MEMBER_JOIN("e")}
  ${BRANCH_JOIN("e.branch_id")}`,
    branchColumn: "e.branch_id",
    dateField: "event_date",
    defaultColumns: ["event_date", "event", "locker_no", "membership_no", "member_name", "amount", "remarks"],
    defaultMeasure: "count",
    fields: [
      date("event_date", "e.event_date", "Date", ["date", "daily", "day wise"]),
      month("e.event_date"),
      text("event", "e.event", "Event", ["event", "action", "event wise", "action wise"]),
      text("locker_no", "l.locker_no", "Locker No", ["locker no", "locker wise"]),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("remarks", "e.remarks", "Remarks", ["reason", "remarks"]),
      money("amount", "e.amount", "Rent / Charge", ["rent", "charge", "breaking charge", "amount"]),
      count("e.locker_id", "No. of Events"),
    ],
  },

  // ======================= INTEREST ACCRUALS (day-end) =======================
  {
    key: "accruals",
    label: "Interest Accruals (Loans, Savings, Deposits)",
    synonyms: ["accrual", "accruals", "interest accrual", "interest accruals", "day end accrual", "accrual register"],
    from: `(
    SELECT 'LOAN'::text AS module, a.branch_id::bigint AS branch_id, a.loan_application_id::text AS account_no,
           la.membership_no::text AS membership_no, a.accrual_date, a.interest_rate,
           COALESCE(a.outstanding_principal,0)::numeric AS principal, COALESCE(a.accrued_interest,0)::numeric AS accrued,
           COALESCE(a.penal_interest,0)::numeric AS penal, NULL::boolean AS posted, a.overdue_days
      FROM loan_interest_accrual a
      LEFT JOIN loan_applications la ON la.loan_application_id = a.loan_application_id
    UNION ALL
    SELECT 'SAVINGS', a.branch_id::bigint, a.account_number::text, sa.membership_no::text, a.accrual_date, a.interest_rate,
           COALESCE(a.opening_balance,0), COALESCE(a.accrued_interest,0), 0, a.is_posted, NULL::int
      FROM savings_interest_accrual a
      LEFT JOIN savings_accounts sa ON sa.account_number = a.account_number AND sa.branch_id = a.branch_id
    UNION ALL
    SELECT 'DEPOSIT', a.branch_id::bigint, da.accountnumber::text, da.membership_no::text, a.accrual_date, a.interest_rate,
           COALESCE(a.principal_balance,0), COALESCE(a.accrued_interest,0), 0, a.is_posted, NULL::int
      FROM deposit_interest_accrual a
      LEFT JOIN deposit_account da ON da.id = a.account_id
  ) ac
  ${MEMBER_JOIN("ac")}
  ${BRANCH_JOIN("ac.branch_id")}`,
    branchColumn: "ac.branch_id",
    dateField: "accrual_date",
    defaultColumns: ["accrual_date", "module", "account_no", "membership_no", "member_name", "principal", "rate", "accrued", "penal"],
    defaultMeasure: "accrued",
    fields: [
      date("accrual_date", "ac.accrual_date", "Accrual Date", ["accrual date", "date", "daily", "day wise"]),
      month("ac.accrual_date"),
      text("module", "ac.module", "Module", ["module", "module wise", "loan accrual", "savings accrual", "deposit accrual"]),
      text("account_no", "ac.account_no", "Account / Loan No", ["account no", "loan no", "account wise"]),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("posted", "CASE WHEN ac.posted THEN 'POSTED' WHEN ac.posted = false THEN 'NOT POSTED' END", "Posted", ["posted", "not posted", "unposted"]),
      num("rate", "ac.interest_rate", "ROI %", ["interest rate", "rate", "roi"], "pct"),
      num("overdue_days", "ac.overdue_days", "Overdue Days", ["overdue days"], "days"),
      money("principal", "ac.principal", "Principal / Balance", ["principal", "balance", "outstanding"]),
      money("accrued", "ac.accrued", "Accrued Interest", ["accrued", "accrued interest"]),
      money("penal", "ac.penal", "Penal Interest", ["penal", "penal interest"]),
      count("ac.account_no", "No. of Accruals"),
    ],
  },

  // ======================= SAVINGS INTEREST CALCULATION RUNS =======================
  {
    key: "savings_interest",
    label: "Savings Interest Calculations",
    synonyms: ["savings interest", "sb interest", "interest calculation", "interest calculations", "interest run", "interest posting", "savings interest calculation"],
    from: `savings_interest_calc_lines il
  JOIN savings_interest_calc_runs r ON r.run_id = il.run_id
  LEFT JOIN savings_schemes ss ON ss.scheme_id = il.scheme_id AND ss.branch_id = il.branch_id
  ${MEMBER_JOIN("il")}
  ${BRANCH_JOIN("il.branch_id")}`,
    branchColumn: "il.branch_id",
    dateField: "period_to",
    defaultColumns: ["run_id", "period_from", "period_to", "account_no", "membership_no", "member_name", "rate", "days", "eligible_balance", "interest", "status"],
    defaultMeasure: "interest",
    fields: [
      text("run_id", "r.run_id", "Run No", ["run no", "run wise", "run"]),
      date("period_from", "r.period_from", "Period From", ["period from"]),
      date("period_to", "r.period_to", "Period To", ["period to", "period", "quarter", "half year"]),
      date("calculated_on", "r.business_date", "Calculated On", ["calculated on", "run date"]),
      text("account_no", "il.account_number", "Account No", ["account no", "account wise"]),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("scheme", "ss.scheme_name", "Scheme", ["scheme", "scheme wise"]),
      text("frequency", "UPPER(r.interest_frequency)", "Frequency", ["frequency", "quarterly", "half yearly", "yearly"]),
      text("status", "UPPER(il.status)", "Status", ["status", "calculated", "posted", "excluded"]),
      text("run_status", "UPPER(r.status)", "Run Status", ["run status"]),
      text("reason", "il.reason", "Reason", ["reason", "excluded reason"]),
      num("rate", "il.interest_rate", "ROI %", ["interest rate", "rate", "roi"], "pct"),
      num("days", "il.days", "Days", ["days"], "days"),
      money("eligible_balance", "COALESCE(il.eligible_balance,0)", "Eligible Balance", ["eligible balance", "product", "balance"]),
      money("interest", "COALESCE(il.interest_amount,0)", "Interest", ["interest amount", "interest credited"]),
      count("il.id", "No. of Accounts"),
    ],
  },

  // ======================= DAY-END GL BALANCES =======================
  {
    key: "dayend_balances",
    label: "Day-End GL Balances",
    synonyms: ["day end", "dayend", "day-end", "closing balance", "day end balance", "eod balance", "daily balance", "daily closing"],
    from: `day_end_balances deb
  LEFT JOIN chart_of_accounts coa ON coa.accountcode = deb.accountcode AND coa.branch_id = deb.branch_id
  ${BRANCH_JOIN("deb.branch_id")}`,
    branchColumn: "deb.branch_id",
    dateField: "business_date",
    defaultColumns: ["business_date", "account_code", "account_name", "account_type", "closing_balance"],
    defaultMeasure: "closing_balance",
    fields: [
      date("business_date", "deb.business_date", "Business Date", ["business date", "date", "daily", "day wise"]),
      month("deb.business_date"),
      text("account_code", "deb.accountcode", "A/c Code", ["account code", "code"]),
      text("account_name", "coa.accountname", "Account Head", ["account head", "head wise", "account wise", "ledger wise", "head"]),
      text("account_type", `CASE coa.accounttypecode WHEN 1 THEN 'LIABILITIES' WHEN 2 THEN 'ASSETS' WHEN 3 THEN 'INCOME' WHEN 4 THEN 'EXPENSE' END`, "Type", ["account type", "type wise", "type"]),
      BRANCH_FIELD,
      money("closing_balance", "COALESCE(deb.closing_balance,0)", "Closing Balance", ["closing balance", "balance", "amount"]),
      count("deb.accountcode", "No. of Heads"),
    ],
  },

  // ======================= MEMBER CHANGE HISTORY =======================
  {
    key: "member_changes",
    label: "Member Change History",
    synonyms: ["member edit", "member edits", "member change", "member changes", "edit history", "change history", "modified", "modification", "audit trail"],
    from: `member_edit_history h
  JOIN memberships m ON m.membership_no::text = h.membership_no AND m.branch_id::text = h.branch_id
  LEFT JOIN customers c ON c.customer_code = m.customer_code
  LEFT JOIN LATERAL (SELECT * FROM customer_address x WHERE x.customer_code = m.customer_code LIMIT 1) ca ON true
  ${BRANCH_JOIN("m.branch_id")}`,
    branchColumn: "m.branch_id",
    dateField: "changed_on",
    defaultColumns: ["changed_on", "membership_no", "member_name", "section", "field_name", "old_value", "new_value", "changed_by"],
    defaultMeasure: "count",
    fields: [
      date("changed_on", "h.changed_at::date", "Changed On", ["changed on", "date", "daily", "day wise"]),
      month("h.changed_at"),
      ...MEMBER_FIELDS, BRANCH_FIELD,
      text("section", "UPPER(h.section)", "Section", ["section", "section wise"]),
      text("field_name", "h.field_name", "Field", ["field name", "field wise"]),
      text("old_value", "h.old_value", "Old Value", ["old value", "before"]),
      text("new_value", "h.new_value", "New Value", ["new value", "after"]),
      text("changed_by", "h.changed_by_name", "Changed By", ["changed by", "user", "user wise", "staff", "staff wise"]),
      count("h.id", "No. of Changes"),
    ],
  },

  // ======================= SCHEME MASTER (loan / savings / deposit) =======================
  {
    key: "schemes",
    label: "Schemes & Interest Rates",
    synonyms: ["schemes", "scheme list", "scheme master", "products", "interest rates", "rate chart", "roi chart", "rate of interest list"],
    from: `(
    SELECT 'LOAN'::text AS module, branch_id::bigint AS branch_id, scheme_id::text AS scheme_id, scheme_name::text AS scheme_name,
           UPPER(loan_type::text) AS scheme_type, interest_rate, penal_interest_rate AS penal_rate,
           minimum_loan_amount AS min_amount, maximum_loan_amount AS max_amount,
           minimum_period_months AS min_months, maximum_period_months AS max_months, UPPER(scheme_status::text) AS status
      FROM loan_schemes
    UNION ALL
    SELECT 'SAVINGS', branch_id::bigint, scheme_id::text, scheme_name::text, 'SAVINGS', interest_rate, NULL::numeric,
           minimum_deposit, maximum_deposit, NULL::int, NULL::int, UPPER(scheme_status::text)
      FROM savings_schemes
    UNION ALL
    SELECT 'DEPOSIT', branch_id::bigint, scheme_id::text, scheme_name::text, UPPER(deposit_type::text), interest_rate, penal_rate,
           minimum_deposit, maximum_deposit, minimum_period_months, maximum_period_months, UPPER(scheme_status::text)
      FROM deposit_schemes
  ) sc
  ${BRANCH_JOIN("sc.branch_id")}`,
    branchColumn: "sc.branch_id",
    dateMode: "param",
    dateField: "none",
    defaultColumns: ["module", "scheme_id", "scheme_name", "scheme_type", "interest_rate", "penal_rate", "min_amount", "max_amount", "min_months", "max_months", "status"],
    defaultMeasure: "count",
    fields: [
      NO_DATE,
      text("module", "sc.module", "Module", ["module", "module wise", "loan schemes", "savings schemes", "deposit schemes"]),
      text("scheme_id", "sc.scheme_id", "Scheme Code", ["scheme code", "scheme id"]),
      text("scheme_name", "sc.scheme_name", "Scheme", ["scheme name", "scheme wise"]),
      text("scheme_type", "sc.scheme_type", "Type", ["type", "type wise"]),
      text("status", "sc.status", "Status", ["status"]),
      BRANCH_FIELD,
      num("interest_rate", "sc.interest_rate", "ROI %", ["interest rate", "rate", "roi"], "pct"),
      num("penal_rate", "sc.penal_rate", "Penal %", ["penal rate", "penal"], "pct"),
      money("min_amount", "sc.min_amount", "Min Amount", ["minimum amount", "min amount"], "MIN"),
      money("max_amount", "sc.max_amount", "Max Amount", ["maximum amount", "max amount", "limit"], "MAX"),
      num("min_months", "sc.min_months", "Min Months", ["minimum period"]),
      num("max_months", "sc.max_months", "Max Months", ["maximum period", "period"]),
      count("sc.scheme_id", "No. of Schemes"),
    ],
  },

  // ======================= GOLD RATE (guideline value per gram) =======================
  {
    key: "gold_rates",
    label: "Gold Rate (Guideline Value)",
    synonyms: ["gold rate", "gold rates", "guideline value", "gold guideline", "rate per gram", "per gram", "gold price", "thangam vilai"],
    from: `gold_guideline_values gv
  ${BRANCH_JOIN("gv.branch_id")}`,
    branchColumn: "gv.branch_id",
    dateField: "effective_from",
    defaultColumns: ["effective_from", "value_per_gram", "remarks"],
    defaultMeasure: "value_per_gram",
    fields: [
      date("effective_from", "gv.effective_from", "Effective From", ["effective from", "date", "from date"]),
      month("gv.effective_from"),
      text("remarks", "gv.remarks", "Remarks", ["remarks"]),
      BRANCH_FIELD,
      money("value_per_gram", "gv.value_per_gram", "Value / gram", ["value", "rate", "value per gram"], "MAX"),
      count("gv.id", "No. of Revisions"),
    ],
  },

  // ======================= GOLD APPRAISERS =======================
  {
    key: "appraisers",
    label: "Gold Appraisers",
    synonyms: ["appraiser", "appraisers", "appraiser wise", "jewel appraiser", "gold appraiser", "appraiser licence", "appraiser license"],
    from: `appraiser_master am
  LEFT JOIN LATERAL (
    SELECT COUNT(DISTINCT ls.loan_application_id) AS loans, SUM(COALESCE(g.net_weight_grams,0)) AS net_weight
      FROM security_gold_details g
      JOIN loan_securities ls ON ls.id = g.security_id AND ls.branch_id = am.branch_id AND COALESCE(ls.is_deleted, false) = false
     WHERE g.appraiser_name = am.appraiser_name AND COALESCE(g.appraiser_license_no, '') = COALESCE(am.license_no, '')
  ) ap ON true
  ${BRANCH_JOIN("am.branch_id")}`,
    branchColumn: "am.branch_id",
    dateField: "license_valid_till",
    defaultColumns: ["appraiser_code", "appraiser_name", "license_no", "license_valid_till", "mobile", "status", "loans", "net_weight"],
    defaultMeasure: "loans",
    fields: [
      text("appraiser_code", "TRIM(am.appraiser_code)", "Code", ["appraiser code", "code"]),
      text("appraiser_name", "TRIM(am.appraiser_name)", "Appraiser", ["appraiser name", "appraiser wise", "name"]),
      text("license_no", "TRIM(am.license_no)", "Licence No", ["licence no", "license no"]),
      text("mobile", "TRIM(am.mobile_no)", "Mobile", ["mobile", "phone"]),
      text("status", "UPPER(TRIM(am.status))", "Status", ["status"]),
      BRANCH_FIELD,
      date("license_valid_till", "am.license_valid_till", "Licence Valid Till", ["valid till", "licence expiry", "license expiry", "expiry", "expiring"]),
      { key: "loans", sql: "COALESCE(ap.loans,0)", label: "Gold Loans Appraised", type: "number", aggregate: "SUM", unit: "num", synonyms: ["loans", "loans appraised", "appraised"] },
      { key: "net_weight", sql: "COALESCE(ap.net_weight,0)", label: "Net Wt (g)", type: "number", aggregate: "SUM", unit: "g", synonyms: ["weight", "net weight"] },
      count("am.appraiser_id", "No. of Appraisers"),
    ],
  },
]
