// Mandatory-field rules for the customer / member form (Personal Details →
// Address → KYC Details). Shared by Create Customer, Edit Member and both APIs
// (POST /api/customers/create, PUT /api/members/profile) so the browser and the
// server apply the same rules.
//
// Field keys are the Edit Member names (MEMBER_EDIT_SECTIONS); Create Customer
// maps its own keys to these with createFormToMemberFields().

import { dobError, type CustomerAgeLimits } from "@/lib/customer-age"

export type FieldErrors = Record<string, string>

/**
 * Date of birth rule inputs (lib/customer-age.ts): the business date and the configured age
 * limits. Without them only "required" is checked. savedDob: the stored date of an existing
 * customer, accepted unchanged.
 */
export type DobRuleOptions = { asOf?: string | null; ageLimits?: CustomerAgeLimits | null; savedDob?: string | null }

/** Default annual income (₹) at or above which PAN is mandatory, when the branch has not set one. */
export const DEFAULT_PAN_INCOME_LIMIT = 250000

const DIGITS_10 = /^\d{10}$/
const DIGITS_6 = /^\d{6}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const s = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim())

// ── Conditions ──────────────────────────────────────────────────────────────

export const isSpouseRequired = (maritalStatus: unknown) => s(maritalStatus).toLowerCase() === "married"

/** PAN is mandatory when the annual income reaches the bank's limit (no limit set → never). */
export function isPanRequired(annualIncome: unknown, limit: number | null | undefined): boolean {
  if (limit === null || limit === undefined || !Number.isFinite(limit)) return false
  const raw = s(annualIncome)
  if (!raw) return false
  const income = Number(raw)
  return Number.isFinite(income) && income >= limit
}

export const isRationCardTypeRequired = (rationNo: unknown) => s(rationNo) !== ""
export const isOtherDocumentNoRequired = (otherDocumentName: unknown) => s(otherDocumentName) !== ""

// ── Personal Details ────────────────────────────────────────────────────────

export const PERSONAL_REQUIRED: readonly [string, string][] = [
  ["date_of_birth", "Date of Birth"],
  ["gender", "Gender"],
  ["marital_status", "Marital Status"],
  ["occupation", "Occupation"],
]

export function personalFieldErrors(d: Record<string, unknown>, dobRules: DobRuleOptions = {}): FieldErrors {
  const e: FieldErrors = {}
  for (const [k, label] of PERSONAL_REQUIRED) if (!s(d[k])) e[k] = `${label} is required`
  if (!e.date_of_birth && dobRules.ageLimits) {
    const err = dobError(s(d.date_of_birth), { asOf: dobRules.asOf, limits: dobRules.ageLimits, unchangedFrom: dobRules.savedDob })
    if (err) e.date_of_birth = err
  }
  if (isSpouseRequired(d.marital_status) && !s(d.spouse_name)) e.spouse_name = "Spouse Name is required"
  return e
}

// ── Address ─────────────────────────────────────────────────────────────────

export const ADDRESS_FIELDS: readonly [string, string][] = [
  ["house_no", "House / Door No."],
  ["street", "Street / Area"],
  ["village", "Revenue Village"],
  ["thaluk", "Taluk"],
  ["district", "District"],
  ["state", "State"],
  ["pincode", "PIN Code"],
  ["phone_no", "Phone"],
]

function addressBlockErrors(d: Record<string, unknown>, prefix: "" | "permanent_", e: FieldErrors) {
  const where = prefix ? "Permanent" : "Current"
  for (const [k, label] of ADDRESS_FIELDS) {
    const key = prefix + k
    const val = s(d[key])
    if (!val) e[key] = `${where} ${label} is required`
    else if (k === "pincode" && !DIGITS_6.test(val)) e[key] = `${where} PIN Code must be exactly 6 digits`
    else if (k === "phone_no" && !DIGITS_10.test(val)) e[key] = `${where} Phone must be exactly 10 digits`
  }
}

/**
 * Current address always; permanent address unless "Same as Current Address" is ticked.
 * Alternate mobile and email are optional but checked when entered (they live in
 * the Personal section of Edit Member, so pass them only where the form shows them).
 */
export function addressFieldErrors(
  d: Record<string, unknown>,
  opts: { sameAsCurrent?: boolean; checkContact?: boolean } = {}
): FieldErrors {
  const e: FieldErrors = {}
  addressBlockErrors(d, "", e)
  if (!opts.sameAsCurrent) addressBlockErrors(d, "permanent_", e)
  if (opts.checkContact) Object.assign(e, contactFieldErrors(d))
  return e
}

/** Alternate mobile / email: optional, format checked when entered. */
export function contactFieldErrors(d: Record<string, unknown>): FieldErrors {
  const e: FieldErrors = {}
  const alt = s(d.alt_mobile_no)
  if (alt && !DIGITS_10.test(alt)) e.alt_mobile_no = "Alternate Mobile must be exactly 10 digits"
  const email = s(d.email)
  if (email && !EMAIL.test(email)) e.email = "Email Address is not valid"
  return e
}

