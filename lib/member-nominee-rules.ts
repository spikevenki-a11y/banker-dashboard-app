// Nominee rules for Membership > Enroll Member (pure; shared by the screen and unit tests).
// The server applies the same rules in saveSavingsNominees({ enrollRules: true }).
//
// - "Nominee provided?" (Yes / No) must be answered.
// - No  → the member is created without nominees.
// - Yes → 1 to 4 nominees, each with a share > 0, shares totalling exactly 100%.
//   * Member nominee ("Is Member"): Membership ID, loaded from the member record (name, DOB,
//     gender, phone and address come from the record and cannot be edited); Relationship and
//     Percentage entered by the user.
//   * Other nominee: Name, Relationship, Date of Birth (not in the future), Gender,
//     Percentage, Phone (exactly 10 digits) and Address are all required. Age comes from DOB.
//   * A nominee under 18 needs a Guardian Name.

import { calculateAge } from "@/lib/member-age"
import { isValidNomineePhone, normaliseNomineePhone } from "@/lib/savings-nominees"

export const MAX_ENROLL_NOMINEES = 4
export const MINOR_AGE = 18

export type NomineeProvided = "" | "YES" | "NO"

export const isMinorAge = (age: number | null | undefined) => age !== null && age !== undefined && age >= 0 && age < MINOR_AGE

/** The entry form of one nominee, as typed. */
export interface NomineeDraft {
  isMember: boolean
  membershipId: string
  /** A member record was loaded for membershipId */
  memberLoaded: boolean
  name: string
  relation: string
  dob: string
  gender: string
  phone: string
  address: string
  percentage: string
  guardianName: string
}

export type NomineeDraftField =
  | "membershipId"
  | "name"
  | "relation"
  | "dob"
  | "gender"
  | "phone"
  | "address"
  | "percentage"
  | "guardianName"

/** Age from the draft's date of birth (null when there is no valid DOB). */
export function draftAge(draft: Pick<NomineeDraft, "dob">, asOf: string | Date): number | null {
  if (!draft.dob) return null
  const age = calculateAge(draft.dob, asOf)
  return age !== null && age >= 0 ? age : null
}

/** Whether the Guardian Name field applies (the nominee is under 18). */
export const draftNeedsGuardian = (draft: Pick<NomineeDraft, "dob">, asOf: string | Date) => isMinorAge(draftAge(draft, asOf))

const asOfDay = (asOf: string | Date) => (typeof asOf === "string" ? asOf.slice(0, 10) : asOf.toISOString().slice(0, 10))

/**
 * Field-level errors of the nominee entry form under the enrollment rules.
 * `existingTotal` is the total share of the nominees already added.
 */
export function nomineeDraftErrors(
  draft: NomineeDraft,
  opts: { asOf: string | Date; existingTotal?: number },
): Partial<Record<NomineeDraftField, string>> {
  const e: Partial<Record<NomineeDraftField, string>> = {}

  if (draft.isMember) {
    if (!draft.membershipId.trim()) e.membershipId = "Membership ID is required."
    else if (!draft.memberLoaded) e.membershipId = "Click Search Member to load the member's record."
  } else {
    if (!draft.name.trim()) e.name = "Nominee name is required."
    if (!draft.dob) e.dob = "Date of birth is required."
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.dob) || isNaN(new Date(draft.dob).getTime())) e.dob = "Enter a valid date of birth."
    else if (draft.dob > asOfDay(opts.asOf)) e.dob = "Date of birth cannot be in the future."
    if (!draft.gender) e.gender = "Select a gender."
    const phone = normaliseNomineePhone(draft.phone)
    if (!phone) e.phone = "Phone number is required."
    else if (!isValidNomineePhone(phone)) e.phone = "Phone number must be exactly 10 digits."
    if (!draft.address.trim()) e.address = "Address is required."
  }

  if (!draft.relation) e.relation = "Select a relationship."
  const pctError = nomineePercentageError(draft.percentage, opts.existingTotal)
  if (pctError) e.percentage = pctError

  if ((draft.isMember ? draft.memberLoaded : !e.dob) && draftNeedsGuardian(draft, opts.asOf) && !draft.guardianName.trim()) {
    e.guardianName = "Guardian name is required for a nominee under 18."
  }
  return e
}

