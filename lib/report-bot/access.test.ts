// Personal data in the Report Bot: who sees what, enforced in the SQL itself.
import { describe, expect, it } from "vitest"
import { applyAccess, decideLevel, fieldSql, maskAadhaar, maskPan, redactSpec, redactText } from "./access"
import { applyPost, buildSQL, COMPUTE_KEY } from "./builder"
import { getDataset, CATALOG } from "./catalog"
import { parseQuestion } from "./parser"
import { extractIds } from "./person-parse"
import { profileRequest } from "./member-profile"
import type { ReportSpec } from "./spec"

const loans = getDataset("loans")
const TODAY = new Date("2026-11-25")
const parse = (q: string, previous?: ReportSpec) => {
  const r = parseQuestion(q, { branch: ["Gobichettipalayam"] }, TODAY, {}, previous)
  if ("ask" in r) throw new Error(r.ask)
  return r.spec
}
const KYC_STATEMENT = parse("gold loan outstanding with aadhaar, pan and address")

const NONE = { canViewKyc: false, canUnmask: false }
const VIEW = { canViewKyc: true, canUnmask: false }
const UNMASK = { canViewKyc: true, canUnmask: true }

describe("decideLevel", () => {
  it("no KYC permission → none, whatever is asked", () => {
    expect(decideLevel(NONE, {})).toEqual({ level: "none" })
    expect(decideLevel(NONE, { reveal: true }, "KYC re-verification for renewal")).toEqual({ level: "none" })
  })
  it("view permission → masked; asking to unmask without the permission stays masked, with a note", () => {
    expect(decideLevel(VIEW, {})).toEqual({ level: "masked" })
    const d = decideLevel(VIEW, { reveal: true }, "KYC re-verification for renewal")
    expect(d).toMatchObject({ level: "masked" })
    expect("note" in d && d.note).toBeTruthy()
  })
  it("unmask needs the permission AND a real purpose", () => {
    expect(decideLevel(UNMASK, {})).toEqual({ level: "masked" })
    expect(decideLevel(UNMASK, { reveal: true })).toMatchObject({ needPurpose: true })
    expect(decideLevel(UNMASK, { reveal: true }, "ok")).toMatchObject({ needPurpose: true })
    expect(decideLevel(UNMASK, { reveal: true }, "KYC re-verification for gold loan renewal")).toEqual({ level: "full" })
  })
})

describe("no KYC access (acceptance 14)", () => {
  const { spec, withheld, blocked } = applyAccess(KYC_STATEMENT, loans, "none")
  it("withholds Aadhaar / PAN / address but still runs the loan report", () => {
    expect(blocked).toBeUndefined()
    expect(withheld).toEqual(expect.arrayContaining(["Aadhaar No", "PAN", "Address"]))
    expect(spec.columns).not.toContain("aadhaar")
    expect(spec.columns).toContain("total_outstanding")
    const b = buildSQL(spec, [7], { kyc: "none" })
    expect(b.headers.map((h) => h.key)).not.toEqual(expect.arrayContaining(["aadhaar"]))
    expect(b.sql).not.toMatch(/aadhaar_no|pan_no|house_no/)
  })
  it("the builder refuses personal data at level none even if a spec asks for it directly", () => {
    expect(() => buildSQL(KYC_STATEMENT, [7], { kyc: "none" })).toThrow(/restricted/)
    expect(() => buildSQL(KYC_STATEMENT, [7])).toThrow(/restricted/) // default is none
  })
  it("refuses a search by Aadhaar / PAN instead of listing everyone", () => {
    const r = applyAccess(parse("loan details for aadhaar 1234 5678 9012"), loans, "none")
    expect(r.blocked).toMatch(/needs KYC access/)
    expect(() => buildSQL(parse("loan details of pan ABCDE1234F"), [7], { kyc: "none" })).toThrow(/needs KYC access/)
  })
})

