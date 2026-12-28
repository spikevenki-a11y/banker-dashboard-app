"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2, Pencil, Plus, Trash2, UserPlus } from "lucide-react"
import { formatDate } from "@/lib/date-format"
import { LensInput } from "@/components/lens-input"
import { MemberLookupDialog } from "@/components/lookups/member-lookup"
import { calculateAge } from "@/lib/member-age"
import {
  NOMINEE_SAME_PHONE_WARNING,
  isValidNomineePhone,
  nomineeSharesMemberPhone,
  normaliseNomineePhone,
} from "@/lib/savings-nominees"
import { basicNomineeDraftErrors, draftNeedsGuardian, nomineeDraftErrors, type NomineeDraftField } from "@/lib/member-nominee-rules"
import { popup } from "@/lib/popup"

// Nominee list + entry form — same behaviour as Savings Management → Open Savings
// Account → Nominee Details (Is Member lookup, auto-filled member details, manual
// entry for non-members, percentage that must total 100%). The list is saved by the
// caller's API with cleanNominees() / saveSavingsNominees() from lib/savings-nominees.

export const MAX_NOMINEES = 4

export type NomineeEntry = {
  /** nominee_details.id of a saved nominee (Edit Member); kept when the nominee is edited */
  id?: string | null
  name: string
  relation: string
  is_member: boolean
  membership_id: string | null
  dob: string | null
  gender: string | null
  age: number | null
  address: string | null
  phone: string | null
  percentage: number | null
  /** Guardian of a minor nominee (Enroll Member) */
  guardian_name?: string | null
}

/** Red * = always required; orange * = required only when its condition applies. */
function Req({ when = "always" }: { when?: "always" | "conditional" }) {
  return (
    <span className={when === "always" ? "text-red-600" : "text-orange-500"} aria-hidden="true">
      {" "}*
    </span>
  )
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return children ? (
    <p id={id} className="text-xs text-red-600">
      {children}
    </p>
  ) : null
}

const RELATIONS = ["Father", "Mother", "Spouse", "Son", "Daughter", "Brother", "Sister", "Other"]

const formatNomineeAddress = (p: any) =>
  [p?.house_no, p?.street, p?.village, p?.thaluk, p?.district, p?.state, p?.pincode]
    .map((v) => (v == null ? "" : String(v).trim()))
    .filter(Boolean)
    .join(", ")

/** Total percentage check — exactly 100% whenever any nominee is added. */
export function nomineeTotals(nominees: NomineeEntry[]) {
  const hundredths = nominees.reduce((s, n) => s + Math.round((n.percentage || 0) * 100), 0)
  return {
    total: hundredths / 100,
    ok: nominees.length === 0 || hundredths === 10000,
    diff: Math.abs(10000 - hundredths) / 100,
    under: hundredths < 10000,
  }
}