/** Copies the current address into the permanent one ("Same as Current Address"). */
export function withPermanentFromCurrent<T extends Record<string, unknown>>(d: T): T {
  const out: Record<string, unknown> = { ...d }
  for (const [k] of ADDRESS_FIELDS) out[`permanent_${k}`] = d[k]
  return out as T
}

/** True when every permanent address field matches the (filled) current address. */
export function permanentMatchesCurrent(d: Record<string, unknown>): boolean {
  return ADDRESS_FIELDS.every(([k]) => s(d[k]) !== "" && s(d[k]) === s(d[`permanent_${k}`]))
}

// ── KYC Details ─────────────────────────────────────────────────────────────

/**
 * Required KYC documents. Formats (Aadhaar checksum, PAN pattern, passport…)
 * are checked separately by member-profile-validation.
 * - aadhaar_no: required when requireAadhaar (Create Customer; Aadhaar cannot be edited later)
 * - pan_no: required when annual income reaches panIncomeLimit
 */
export function kycFieldErrors(
  d: Record<string, unknown>,
  opts: { requireAadhaar?: boolean; annualIncome?: unknown; panIncomeLimit?: number | null } = {}
): FieldErrors {
  const e: FieldErrors = {}
  if (opts.requireAadhaar && !s(d.aadhaar_no).replace(/[\s-]/g, "")) e.aadhaar_no = "Aadhaar is required"
  if (isPanRequired(opts.annualIncome, opts.panIncomeLimit) && !s(d.pan_no)) {
    e.pan_no = `PAN Card is required when annual income is ₹${Number(opts.panIncomeLimit).toLocaleString("en-IN")} or more`
  }
  if (isRationCardTypeRequired(d.ration_no) && !s(d.ration_card_type)) e.ration_card_type = "Ration Card Type is required"
  if (isOtherDocumentNoRequired(d.other_document_name) && !s(d.other_document_no))
    e.other_document_no = "Others – Document number is required"
  return e
}

export const firstError = (e: FieldErrors): string | null => Object.values(e)[0] ?? null

// ── Create Customer key mapping ─────────────────────────────────────────────

/** Create Customer form / POST body keys → Edit Member keys used by the rules above. */
export function createFormToMemberFields(c: Record<string, unknown>): Record<string, string> {
  const pick = (...keys: string[]) => {
    for (const k of keys) if (c[k] !== undefined && c[k] !== null) return s(c[k])
    return ""
  }
  return {
    date_of_birth: pick("dob", "date_of_birth"),
    gender: pick("gender"),
    marital_status: pick("marital_status"),
    occupation: pick("occupation"),
    spouse_name: pick("spouse_name"),
    house_no: pick("house_no"),
    street: pick("street"),
    village: pick("village"),
    thaluk: pick("taluk", "thaluk"),
    district: pick("district"),
    state: pick("state"),
    pincode: pick("pin_code", "pincode"),
    phone_no: pick("phone", "phone_no"),
    permanent_house_no: pick("permanant_house_no", "permanent_house_no"),
    permanent_street: pick("permanant_street", "permanent_street"),
    permanent_village: pick("permanant_village", "permanent_village"),
    permanent_thaluk: pick("permanant_taluk", "permanent_taluk", "permanent_thaluk"),
    permanent_district: pick("permanant_district", "permanent_district"),
    permanent_state: pick("permanant_state", "permanent_state"),
    permanent_pincode: pick("permanant_pin_code", "permanent_pin_code", "permanent_pincode"),
    permanent_phone_no: pick("permanant_phone", "permanent_phone", "permanent_phone_no"),
    alt_mobile_no: pick("alt_phone", "alt_mobile_no"),
    email: pick("email"),
    aadhaar_no: pick("aadhar_id", "aadhaar_no"),
    pan_no: pick("pan_card_number", "pan_no"),
    ration_no: pick("ration_no"),
    ration_card_type: pick("ration_card_type"),
    other_document_name: pick("other_document_name"),
    other_document_no: pick("other_document_no"),
    annual_income: pick("anual_income", "annual_income"),
  }
}

export type CustomerStep = "personal" | "address" | "kyc"

/** All errors of one Create Customer step, keyed by Edit Member field names. */
export function createCustomerStepErrors(
  step: CustomerStep,
  m: Record<string, string>,
  opts: { sameAsCurrent?: boolean; panIncomeLimit?: number | null } & DobRuleOptions
): FieldErrors {
  if (step === "personal") return personalFieldErrors(m, { asOf: opts.asOf, ageLimits: opts.ageLimits })
  if (step === "address") return addressFieldErrors(m, { sameAsCurrent: opts.sameAsCurrent, checkContact: true })
  return kycFieldErrors(m, { requireAadhaar: true, annualIncome: m.annual_income, panIncomeLimit: opts.panIncomeLimit })
}