describe("masked (default with KYC view)", () => {
  const b = buildSQL(applyAccess(KYC_STATEMENT, loans, "masked").spec, [7], { kyc: "masked" })
  it("masks in the query: last 4 of Aadhaar / PAN, locality-only address", () => {
    expect(b.sql).toContain("'XXXX-XXXX-' || RIGHT(")
    expect(b.sql).toContain("'XXXXXX' || RIGHT(UPPER(TRIM(ky.pan_no)), 4)")
    expect(b.sql).not.toMatch(/ca\.house_no|ca\.street/)
    expect(b.sql).not.toMatch(/SUBSTR\(regexp_replace/) // the full Aadhaar format
  })
  it("full values only at level full", () => {
    const full = buildSQL(KYC_STATEMENT, [7], { kyc: "full" }).sql
    expect(full).toMatch(/SUBSTR\(regexp_replace/)
    expect(full).toMatch(/ca\.house_no/)
  })
  it("person first, then the loan as on the screens", () => {
    const keys = b.headers.map((h) => h.key)
    expect(keys.slice(0, 5)).toEqual(["membership_no", "member_name", "aadhaar", "pan", "address"])
    expect(keys.indexOf("opened_on")).toBeLessThan(keys.indexOf("sanction_date"))
    expect(keys.indexOf("outstanding")).toBeLessThan(keys.indexOf("total_outstanding"))
  })
})

describe("search by Aadhaar / PAN (acceptance 8, 9)", () => {
  it("exact match on the normalised number, sent as a bind parameter", () => {
    const spec = applyAccess(parse("loan details for aadhaar 1234-5678-9012"), loans, "masked").spec
    const b = buildSQL(spec, [7], { kyc: "masked" })
    expect(b.sql).not.toContain("123456789012")
    expect(b.params).toContain("123456789012")
    expect(b.sql).toMatch(/regexp_replace\(COALESCE\(ky\.aadhaar_no::text, ''\), '\\D', '', 'g'\) = \$\d+::text/)
  })
  it("no partial / pattern search (no enumeration)", () => {
    const spec: ReportSpec = { dataset: "loans", groupBy: [], columns: [], filters: [{ field: "aadhaar", op: "ILIKE", value: "1234%" }] }
    expect(applyAccess(spec, loans, "masked").blocked).toMatch(/complete number/)
    expect(() => buildSQL(spec, [7], { kyc: "masked" })).toThrow(/complete number/)
  })
  it("never grouped or sorted on", () => {
    expect(() => buildSQL({ dataset: "loans", groupBy: ["aadhaar"], columns: [], filters: [] }, [7], { kyc: "full" })).toThrow(/grouped/)
    expect(() => buildSQL({ dataset: "loans", groupBy: [], columns: ["aadhaar"], filters: [], sort: { field: "aadhaar", dir: "ASC" } }, [7], { kyc: "full" })).toThrow(/sorted/)
  })
  it("extractIds takes the numbers out before amounts / spelling see them", () => {
    expect(extractIds("loans of aadhaar no: 1234 5678 9012").filters).toEqual([{ field: "aadhaar", op: "=", value: "123456789012" }])
    expect(extractIds("fd of pan abcde1234f").filters).toEqual([{ field: "pan", op: "=", value: "ABCDE1234F" }])
    expect(extractIds("loans above 123456789012").filters).toEqual([]) // a bare 12-digit run is not an Aadhaar
  })
  it("a member lookup by Aadhaar / PAN goes to the profile", () => {
    expect(profileRequest("aadhaar 1234 5678 9012")).toEqual({ aadhaar: "123456789012" })
    expect(profileRequest("member profile of PAN ABCDE1234F")).toEqual({ pan: "ABCDE1234F" })
    expect(profileRequest("loans of pan ABCDE1234F")).toBeNull() // a loan list, not a profile
  })
})

describe("branch scope (acceptance 15)", () => {
  it("every query is limited to the session's branches, including module subqueries", () => {
    for (const q of ["gold loan outstanding with aadhaar", "show members with overdue gold loans along with their contact and address details", "savings accounts with address"]) {
      const b = buildSQL(parse(q), [7], { kyc: "masked" })
      expect(b.params[0]).toEqual([7])
      expect(b.sql).toMatch(/\.branch_id = ANY\(\$1::bigint\[\]\)\n/)
      if (/gl ON/.test(b.sql)) expect(b.sql).toMatch(/la\.branch_id = ANY\(\$1::bigint\[\]\) AND COALESCE\(la\.loan_outstanding/)
    }
  })
  it("a branch name counts only with the word branch — the same town as a village stays a village", () => {
    const r = parseQuestion("now for Bhavani", { branch: ["Bhavani"], village: ["Bhavani"] }, TODAY, {}, KYC_STATEMENT)
    if ("ask" in r) throw new Error(r.ask)
    expect(r.spec.filters).toContainEqual({ field: "village", op: "=", value: "Bhavani" })
    expect(r.spec.filters.some((f) => f.field === "branch")).toBe(false)
    const b = parseQuestion("only Bhavani branch", { branch: ["Bhavani"], village: ["Bhavani"] }, TODAY, {}, KYC_STATEMENT)
    if ("ask" in b) throw new Error(b.ask)
    expect(b.spec.filters).toContainEqual({ field: "branch", op: "=", value: "Bhavani" })
    expect(b.spec.filters.some((f) => f.field === "village")).toBe(false)
  })
  it("a branch named in a question becomes a filter the route checks against the user's access", () => {
    const spec = parse("show only Gobichettipalayam branch", KYC_STATEMENT)
    expect(spec.filters).toContainEqual({ field: "branch", op: "=", value: "Gobichettipalayam" })
  })
})

describe("one row per loan / member (acceptance 10, no duplicates)", () => {
  it("customer, address and KYC are each one row (LATERAL … LIMIT 1)", () => {
    const sql = buildSQL(KYC_STATEMENT, [7], { kyc: "masked" }).sql
    expect(sql).toMatch(/LATERAL \(\s*SELECT \* FROM customers x[\s\S]*?LIMIT 1\s*\) c ON true/)
    expect(sql).toMatch(/LATERAL \(\s*SELECT \* FROM customer_address x[\s\S]*?LIMIT 1\s*\) ca ON true/)
    expect(sql).toMatch(/customer_kycdetails k[\s\S]*?LIMIT 1\s*\) ky ON true/)
    expect(sql).not.toMatch(/JOIN customers c ON/)
  })
  it("no catalog dataset joins customers or addresses without the one-row rule", () => {
    for (const ds of CATALOG) {
      expect(ds.from, ds.key).not.toMatch(/JOIN customers c ON|customer_address x WHERE x\.customer_code = m\.customer_code LIMIT 1/)
    }
  })
  it("members with several gold loans are one row each (member-level rollup)", () => {
    const sql = buildSQL(parse("show all members who have gold loans with outstanding balances"), [7], { kyc: "masked" }).sql
    expect(sql).toMatch(/GROUP BY 1, 2\s*\) gl ON/)
  })
  it("every member-bearing report offers the personal-data columns", () => {
    for (const key of ["loans", "savings", "deposits", "members", "lockers", "loan_txns"]) {
      expect(getDataset(key).fields.map((f) => f.key), key).toEqual(expect.arrayContaining(["aadhaar", "pan", "address"]))
    }
  })
})

describe("worked-out columns (Loan Collection figures)", () => {
  it("are filled in by the app: the query carries the loan key, never a formula", () => {
    const b = buildSQL(KYC_STATEMENT, [7], { kyc: "masked" })
    expect(b.compute?.fields).toEqual(["interest_outstanding", "penal_outstanding", "total_outstanding"])
    expect(b.sql).toContain(`la.loan_application_id::text AS "${COMPUTE_KEY}"`)
    expect(b.sql).not.toMatch(/sanctioned_amount\s*-/) // outstanding is never sanctioned − collections
  })
  it("filter / sort on them after they are filled in; the query returns every row", () => {
    const spec = { ...KYC_STATEMENT, filters: [...KYC_STATEMENT.filters, { field: "total_outstanding", op: ">" as const, value: 100 }], sort: { field: "total_outstanding", dir: "DESC" as const }, limit: 2 }
    const b = buildSQL(spec, [7], { kyc: "masked" })
    expect(b.sql).toMatch(/LIMIT 5000$/)
    expect(b.sql).not.toMatch(/ORDER BY "total_outstanding"/)
    const rows = [{ total_outstanding: 50 }, { total_outstanding: 300 }, { total_outstanding: null }, { total_outstanding: 200 }, { total_outstanding: 900 }]
    expect(applyPost(rows, b.post!)).toEqual([{ total_outstanding: 900 }, { total_outstanding: 300 }])
  })
  it("a filter on a worked-out column always works it out (never silently ignored)", () => {
    const b = buildSQL({ dataset: "loans", groupBy: [], columns: [], filters: [{ field: "penal_outstanding", op: ">", value: 0 }] }, [7])
    expect(b.compute?.fields).toContain("penal_outstanding")
    expect(b.post?.filters).toEqual([{ field: "penal_outstanding", op: ">", value: 0 }])
  })
  it("grouped reports refuse them with a clear message", () => {
    expect(() => buildSQL({ dataset: "loans", groupBy: ["scheme"], columns: ["interest_outstanding"], filters: [] }, [7])).toThrow(/loan by loan/)
  })
})

describe("member change history: KYC / address edits", () => {
  const f = getDataset("member_changes").fields.find((x) => x.key === "old_value")!
  it("restricted without KYC access, masked with it", () => {
    expect(fieldSql(f, "none")).toContain("'(restricted)'")
    expect(fieldSql(f, "masked")).toContain("'XXXX' || RIGHT(")
    expect(applyAccess({ dataset: "member_changes", groupBy: [], columns: [], filters: [] }, getDataset("member_changes"), "none").withheld).toEqual([])
  })
})

describe("redaction", () => {
  it("logs never hold a typed Aadhaar / PAN", () => {
    expect(redactText("loans of aadhaar 1234 5678 9012 and pan ABCDE1234F")).toBe("loans of aadhaar XXXX-XXXX-9012 and pan XXXXXX234F")
    expect(redactText("loans above 1,00,000")).toBe("loans above 1,00,000")
    const s = redactSpec(parse("loan details for aadhaar 1234 5678 9012"), loans)
    expect(s.filters.find((x) => x.field === "aadhaar")!.value).toBe("XXXX-XXXX-9012")
  })
  it("mask helpers", () => {
    expect(maskAadhaar("1234-5678-9012")).toBe("XXXX-XXXX-9012")
    expect(maskPan("abcde1234f")).toBe("XXXXXX234F")
  })
})
