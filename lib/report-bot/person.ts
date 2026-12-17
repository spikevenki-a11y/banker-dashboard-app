// The member as a person: one customer row, the current address and the KYC record, joined the
// same way in every report, and the personal-data columns (Aadhaar, PAN, address) every report
// about members gets.
//
// One row per member, never more:
//   customers         can hold a customer code in more than one branch → the member's branch first,
//                     then the latest edit (the rule Proforma 4 / 9 use)
//   customer_address  one row per customer, present address in house_no … pincode and the
//                     permanent one in permanent_*; inactive / older rows lose (Proforma 9's rule)
//   customer_kycdetails  the active record first
// Each is a LATERAL … LIMIT 1, so a second address or KYC row can never double a loan or a total.
//
// Personal data is classed `sensitive` (see catalog-types.ts): the builder reads the masked,
// full or "none" SQL for the user's KYC access, so the database only ever returns what the user
// may see — hiding a column in the browser is never the control.
import type { Dataset, Field, LazyJoin } from "./catalog-types"

/** customers + current address for the member row `m` */
export const PERSON_JOIN = `
  LEFT JOIN LATERAL (
    SELECT * FROM customers x WHERE x.customer_code = m.customer_code
     ORDER BY (x.branch_id = m.branch_id) DESC NULLS LAST, x.updated_at DESC NULLS LAST LIMIT 1
  ) c ON true
  LEFT JOIN LATERAL (
    SELECT * FROM customer_address x WHERE x.customer_code = m.customer_code
     ORDER BY COALESCE(x.is_active, true) DESC, (x.branch_id = m.branch_id) DESC NULLS LAST, x.updated_at DESC NULLS LAST LIMIT 1
  ) ca ON true`

/** member of a record (loan, account …) by membership no + branch, then the person */
export const MEMBER_JOIN = (alias: string) => `
  LEFT JOIN memberships m ON m.membership_no::text = ${alias}.membership_no::text AND m.branch_id = ${alias}.branch_id${PERSON_JOIN}`

/** the member's KYC record, read only when an Aadhaar / PAN column or search needs it */
export const kycJoinSql = (alias = "ky") => `LEFT JOIN LATERAL (
    SELECT k.aadhaar_no, k.pan_no, k.ration_no FROM customer_kycdetails k
     WHERE k.customer_code = m.customer_code ORDER BY k.is_active DESC NULLS LAST LIMIT 1
  ) ${alias} ON true`
export const KYC_JOIN: LazyJoin = { key: "ky", sql: kycJoinSql("ky") }

// ---------------------------------------------------------------------------
// personal-data columns
// ---------------------------------------------------------------------------
const blank = (col: string) => `NULLIF(TRIM(${col}::text), '')`
const digits = (col: string) => `regexp_replace(COALESCE(${col}::text, ''), '\\D', '', 'g')`
/** comma-joined, blanks skipped; NULL when nothing is recorded */
const joinParts = (cols: string[]) => `NULLIF(CONCAT_WS(', ', ${cols.map(blank).join(", ")}), '')`

const LOCALITY = ["village", "thaluk", "district", "state", "pincode"]