export function NomineeEditor({
  nominees,
  onChange,
  asOfDate,
  excludeMembershipNo,
  excludeMessage = "The applicant cannot be their own nominee.",
  disabled = false,
  showMemberSearch = false,
  enrollRules = false,
  showErrors = false,
  onDraftStartedChange,
  allowEdit = true,
  confirmRemove = false,
  memberPhone,
}: {
  nominees: NomineeEntry[]
  onChange: (next: NomineeEntry[]) => void
  /** Date used to work out ages (business date); defaults to today */
  asOfDate?: string
  /** Membership number that may not be a nominee (e.g. the account holder) */
  excludeMembershipNo?: string | null
  excludeMessage?: string
  disabled?: boolean
  /** Show the search lens (Search Member popup) on the Membership ID field */
  showMemberSearch?: boolean
  /**
   * Membership > Enroll Member rules (lib/member-nominee-rules.ts): every field of a
   * non-member nominee is required, a member nominee must be loaded from the member record
   * (its details read-only, no manual fallback), age is always from DOB, and a nominee under
   * 18 needs a guardian name. Errors are shown per field.
   */
  enrollRules?: boolean
  /** Show the entry form's field errors (e.g. after Create was pressed with no nominee added) */
  showErrors?: boolean
  /** Told whether anything has been entered in the entry form that is not yet added */
  onDraftStartedChange?: (started: boolean) => void
  /** Edit button beside Delete on each nominee (on by default): loads it into the entry form, saved back with Update Nominee */
  allowEdit?: boolean
  /** Ask for confirmation before a nominee is removed from the list */
  confirmRemove?: boolean
  /** The account holder's phone number: a nominee with the same number gets a warning */
  memberPhone?: string | null
}) {
  const [draftNomineeName, setDraftNomineeName] = useState("")
  const [draftNomineeRelation, setDraftNomineeRelation] = useState("")
  const [draftIsMember, setDraftIsMember] = useState(false)
  const [draftMembershipId, setDraftMembershipId] = useState("")
  const [draftDob, setDraftDob] = useState("")
  const [draftGender, setDraftGender] = useState("")
  const [draftAge, setDraftAge] = useState("")
  const [draftAddress, setDraftAddress] = useState("")
  const [draftPhone, setDraftPhone] = useState("") // editable; filled from the member record for a member nominee
  const [draftPercentage, setDraftPercentage] = useState("")
  const [draftMemberLoaded, setDraftMemberLoaded] = useState(false) // member details filled from lookup
  const [draftMemberLoading, setDraftMemberLoading] = useState(false)
  const [draftMemberNotFound, setDraftMemberNotFound] = useState(false) // lookup found no member: manual entry allowed
  const [draftNomineeError, setDraftNomineeError] = useState("")
  const [draftGuardian, setDraftGuardian] = useState("")
  // Add Nominee pressed with missing fields: show the field errors
  const [addAttempted, setAddAttempted] = useState(false)
  // Membership ID last looked up, so leaving the field again does not re-fetch it
  const [draftLookedUpNo, setDraftLookedUpNo] = useState("")
  // Bumped whenever the Membership ID changes, so a slower earlier lookup is ignored
  const nomineeLookupSeq = useRef(0)
  const [memberSearchOpen, setMemberSearchOpen] = useState(false)
  // Nominee loaded into the entry form for editing (allowEdit); null = adding a new one
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  // Unique ids so several editors can be on one page
  const uid = useId()
  const fid = (name: string) => `nominee-${name}-${uid}`

  const asOf = asOfDate || new Date()
  // Room for another nominee: fewer than 4, and the shares don't already total 100%
  const sharesComplete = nominees.length > 0 && nomineeTotals(nominees).ok
  const canAddNominee = nominees.length < MAX_NOMINEES && !sharesComplete
  const isEditing = editingIndex !== null && editingIndex < nominees.length

  // Forget the current lookup (and ignore any still in flight)
  const cancelNomineeLookup = () => {
    nomineeLookupSeq.current++
    setDraftLookedUpNo("")
    setDraftMemberLoading(false)
  }

  const clearDraftPersonal = () => {
    setDraftNomineeName("")
    setDraftDob("")
    setDraftGender("")
    setDraftAge("")
    setDraftAddress("")
    setDraftPhone("")
    setDraftMemberLoaded(false)
    setDraftMemberNotFound(false)
    setDraftGuardian("")
  }

  const resetDraftNominee = () => {
    clearDraftPersonal()
    setDraftNomineeRelation("")
    setDraftPercentage("")
    setDraftIsMember(false)
    setDraftMembershipId("")
    setDraftNomineeError("")
    setAddAttempted(false)
    cancelNomineeLookup()
    setEditingIndex(null)
  }

  // Stored values may differ in case from the select options ("SON", "male")
  const matchOption = (options: string[], value: string | null | undefined) => {
    const v = String(value ?? "").trim()
    return options.find((o) => o.toLowerCase() === v.toLowerCase()) || v
  }

  // Edit: load a nominee of the list into the entry form
  const startEditNominee = (idx: number) => {
    const n = nominees[idx]
    if (!n) return
    cancelNomineeLookup()
    setDraftIsMember(n.is_member)
    setDraftMembershipId(n.membership_id ?? "")
    // a member nominee's details are already loaded: don't look the member up again on blur
    setDraftLookedUpNo(n.is_member ? n.membership_id ?? "" : "")
    setDraftMemberLoaded(n.is_member)
    setDraftMemberNotFound(false)
    setDraftNomineeName(n.name ?? "")
    setDraftNomineeRelation(matchOption(RELATIONS, n.relation))
    setDraftDob(n.dob ?? "")
    setDraftGender(matchOption(["Male", "Female", "Other"], n.gender))
    const age = n.dob ? calculateAge(n.dob, asOf) : n.age
    setDraftAge(age !== null && age !== undefined && age >= 0 ? String(age) : "")
    setDraftAddress(n.address ?? "")
    setDraftPhone(n.phone ?? "")
    setDraftPercentage(n.percentage !== null && n.percentage !== undefined ? String(n.percentage) : "")
    setDraftGuardian(n.guardian_name ?? "")
    setDraftNomineeError("")
    setAddAttempted(false)
    setEditingIndex(idx)
  }

  const handleDraftIsMemberChange = (checked: boolean) => {
    setDraftIsMember(checked)
    setDraftMembershipId("")
    setDraftNomineeError("")
    clearDraftPersonal()
    cancelNomineeLookup()
  }

  // Manual entry: derive age from date of birth
  const handleDraftDobChange = (value: string) => {
    setDraftDob(value)
    const age = value ? calculateAge(value, asOf) : null
    setDraftAge(age !== null && age >= 0 ? String(age) : "")
  }

  // Load a member's details into the nominee draft
  const loadNomineeMember = async (memberNo: string) => {
    const no = memberNo.trim()
    if (!no) return
    const seq = ++nomineeLookupSeq.current
    setDraftLookedUpNo(no)
    setDraftNomineeError("")
    clearDraftPersonal()
    setDraftMembershipId(no)

    if (excludeMembershipNo && String(excludeMembershipNo) === no) {
      setDraftNomineeError(excludeMessage)
      return
    }
    if (nominees.some((n, i) => i !== editingIndex && n.is_member && n.membership_id === no)) {
      setDraftNomineeError("This member is already added as a nominee.")
      return
    }

    setDraftMemberLoading(true)
    try {
      const res = await fetch(`/api/members/profile?membership_no=${encodeURIComponent(no)}`, { credentials: "include" })
      const data = await res.json()
      if (seq !== nomineeLookupSeq.current) return // Membership ID changed meanwhile
      if (!res.ok || !data.found) {
        setDraftNomineeError("No member found with this membership number.")
        setDraftMemberNotFound(true)
        return
      }
      const p = data.profile
      if (String(p.status || "").toUpperCase() !== "ACTIVE") {
        setDraftNomineeError("Only active members can be selected as a member nominee.")
        return
      }
      const age = p.date_of_birth ? calculateAge(p.date_of_birth, asOf) : null
      setDraftNomineeName(p.full_name || "")
      setDraftDob(p.date_of_birth || "")
      // Match the gender options (Male / Female / Other) so an editable gender select shows it
      const g = String(p.gender || "").trim()
      setDraftGender(["Male", "Female", "Other"].find((o) => o.toLowerCase() === g.toLowerCase()) || g)
      setDraftAge(age !== null && age >= 0 ? String(age) : "")
      setDraftAddress(formatNomineeAddress(p))
      setDraftPhone(p.mobile_no ? String(p.mobile_no).trim() : "")
      setDraftMemberLoaded(true)
    } catch {
      if (seq === nomineeLookupSeq.current) setDraftNomineeError("Failed to load member details. Please try again.")
    } finally {
      if (seq === nomineeLookupSeq.current) setDraftMemberLoading(false)
    }
  }

  // Membership ID field left (or Enter pressed): look the member up once per value
  const handleNomineeMembershipBlur = () => {
    const no = draftMembershipId.trim()
    if (!draftIsMember || !no || no === draftLookedUpNo) return
    loadNomineeMember(no)
  }

  // Nominee percentage: greater than 0 and not more than 100
  const draftPctNum = draftPercentage.trim() === "" ? NaN : Number(draftPercentage)
  const draftPctError =
    draftPercentage.trim() === ""
      ? ""
      : !Number.isFinite(draftPctNum) || draftPctNum <= 0 || draftPctNum > 100
        ? "Percentage must be greater than 0 and not more than 100."
        : ""

  // Nominee phone (optional): 10 digits when given
  const draftPhoneValue = normaliseNomineePhone(draftPhone)
  const draftPhoneError =
    draftPhoneValue && !isValidNomineePhone(draftPhoneValue) ? "Phone number must be 10 digits." : ""

  // Member nominee: once a member is loaded, name, DOB, gender, age and address come
  // from the member record and are read-only (phone and relationship stay editable).
  // With Is Member ticked but no member loaded, the details stay locked while a
  // Membership ID is pending, and open for manual entry when the ID is cleared or no
  // member was found — such a nominee is saved as a non-member nominee.
  const draftAsMember = draftIsMember && draftMemberLoaded
  // With the enrollment rules a member nominee's details only ever come from the member record
  const detailsLocked = enrollRules ? draftIsMember : draftIsMember && !(draftMembershipId.trim() === "" || draftMemberNotFound)

  const totals = nomineeTotals(nominees)
  // Share already given to the other nominees (the one being edited is replaced)
  const otherNomineesTotal = isEditing
    ? Math.round((totals.total - (nominees[editingIndex!].percentage || 0)) * 100) / 100
    : totals.total

  // Enrollment rules: field-level errors of the entry form
  const fieldErrors = enrollRules
    ? nomineeDraftErrors(
        {
          isMember: draftIsMember,
          membershipId: draftMembershipId,
          memberLoaded: draftMemberLoaded,
          name: draftNomineeName,
          relation: draftNomineeRelation,
          dob: draftDob,
          gender: draftGender,
          phone: draftPhone,
          address: draftAddress,
          percentage: draftPercentage,
          guardianName: draftGuardian,
        },
        { asOf, existingTotal: otherNomineesTotal },
      )
    : basicNomineeDraftErrors(
        {
          isMember: draftIsMember,
          membershipId: draftMembershipId,
          memberLoaded: draftMemberLoaded,
          memberNotFound: draftMemberNotFound,
          name: draftNomineeName,
          relation: draftNomineeRelation,
          phone: draftPhone,
          percentage: draftPercentage,
        },
        { existingTotal: otherNomineesTotal },
      )
  const needsGuardian = enrollRules && (!draftIsMember || draftMemberLoaded) && draftNeedsGuardian({ dob: draftDob }, asOf)
  const showFieldErrors = addAttempted || (enrollRules && showErrors && nominees.length === 0)
  const errorFor = (f: NomineeDraftField) => (showFieldErrors ? fieldErrors[f] : undefined)
  const invalidProps = (f: NomineeDraftField) =>
    errorFor(f) ? { "aria-invalid": true as const, "aria-describedby": fid(`${f}-error`) } : {}

  const draftStarted =
    draftIsMember ||
    [draftMembershipId, draftNomineeName, draftNomineeRelation, draftDob, draftGender, draftPhone, draftAddress, draftPercentage, draftGuardian].some(
      (v) => v.trim() !== "",
    )
  useEffect(() => {
    onDraftStartedChange?.(draftStarted)
  }, [draftStarted, onDraftStartedChange])

  // Add stays clickable: a click with missing or wrong fields shows what to fix
  const draftReady = !disabled

  const handleAddNominee = () => {
    if (!draftReady) return
    if (Object.keys(fieldErrors).length > 0) {
      setAddAttempted(true)
      return
    }
    const age = draftAge === "" ? null : Number(draftAge)
    if (!draftAsMember && age !== null && (!Number.isInteger(age) || age < 0 || age > 150)) {
      setDraftNomineeError("Age must be a whole number between 0 and 150.")
      return
    }
    const entry: NomineeEntry = {
        name: draftNomineeName.trim(),
        relation: draftNomineeRelation,
        is_member: draftAsMember,
        membership_id: draftAsMember ? draftMembershipId.trim() : null,
        dob: draftDob || null,
        gender: draftGender || null,
        age,
        address: draftAddress.trim() || null,
        phone: draftPhoneValue || null,
        percentage: Math.round(draftPctNum * 100) / 100,
        ...(enrollRules ? { guardian_name: needsGuardian ? draftGuardian.trim() : null } : {}),
    }
    // Editing keeps the nominee's place and id
    onChange(isEditing ? nominees.map((n, i) => (i === editingIndex ? { ...n, ...entry } : n)) : [...nominees, entry])
    resetDraftNominee()
  }

  const handleRemoveNominee = async (idx: number) => {
    const n = nominees[idx]
    if (!n) return
    if (confirmRemove) {
      const ok = await popup.confirm({
        title: "Remove Nominee",
        message: `Remove nominee ${idx + 1}${n.name ? ` (${n.name})` : ""} from the list?`,
        confirmText: "Remove",
        destructive: true,
      })
      if (!ok) return
    }
    if (editingIndex === idx) resetDraftNominee()
    else if (editingIndex !== null && idx < editingIndex) setEditingIndex(editingIndex - 1)
    onChange(nominees.filter((_, i) => i !== idx))
  }

  return (
    <div className={`space-y-4 ${disabled ? "pointer-events-none opacity-50" : ""}`} aria-disabled={disabled}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Add up to {MAX_NOMINEES} nominees</p>
        <span className="text-xs text-muted-foreground tabular-nums">
          {nominees.length} / {MAX_NOMINEES} added
        </span>
      </div>

      {/* Added nominees list */}
      {nominees.length > 0 && (
        <div className="rounded-lg border divide-y">
          {nominees.map((n, idx) => (
            <div
              key={n.id ?? idx}
              className={`flex items-center justify-between gap-2 px-3 py-2 ${isEditing && editingIndex === idx ? "bg-amber-50/60 dark:bg-amber-950/20" : ""}`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-bold text-amber-700">
                  {idx + 1}
                </div>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {n.name}
                    {n.is_member && (
                      <Badge variant="outline" className="border-amber-300 px-1.5 py-0 text-[10px] text-amber-700">
                        Member {n.membership_id}
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      n.relation,
                      n.gender,
                      n.age !== null && n.age !== undefined ? `${n.age} yrs` : null,
                      n.dob ? formatDate(n.dob) : null,
                      n.phone ? `Ph ${n.phone}` : null,
                      n.percentage ? `${n.percentage}%` : null,
                    ].filter(Boolean).join(" · ")}
                  </p>
                  {nomineeSharesMemberPhone(n.phone, memberPhone) && (
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{NOMINEE_SAME_PHONE_WARNING}</p>
                  )}
                  {n.address && <p className="break-words text-xs text-muted-foreground">{n.address}</p>}
                  {n.guardian_name && <p className="text-xs text-muted-foreground">Guardian: {n.guardian_name}</p>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {allowEdit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground hover:bg-amber-50 hover:text-amber-700"
                    onClick={() => startEditNominee(idx)}
                    aria-label={`Edit nominee ${idx + 1}`}
                    title="Edit nominee"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground hover:bg-red-50 hover:text-red-500"
                  onClick={() => handleRemoveNominee(idx)}
                  aria-label={`Remove nominee ${idx + 1}`}
                  title="Remove nominee"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Total nominee percentage */}
      {nominees.length > 0 && (
        <div
          className={`flex flex-wrap items-center justify-between gap-1 rounded-lg border px-3 py-2 text-sm ${
            totals.ok
              ? "border-emerald-200 bg-emerald-50/50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
              : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
          }`}
        >
          <span className="font-medium">Total Percentage: {totals.total}%</span>
          <span className="text-xs">
            {totals.ok
              ? "Total is 100%"
              : totals.under
                ? `${totals.diff}% remaining — total must be exactly 100%`
                : `${totals.diff}% excess — total must be exactly 100%`}
          </span>
        </div>
      )}

      {/* Add nominee entry form — hidden once the shares total 100% (Edit still opens it) */}
      {sharesComplete && !isEditing && nominees.length < MAX_NOMINEES && (
        <p className="text-xs text-muted-foreground">
          Shares total 100%. To add another nominee, first edit or remove a nominee to free up a share.
        </p>
      )}
      {(canAddNominee || isEditing) && (
        <div className="space-y-3 rounded-lg border border-dashed border-amber-200 bg-amber-50/30 p-4">
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
            {isEditing ? <Pencil className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
            {isEditing ? `Edit Nominee ${editingIndex! + 1}` : "Add Nominee"}
          </p>
          <p className="text-xs text-muted-foreground">
            <span className="text-red-600">*</span> Required field · <span className="text-orange-500">*</span> Required when it applies
          </p>
          {/* Is Member */}
          <div className="flex items-center gap-2">
            <Checkbox
              id={fid("is-member")}
              checked={draftIsMember}
              onCheckedChange={(c) => handleDraftIsMemberChange(c === true)}
            />
            <Label htmlFor={fid("is-member")} className="cursor-pointer text-xs">
              Is Member
            </Label>
          </div>

          {/* Membership ID — enabled only for a member nominee */}
          <div className="space-y-1.5">
            <Label htmlFor={fid("membership")} className="text-xs">
              Membership ID<Req when="conditional" />
            </Label>
            {showMemberSearch ? (
              <LensInput
                id={fid("membership")}
                placeholder={draftIsMember ? "Enter membership number" : "Tick Is Member to enable"}
                value={draftMembershipId}
                disabled={!draftIsMember}
                {...invalidProps("membershipId")}
                onChange={(e) => {
                  // A changed or cleared ID drops the previously loaded member
                  setDraftMembershipId(e.target.value)
                  clearDraftPersonal()
                  setDraftNomineeError("")
                  cancelNomineeLookup()
                }}
                onBlur={handleNomineeMembershipBlur}
                onKeyDown={(e) => e.key === "Enter" && handleNomineeMembershipBlur()}
                autoComplete="off"
                busy={draftMemberLoading}
                onLensClick={() => setMemberSearchOpen(true)}
                lensLabel="Search member nominee"
              />
            ) : (
              <div className="relative">
                <Input
                  id={fid("membership")}
                  placeholder={draftIsMember ? "Enter membership number" : "Tick Is Member to enable"}
                  value={draftMembershipId}
                  disabled={!draftIsMember}
                  className={draftMemberLoading ? "pr-9" : undefined}
                  {...invalidProps("membershipId")}
                  onChange={(e) => {
                    // A changed or cleared ID drops the previously loaded member
                    setDraftMembershipId(e.target.value)
                    clearDraftPersonal()
                    setDraftNomineeError("")
                    cancelNomineeLookup()
                  }}
                  onBlur={handleNomineeMembershipBlur}
                  onKeyDown={(e) => e.key === "Enter" && handleNomineeMembershipBlur()}
                />
                {draftMemberLoading && (
                  <Loader2
                    className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground"
                    aria-label="Loading member"
                  />
                )}
              </div>
            )}
            <FieldError id={fid("membershipId-error")}>{errorFor("membershipId")}</FieldError>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={fid("name")} className="text-xs">Nominee Name{(enrollRules ? !draftIsMember : !draftAsMember) && <Req />}</Label>
              <Input
                id={fid("name")}
                placeholder={detailsLocked ? "Filled from member record" : "Enter nominee name"}
                value={draftNomineeName}
                disabled={detailsLocked}
                onChange={(e) => setDraftNomineeName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAddNominee()}
                {...invalidProps("name")}
              />
              <FieldError id={fid("name-error")}>{errorFor("name")}</FieldError>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={fid("relation")} className="text-xs">Relationship<Req /></Label>
              <Select value={draftNomineeRelation} onValueChange={setDraftNomineeRelation}>
                <SelectTrigger id={fid("relation")} className="w-full" {...invalidProps("relation")}>
                  <SelectValue placeholder={enrollRules ? "Select One" : "Select relationship"} />
                </SelectTrigger>
                <SelectContent>
                  {RELATIONS.map((r) => (
                    <SelectItem key={r} value={r}>{r}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError id={fid("relation-error")}>{errorFor("relation")}</FieldError>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={fid("dob")} className="text-xs">Date of Birth{enrollRules && !draftIsMember && <Req />}</Label>
              <Input
                id={fid("dob")}
                type="date"
                value={draftDob}
                disabled={detailsLocked}
                max={asOfDate || (enrollRules ? new Date().toISOString().slice(0, 10) : undefined)}
                onChange={(e) => handleDraftDobChange(e.target.value)}
                {...invalidProps("dob")}
              />
              <FieldError id={fid("dob-error")}>{errorFor("dob")}</FieldError>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={fid("gender")} className="text-xs">Gender{enrollRules && !draftIsMember && <Req />}</Label>
                {detailsLocked ? (
                  <Input id={fid("gender")} value={draftGender} disabled placeholder="—" />
                ) : (
                  <Select value={draftGender} onValueChange={setDraftGender}>
                    <SelectTrigger id={fid("gender")} className="w-full" {...invalidProps("gender")}>
                      <SelectValue placeholder={enrollRules ? "Select One" : "Select"} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Male">Male</SelectItem>
                      <SelectItem value="Female">Female</SelectItem>
                      <SelectItem value="Other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                )}
                <FieldError id={fid("gender-error")}>{errorFor("gender")}</FieldError>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={fid("age")} className="text-xs">Age</Label>
                <Input
                  id={fid("age")}
                  type="number"
                  min="0"
                  max="150"
                  step="1"
                  value={draftAge}
                  disabled={enrollRules || detailsLocked || !!draftDob}
                  placeholder={enrollRules ? "From DOB" : undefined}
                  onChange={(e) => setDraftAge(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={fid("percentage")} className="text-xs">
                Nominee Percentage (%)<Req />
              </Label>
              <Input
                id={fid("percentage")}
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                placeholder="e.g. 50"
                value={draftPercentage}
                onChange={(e) => setDraftPercentage(e.target.value)}
                {...invalidProps("percentage")}
              />
              <FieldError id={fid("percentage-error")}>{errorFor("percentage") || draftPctError}</FieldError>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={fid("phone")} className="text-xs">Phone Number{enrollRules && !draftIsMember && <Req />}</Label>
              <Input
                id={fid("phone")}
                type="tel"
                inputMode="numeric"
                maxLength={15}
                placeholder={draftAsMember ? "Filled from member record" : "Enter 10-digit phone number"}
                value={draftPhone}
                disabled={enrollRules && draftIsMember}
                onChange={(e) => setDraftPhone(e.target.value)}
                {...invalidProps("phone")}
              />
              <FieldError id={fid("phone-error")}>{errorFor("phone") || (enrollRules ? "" : draftPhoneError)}</FieldError>
              {nomineeSharesMemberPhone(draftPhone, memberPhone) && (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-400" role="status">
                  {NOMINEE_SAME_PHONE_WARNING}
                </p>
              )}
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={fid("address")} className="text-xs">Address{enrollRules && !draftIsMember && <Req />}</Label>
              <Input
                id={fid("address")}
                placeholder={detailsLocked ? "Filled from member record" : "Enter nominee address"}
                value={draftAddress}
                disabled={detailsLocked}
                onChange={(e) => setDraftAddress(e.target.value)}
                {...invalidProps("address")}
              />
              <FieldError id={fid("address-error")}>{errorFor("address")}</FieldError>
            </div>
            {needsGuardian && (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor={fid("guardian")} className="text-xs">
                  Guardian Name<Req when="conditional" />
                  <span className="ml-1 font-normal text-muted-foreground">(nominee is under 18)</span>
                </Label>
                <Input
                  id={fid("guardian")}
                  placeholder="Enter guardian name"
                  maxLength={100}
                  value={draftGuardian}
                  onChange={(e) => setDraftGuardian(e.target.value)}
                  {...invalidProps("guardianName")}
                />
                <FieldError id={fid("guardianName-error")}>{errorFor("guardianName")}</FieldError>
              </div>
            )}
          </div>
          {draftNomineeError && <p className="text-xs text-red-600">{draftNomineeError}</p>}
          {!enrollRules && draftIsMember && draftMemberNotFound && (
            <p className="text-xs text-muted-foreground">
              Enter the nominee&apos;s details manually — they will be saved as a non-member nominee.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleAddNominee}
              disabled={!draftReady}
              className="gap-1.5 border-amber-300 bg-white text-amber-700 hover:bg-amber-50 hover:text-amber-800"
            >
              {isEditing ? <Pencil className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {isEditing ? "Update Nominee" : "Add Nominee"}
            </Button>
            {isEditing && (
              <Button type="button" size="sm" variant="ghost" onClick={resetDraftNominee}>
                Cancel Edit
              </Button>
            )}
          </div>
        </div>
      )}

      {showMemberSearch && (
        <MemberLookupDialog
          open={memberSearchOpen}
          onOpenChange={setMemberSearchOpen}
          typedMembershipNo={draftMembershipId}
          excludeMembershipNo={excludeMembershipNo ? String(excludeMembershipNo) : undefined}
          // Picked member goes through the same lookup and checks as a typed Membership ID
          onSelect={(member) => loadNomineeMember(String(member.membership_no))}
        />
      )}
    </div>
  )
}
