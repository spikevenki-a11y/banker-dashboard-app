import { describe, expect, it } from "vitest"
import {
  addressFieldErrors,
  createCustomerStepErrors,
  createFormToMemberFields,
  isPanRequired,
  kycFieldErrors,
  permanentMatchesCurrent,
  personalFieldErrors,
  withPermanentFromCurrent,
} from "./customer-required-fields"
import { validateMemberSection } from "./member-profile-validation"

const current = {
  house_no: "12A", street: "Gandhi Nagar", village: "Peelamedu", thaluk: "Coimbatore North",
  district: "Coimbatore", state: "Tamil Nadu", pincode: "641004", phone_no: "9876543210",
}
const fullAddress = withPermanentFromCurrent(current as Record<string, string>)

describe("personalFieldErrors", () => {
  it("requires DOB, gender, marital status and occupation", () => {
    expect(personalFieldErrors({})).toEqual({
      date_of_birth: "Date of Birth is required",
      gender: "Gender is required",
      marital_status: "Marital Status is required",
      occupation: "Occupation is required",
    })
  })
  it("requires spouse name only when married", () => {
    const base = { date_of_birth: "1990-01-01", gender: "male", occupation: "Farmer" }
    expect(personalFieldErrors({ ...base, marital_status: "single" })).toEqual({})
    expect(personalFieldErrors({ ...base, marital_status: "married" })).toEqual({ spouse_name: "Spouse Name is required" })
    expect(personalFieldErrors({ ...base, marital_status: "married", spouse_name: "Lakshmi" })).toEqual({})
  })
})

describe("addressFieldErrors", () => {
  it("requires every current and permanent field", () => {
    const e = addressFieldErrors({})
    expect(Object.keys(e)).toHaveLength(16)
    expect(e.house_no).toBe("Current House / Door No. is required")
    expect(e.permanent_phone_no).toBe("Permanent Phone is required")
  })
  it("skips the permanent address when Same as Current is ticked", () => {
    expect(addressFieldErrors(current, { sameAsCurrent: true })).toEqual({})
    expect(addressFieldErrors(current)).toHaveProperty("permanent_house_no")
  })
  it("checks PIN code and phone length", () => {
    const e = addressFieldErrors({ ...fullAddress, pincode: "6410", permanent_phone_no: "98765" })
    expect(e).toEqual({
      pincode: "Current PIN Code must be exactly 6 digits",
      permanent_phone_no: "Permanent Phone must be exactly 10 digits",
    })
  })
  it("checks alternate mobile and email only when entered", () => {
    expect(addressFieldErrors(fullAddress, { checkContact: true })).toEqual({})
    expect(addressFieldErrors({ ...fullAddress, alt_mobile_no: "123", email: "x@" }, { checkContact: true })).toEqual({
      alt_mobile_no: "Alternate Mobile must be exactly 10 digits",
      email: "Email Address is not valid",
    })
  })
  it("detects a permanent address equal to the current one", () => {
    expect(permanentMatchesCurrent(fullAddress)).toBe(true)
    expect(permanentMatchesCurrent({ ...fullAddress, permanent_street: "Other" })).toBe(false)
    expect(permanentMatchesCurrent({})).toBe(false)
  })
})

describe("kycFieldErrors", () => {
  it("requires Aadhaar on create", () => {
    expect(kycFieldErrors({}, { requireAadhaar: true })).toEqual({ aadhaar_no: "Aadhaar is required" })
    expect(kycFieldErrors({})).toEqual({})
  })
  it("requires PAN at or above the income limit", () => {
    expect(isPanRequired("249999", 250000)).toBe(false)
    expect(isPanRequired("250000", 250000)).toBe(true)
    expect(isPanRequired("", 250000)).toBe(false)
    expect(isPanRequired("900000", null)).toBe(false)
    expect(kycFieldErrors({}, { annualIncome: 300000, panIncomeLimit: 250000 }).pan_no).toMatch(/^PAN Card is required/)
    expect(kycFieldErrors({ pan_no: "ABCPK1234F" }, { annualIncome: 300000, panIncomeLimit: 250000 })).toEqual({})
  })
  it("requires ration card type with a ration number, and the other document number with its name", () => {
    expect(kycFieldErrors({ ration_no: "123" })).toEqual({ ration_card_type: "Ration Card Type is required" })
    expect(kycFieldErrors({ other_document_name: "Bank passbook" })).toEqual({
      other_document_no: "Others – Document number is required",
    })
  })
})

describe("Create Customer mapping", () => {
  it("maps form keys and same-as-current", () => {
    const m = createFormToMemberFields({
      dob: "1990-01-01", taluk: "T", pin_code: "641004", phone: "9876543210",
      permanant_taluk: "PT", permanant_pin_code: "600001", permanant_phone: "9123456789",
      aadhar_id: "2345 6789 0123", pan_card_number: "ABCPK1234F", anual_income: "100000", alt_phone: "",
    })
    expect(m).toMatchObject({
      date_of_birth: "1990-01-01", thaluk: "T", pincode: "641004", phone_no: "9876543210",
      permanent_thaluk: "PT", permanent_pincode: "600001", permanent_phone_no: "9123456789",
      aadhaar_no: "2345 6789 0123", pan_no: "ABCPK1234F", annual_income: "100000",
    })
    expect(createCustomerStepErrors("kyc", m, { panIncomeLimit: 50000 })).toEqual({})
    expect(createCustomerStepErrors("kyc", { ...m, aadhaar_no: "", pan_no: "" }, { panIncomeLimit: 50000 })).toMatchObject({
      aadhaar_no: "Aadhaar is required",
      pan_no: expect.stringMatching(/^PAN Card is required/),
    })
  })
})

describe("validateMemberSection (Edit Member)", () => {
  it("blocks a personal update with an empty mandatory field", () => {
    expect(validateMemberSection("personal", { full_name: "Ravi Kumar" })).toBe("Date of Birth is required")
  })
  it("allows an address update with Same as Current", () => {
    expect(validateMemberSection("address", current, null, { sameAsCurrent: true })).toBeNull()
    expect(validateMemberSection("address", current)).toBe("Permanent House / Door No. is required")
  })
  it("requires PAN on the KYC tab from the saved income", () => {
    expect(validateMemberSection("kyc", {}, null, { annualIncome: "500000", panIncomeLimit: 250000 })).toMatch(/^PAN Card is required/)
    expect(validateMemberSection("kyc", {}, null, { annualIncome: "100000", panIncomeLimit: 250000 })).toBeNull()
  })
})
