// Customer date of birth and age rules (pure; shared by Create Customer, Edit Member,
// POST /api/customers/create and PUT /api/members/profile so both sides apply the same rules).
//
// - Dates are calendar dates (YYYY-MM-DD) compared as strings: no Date objects, so no
//   time zone can shift a day.
// - "Today" is the ERP's business date (session.businessDate), never the browser's or the
//   server's clock.
// - The age limits come from Configurations → Customer Age Validation
//   (config_settings customer_min_age / customer_max_age); defaults 18 and 120.

import { calculateAge } from "@/lib/member-age"

export interface CustomerAgeLimits {
  min: number
  max: number
}

export const DEFAULT_CUSTOMER_AGE_LIMITS: CustomerAgeLimits = { min: 18, max: 120 }

/** Highest value an administrator may configure for either limit. */
export const MAX_CONFIGURABLE_AGE = 150

export const CUSTOMER_AGE_SETTING_IDS = { min: "customer_min_age", max: "customer_max_age" } as const

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isIsoDate(value: unknown): value is string {
  const m = typeof value === "string" ? ISO_DATE.exec(value) : null
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (y < 1800 || mo < 1 || mo > 12 || d < 1) return false
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  return d <= daysInMonth
}

/** First 10 characters of a business date ("2026-12-18" or "2026-12-18T…"), or "" when unusable. */
export function businessDay(value: unknown): string {
  const s = typeof value === "string" ? value.slice(0, 10) : ""
  return isIsoDate(s) ? s : ""
}

/**
 * Completed years on the business date (the birthday counts once it is reached).
 * null when the date of birth or business date is missing or invalid, or the date of birth
 * is after the business date: a negative age is never returned.
 */
export function customerAge(dob: unknown, asOf: unknown): number | null {
  const day = businessDay(asOf)
  if (!isIsoDate(dob) || !day || dob > day) return null
  return calculateAge(dob, day)
}

export const dobMessages = {
  invalid: "Enter a valid Date of Birth.",
  future: "Date of Birth cannot be in the future.",
  tooYoung: (min: number) => `Customer must be at least ${min} years old.`,
  tooOld: (max: number) => `Customer age cannot exceed ${max} years.`,
}

/**
 * The error for a date of birth, or null when it is acceptable.
 * Empty dates are not checked here (the required-field rule reports them).
 * `unchangedFrom`: the date already stored for an existing customer. When the date is not
 * being changed it is accepted as it is, so an edit of other details never fails because a
 * historical date of birth falls outside limits configured later.
 */
export function dobError(
  dob: unknown,
  opts: { asOf: unknown; limits: CustomerAgeLimits; unchangedFrom?: string | null },
): string | null {
  const value = typeof dob === "string" ? dob.trim() : ""
  if (!value) return null
  if (opts.unchangedFrom && value === opts.unchangedFrom.slice(0, 10)) return null
  if (!isIsoDate(value)) return dobMessages.invalid
  const day = businessDay(opts.asOf)
  if (!day) return null // business date unknown (not loaded yet): the server checks on save
  if (value > day) return dobMessages.future
  const age = calculateAge(value, day)
  if (age === null) return dobMessages.invalid
  if (age < opts.limits.min) return dobMessages.tooYoung(opts.limits.min)
  if (age > opts.limits.max) return dobMessages.tooOld(opts.limits.max)
  return null
}

const toWhole = (v: unknown): number | null => {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""
  if (!/^\d+$/.test(s)) return null
  return Number(s)
}

/** Validates limits an administrator entered. Returns the limits, or field errors. */
export function validateAgeLimits(
  min: unknown,
  max: unknown,
): { ok: true; limits: CustomerAgeLimits } | { ok: false; errors: { min?: string; max?: string } } {
  const errors: { min?: string; max?: string } = {}
  const lo = toWhole(min)
  const hi = toWhole(max)
  const check = (n: number | null, label: string) =>
    n === null || n < 1
      ? `${label} must be a positive whole number.`
      : n > MAX_CONFIGURABLE_AGE
        ? `${label} cannot be more than ${MAX_CONFIGURABLE_AGE}.`
        : undefined
  errors.min = check(lo, "Minimum Customer Age")
  errors.max = check(hi, "Maximum Customer Age")
  if (!errors.min && !errors.max && lo! > hi!) errors.min = "Minimum Customer Age cannot be more than Maximum Customer Age."
  if (errors.min || errors.max) {
    return { ok: false, errors: Object.fromEntries(Object.entries(errors).filter(([, v]) => v)) }
  }
  return { ok: true, limits: { min: lo!, max: hi! } }
}

/** Limits from stored setting values; anything missing or invalid falls back to the defaults. */
export function limitsFromSettings(values: Partial<Record<string, unknown>>): CustomerAgeLimits {
  const r = validateAgeLimits(values[CUSTOMER_AGE_SETTING_IDS.min], values[CUSTOMER_AGE_SETTING_IDS.max])
  return r.ok ? r.limits : { ...DEFAULT_CUSTOMER_AGE_LIMITS }
}