/** Error of the nominee share as typed ("" = fine). `existingTotal` = share of the other nominees. */
export function nomineePercentageError(percentage: string, existingTotal?: number): string {
  const pctText = percentage.trim()
  const pct = Number(pctText)
  if (!pctText) return "Nominee percentage is required."
  if (!Number.isFinite(pct) || pct <= 0) return "Percentage must be greater than 0."
  if (pct > 100) return "Percentage cannot be more than 100."
  if (existingTotal !== undefined && Math.round((existingTotal + pct) * 100) > 10000) {
    const left = Math.round((100 - existingTotal) * 100) / 100
    return `Only ${left}% is left to allocate.`
  }
  return ""
}

/** The entry form of one nominee outside Enroll Member (Savings, FD and similar screens). */
export interface BasicNomineeDraft {
  isMember: boolean
  membershipId: string
  /** A member record was loaded for membershipId */
  memberLoaded: boolean
  /** The lookup found no member: the details may be entered by hand */
  memberNotFound: boolean
  name: string
  relation: string
  phone: string
  percentage: string
}

/**
 * Field-level errors of the nominee entry form outside Enroll Member. Required: the nominee
 * (a loaded member, or a name), Relationship and Percentage. Phone is optional but must be
 * 10 digits when given. These match what saveSavingsNominees accepts.
 */
export function basicNomineeDraftErrors(
  draft: BasicNomineeDraft,
  opts: { existingTotal?: number } = {},
): Partial<Record<NomineeDraftField, string>> {
  const e: Partial<Record<NomineeDraftField, string>> = {}
  const asMember = draft.isMember && draft.memberLoaded
  if (draft.isMember && draft.membershipId.trim() && !draft.memberLoaded && !draft.memberNotFound) {
    e.membershipId = "Load the member's record, or clear the Membership ID to enter the details by hand."
  } else if (!asMember && !draft.name.trim()) {
    e.name = "Nominee name is required."
  }
  if (!draft.relation) e.relation = "Select a relationship."
  const pctError = nomineePercentageError(draft.percentage, opts.existingTotal)
  if (pctError) e.percentage = pctError
  const phone = normaliseNomineePhone(draft.phone)
  if (phone && !isValidNomineePhone(phone)) e.phone = "Phone number must be 10 digits."
  return e
}

/** What blocks Create Member on the Nominees tab (null = nothing). */
export function enrollNomineeBlocker(
  provided: NomineeProvided,
  nominees: { percentage: number | null }[],
  opts: { draftStarted?: boolean } = {},
): { field: "provided" | "list"; message: string } | null {
  if (provided !== "YES" && provided !== "NO") return { field: "provided", message: "Select whether a nominee is provided." }
  if (provided === "NO") return null
  if (opts.draftStarted) return { field: "list", message: "Click Add Nominee to add the nominee you entered, or clear the form." }
  if (nominees.length === 0) return { field: "list", message: "Add at least one nominee, or select No for \"Nominee provided?\"." }
  if (nominees.length > MAX_ENROLL_NOMINEES) return { field: "list", message: `At most ${MAX_ENROLL_NOMINEES} nominees can be added.` }
  if (nominees.some((n) => !n.percentage || n.percentage <= 0)) return { field: "list", message: "Every nominee's share must be greater than 0%." }
  const hundredths = nominees.reduce((s, n) => s + Math.round((n.percentage || 0) * 100), 0)
  if (hundredths !== 10000) {
    const total = hundredths / 100
    const diff = Math.round(Math.abs(100 - total) * 100) / 100
    return {
      field: "list",
      message: `Nominee shares total ${total}%. They must add up to exactly 100% (${total < 100 ? `${diff}% remaining` : `${diff}% excess`}).`,
    }
  }
  return null
}
