import { describe, expect, it } from "vitest"
import { getLoanSecurityError, getSecurityValue } from "./loan-security-value"

// Land: 2 acres × ₹2,50,000 per acre → Maximum Sanction Amount ₹5,00,000.00
const land = { security_type_id: 1, land_area_acres: "2", guideline_value: "250000" }

describe("getSecurityValue — land", () => {
  it("uses the Maximum Sanction Amount (acres × guideline value per acre)", () => {
    expect(getSecurityValue(land)).toEqual({ amount: 500000, label: "Maximum Sanction Amount", isMaxSanction: true })
  })

  it("is 0 when land area or guideline value is missing", () => {
    expect(getSecurityValue({ security_type_id: 1, guideline_value: "250000" })?.amount).toBe(0)
    expect(getSecurityValue({ security_type_id: 1, land_area_acres: "2" })?.amount).toBe(0)
  })
})

describe("getLoanSecurityError — land, loan ≤ Maximum Sanction Amount", () => {
  it("accepts a loan below the maximum (₹4,00,000)", () => {
    expect(getLoanSecurityError("400000", land)).toBe("")
  })

  it("accepts a loan equal to the maximum (₹5,00,000)", () => {
    expect(getLoanSecurityError("500000", land)).toBe("")
    expect(getLoanSecurityError(500000, land)).toBe("")
    expect(getLoanSecurityError("500000.00", land)).toBe("")
  })

  it("rejects a loan above the maximum (₹6,00,000) and shows the maximum eligible amount", () => {
    expect(getLoanSecurityError("600000", land)).toBe(
      "Loan amount applied (₹6,00,000.00) exceeds the Maximum Sanction Amount. Maximum eligible loan amount: ₹5,00,000.00."
    )
  })

  it("rejects a loan one paisa above the maximum", () => {
    expect(getLoanSecurityError("500000.01", land)).not.toBe("")
  })

  it("compares at paise precision for fractional acres", () => {
    // 1.25 acres × ₹1,23,456.78 = ₹1,54,320.975 → ₹1,54,320.98 (calculatePropertyMaxSanctionAmount)
    const frac = { security_type_id: 1, land_area_acres: "1.25", guideline_value: "123456.78" }
    expect(getSecurityValue(frac)?.amount).toBe(154320.98)
    expect(getLoanSecurityError("154320.98", frac)).toBe("")
    expect(getLoanSecurityError("154320.99", frac)).toContain("Maximum eligible loan amount: ₹1,54,320.98")
  })

  it("revalidates from the current land details (changing acres or guideline value)", () => {
    expect(getLoanSecurityError("600000", { ...land, land_area_acres: "3" })).toBe("")
    expect(getLoanSecurityError("400000", { ...land, guideline_value: "150000" })).toContain("₹3,00,000.00")
  })

  it("asks for land area and guideline value when the maximum cannot be calculated", () => {
    expect(getLoanSecurityError("400000", { security_type_id: 1, guideline_value: "250000" })).toBe(
      "Enter Land Area (Acres) and Guideline Value per Acre to calculate the Maximum Sanction Amount."
    )
  })

  it("does not check when no loan amount is entered", () => {
    expect(getLoanSecurityError("", land)).toBe("")
    expect(getLoanSecurityError("0", land)).toBe("")
  })
})

describe("getLoanSecurityError — other security types keep loan < security amount", () => {
  it("building still compares with the guideline value, strictly less", () => {
    const building = { security_type_id: 2, guideline_value: "500000", land_area_acres: "10" }
    expect(getLoanSecurityError("499999", building)).toBe("")
    expect(getLoanSecurityError("500000", building)).toContain("must be less than the security amount")
  })

  it("gold equal to market value is rejected", () => {
    expect(getLoanSecurityError("100000", { security_type_id: 6, market_value: "100000" })).toContain("must be less than")
  })
})