export function personFields(kyc = "ky", addr = "ca"): Field[] {
  const aadhaarDigits = digits(`${kyc}.aadhaar_no`)
  const aadhaarMasked = `CASE WHEN ${blank(`${kyc}.aadhaar_no`)} IS NULL THEN NULL ELSE 'XXXX-XXXX-' || RIGHT(${aadhaarDigits}, 4) END`
  const panMasked = `CASE WHEN ${blank(`${kyc}.pan_no`)} IS NULL THEN NULL ELSE 'XXXXXX' || RIGHT(UPPER(TRIM(${kyc}.pan_no)), 4) END`
  // masked address = locality only (village … pincode); the house no and street need unmask access
  const present = (cols: string[]) => joinParts(cols.map(c => `${addr}.${c}`))
  const permanent = (cols: string[]) => joinParts(cols.map(c => `${addr}.permanent_${c}`))
  const kycJoins = kyc === "ky" ? ["ky"] : undefined
  return [
    {
      key: "aadhaar", label: "Aadhaar No", type: "text", joins: kycJoins, sql: aadhaarMasked,
      synonyms: ["aadhaar", "aadhar", "adhaar", "adhar", "aadhaar no", "aadhar no", "aadhaar number", "aadhar number", "aadhaar card", "uid", "ஆதார்"],
      sensitive: {
        kind: "aadhaar", masked: aadhaarMasked,
        full: `CASE WHEN ${blank(`${kyc}.aadhaar_no`)} IS NULL THEN NULL ELSE SUBSTR(${aadhaarDigits},1,4) || '-' || SUBSTR(${aadhaarDigits},5,4) || '-' || SUBSTR(${aadhaarDigits},9) END`,
        search: aadhaarDigits, normalize: "digits",
      },
    },
    {
      key: "pan", label: "PAN", type: "text", joins: kycJoins, sql: panMasked,
      synonyms: ["pan", "pan no", "pan number", "pan card", "pan card no"],
      sensitive: { kind: "pan", masked: panMasked, full: `UPPER(TRIM(${kyc}.pan_no))`, search: `UPPER(TRIM(COALESCE(${kyc}.pan_no, '')))`, normalize: "upper" },
    },
    {
      key: "address", label: "Address", type: "text", sql: present(LOCALITY),
      synonyms: ["address", "addresses", "present address", "current address", "communication address", "residential address", "residence", "door no", "street", "mugavari", "முகவரி"],
      sensitive: { kind: "address", masked: present(LOCALITY), full: present(["house_no", "street", ...LOCALITY]) },
    },
    {
      key: "permanent_address", label: "Permanent Address", type: "text", sql: permanent(LOCALITY),
      synonyms: ["permanent address", "native address", "native"],
      sensitive: { kind: "address", masked: permanent(LOCALITY), full: permanent(["house_no", "street", ...LOCALITY]) },
    },
  ]
}

/** Old / new value of a member edit: KYC and address edits are personal data too */
export function editValueField(key: string, col: string, label: string, synonyms: string[]): Field {
  const masked = `CASE WHEN LOWER(h.section) = 'kyc' AND ${blank(col)} IS NOT NULL THEN 'XXXX' || RIGHT(TRIM(${col}::text), 4)
             WHEN LOWER(h.section) = 'address' AND h.field_name IN ('house_no','street','permanent_house_no','permanent_street') AND ${blank(col)} IS NOT NULL THEN '(masked)'
             ELSE ${col}::text END`
  return {
    key, label, type: "text", synonyms, sql: masked,
    sensitive: {
      kind: "kyc_history", masked, full: `${col}::text`,
      none: `CASE WHEN LOWER(h.section) IN ('kyc','address') THEN '(restricted)' ELSE ${col}::text END`,
    },
  }
}

/** Columns that describe the person, shown first and in this order whenever personal data is in a list */
export const PERSON_ORDER = ["membership_no", "member_name", "father_name", "aadhaar", "pan", "mobile", "address", "permanent_address"]

/**
 * Give a dataset the personal-data columns when it has a member (m + c + ca joined).
 * Reused by every module — loans, savings, deposits, lockers, members, sureties …
 */
export function withPersonFields(ds: Dataset): Dataset {
  const hasPerson = ds.fields.some(f => f.key === "member_name" && f.sql === "c.full_name") && /\)\s*ca ON true/.test(ds.from)
  if (!hasPerson || ds.fields.some(f => f.key === "aadhaar")) return ds
  const joins = ds.joins ?? []
  return {
    ...ds,
    joins: joins.some(j => j.key === "ky") ? joins : [...joins, KYC_JOIN],
    fields: [...ds.fields, ...personFields("ky", "ca")],
  }
}

/** Gold loan = a gold security is pledged, or the scheme is a jewel / gold scheme (as loans.gold_loan) */
export const GOLD_SCHEME = (ls: string) => `(${ls}.scheme_name ILIKE '%JEWEL%' OR ${ls}.scheme_name ILIKE '%GOLD%' OR ${ls}.scheme_name LIKE '%நகை%')`
export const HAS_GOLD_SECURITY = (la: string) => `EXISTS (
        SELECT 1 FROM loan_securities sec JOIN security_gold_details gd ON gd.security_id = sec.id
         WHERE sec.loan_application_id = ${la}.loan_application_id AND sec.branch_id = ${la}.branch_id AND COALESCE(sec.is_deleted, false) = false)`
