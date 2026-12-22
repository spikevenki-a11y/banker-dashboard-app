import { describe, expect, it } from "vitest"
import { appraiserChargeApplies, GOLD_SECURITY_TYPE_ID } from "./appraiser-charge-eligibility"

it("Gold is security type 6", () => {
  expect(GOLD_SECURITY_TYPE_ID).toBe(6)
})

describe("appraiserChargeApplies", () => {
  it("applies only when the scheme allows it and the loan is gold", () => {
    expect(appraiserChargeApplies(true, true)).toBe(true)
  })

  it("does not apply to a non-gold loan even when the scheme allows it", () => {
    expect(appraiserChargeApplies(true, false)).toBe(false)
  })

  it("does not apply when the scheme disallows it, even for gold", () => {
    expect(appraiserChargeApplies(false, true)).toBe(false)
  })

  it("treats missing flags as not applicable", () => {
    expect(appraiserChargeApplies(undefined, undefined)).toBe(false)
    expect(appraiserChargeApplies(null, true)).toBe(false)
    expect(appraiserChargeApplies(true, null)).toBe(false)
  })
})
