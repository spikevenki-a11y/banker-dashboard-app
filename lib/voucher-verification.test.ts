import { describe, expect, it } from "vitest"
import { voucherVerification } from "./voucher-verification"

describe("voucherVerification", () => {
  it.each([
    ["COMPLETED", "VERIFIED"],
    ["APPROVED", "VERIFIED"],
    ["PASSED", "VERIFIED"],
    ["POSTED", "VERIFIED"],
    [" completed ", "VERIFIED"],
    ["PENDING", "NOT_VERIFIED"],
    ["REJECTED", "REJECTED"],
    [null, "NO_VOUCHER"],
    [undefined, "NO_VOUCHER"],
    ["", "NO_VOUCHER"],
  ])("%s → %s", (status, expected) => {
    expect(voucherVerification(status)).toBe(expected)
  })
})
