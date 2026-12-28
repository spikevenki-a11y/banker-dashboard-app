import { describe, expect, it } from "vitest"
import {
  SAVINGS_OPERATION_TYPE_VALUES,
  SECONDARY_HOLDER_REQUIRED_MESSAGE,
  isSavingsOperationType,
  needsSecondaryHolder,
  resolveSecondaryHolder,
  savingsOperationTypeLabel,
} from "./savings-operation-types"

describe("savings operation types", () => {
  it("match the database CHECK constraint exactly", () => {
    expect(SAVINGS_OPERATION_TYPE_VALUES).toEqual(["SINGLE", "EITHER_SURVIVOR", "JOINT_MINOR", "FORMER_SURVIVOR", "LATTER_SURVIVOR"])
    expect(isSavingsOperationType("JOINT_MINOR")).toBe(true)
    expect(isSavingsOperationType("JOINT_HOLDER")).toBe(false) // rejected by the database
    expect(isSavingsOperationType(undefined)).toBe(false)
  })
  it("labels", () => {
    expect(savingsOperationTypeLabel("JOINT_MINOR")).toBe("Joint (with Minor)")
    expect(savingsOperationTypeLabel("EITHER_SURVIVOR")).toBe("Either or Survivor")
    expect(savingsOperationTypeLabel("OLD_VALUE")).toBe("OLD_VALUE")
    expect(savingsOperationTypeLabel(null)).toBe("---")
  })
  it("only Single has no secondary holder", () => {
    expect(needsSecondaryHolder("SINGLE")).toBe(false)
    expect(needsSecondaryHolder(null)).toBe(false)
    for (const op of ["EITHER_SURVIVOR", "JOINT_MINOR", "FORMER_SURVIVOR", "LATTER_SURVIVOR"]) {
      expect(needsSecondaryHolder(op)).toBe(true)
    }
  })
})

describe("resolveSecondaryHolder", () => {
  const holder = "231170010100001"
  it("Single: no secondary holder, any given one is dropped", () => {
    expect(resolveSecondaryHolder({ operationType: "SINGLE", holderMembershipNo: holder, secondaryMembershipNo: "231170010100002" }))
      .toEqual({ ok: true, secondaryNo: null })
    expect(resolveSecondaryHolder({ operationType: "SINGLE", holderMembershipNo: holder, secondaryMembershipNo: null }))
      .toEqual({ ok: true, secondaryNo: null })
  })
  it.each(["EITHER_SURVIVOR", "JOINT_MINOR", "FORMER_SURVIVOR", "LATTER_SURVIVOR"])("%s: required", (op) => {
    expect(resolveSecondaryHolder({ operationType: op, holderMembershipNo: holder, secondaryMembershipNo: "" }))
      .toEqual({ ok: false, error: SECONDARY_HOLDER_REQUIRED_MESSAGE })
    expect(resolveSecondaryHolder({ operationType: op, holderMembershipNo: holder, secondaryMembershipNo: "  " }))
      .toEqual({ ok: false, error: "Please select a Secondary Holder." })
    expect(resolveSecondaryHolder({ operationType: op, holderMembershipNo: holder, secondaryMembershipNo: null }).ok).toBe(false)
    expect(resolveSecondaryHolder({ operationType: op, holderMembershipNo: holder, secondaryMembershipNo: 231170010100002 }))
      .toEqual({ ok: true, secondaryNo: "231170010100002" })
  })
  it("the account holder cannot be the secondary holder (number or text)", () => {
    const r = resolveSecondaryHolder({ operationType: "EITHER_SURVIVOR", holderMembershipNo: 231170010100001, secondaryMembershipNo: " 231170010100001 " })
    expect(r.ok).toBe(false)
  })
})
