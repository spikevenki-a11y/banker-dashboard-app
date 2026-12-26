import { describe, expect, it } from "vitest"
import {
  CLOSE_WITH_BALANCE_MESSAGE,
  codeLabel,
  hasSavingsBalance,
  savingsCloseError,
  savingsTxnDescription,
} from "@/lib/savings-account-view"
import { nomineeSharesMemberPhone } from "@/lib/savings-nominees"

const zero = { available_balance: "0.00", clear_balance: "0.00", unclear_balance: null }

describe("closing an account with a balance", () => {
  it("refuses Closed while any balance is left, in any letter case", () => {
    expect(savingsCloseError("ACTIVE", "Closed", { ...zero, available_balance: "0.01" })).toBe(CLOSE_WITH_BALANCE_MESSAGE)
    expect(savingsCloseError("Active", "CLOSED", { ...zero, clear_balance: "500.00" })).toBe(CLOSE_WITH_BALANCE_MESSAGE)
    expect(savingsCloseError("Active", " closed ", { ...zero, unclear_balance: 10 })).toBe(CLOSE_WITH_BALANCE_MESSAGE)
  })

  it("counts a negative balance", () => {
    expect(hasSavingsBalance({ ...zero, available_balance: "-5.00" })).toBe(true)
  })

  it("allows Closed at zero balance", () => {
    expect(hasSavingsBalance(zero)).toBe(false)
    expect(savingsCloseError("ACTIVE", "Closed", zero)).toBeNull()
  })

  it("leaves other statuses and already-closed accounts alone", () => {
    expect(savingsCloseError("ACTIVE", "Dormant", { ...zero, available_balance: "100.00" })).toBeNull()
    expect(savingsCloseError("CLOSED", "Closed", { ...zero, available_balance: "100.00" })).toBeNull()
  })
})

describe("labels", () => {
  it("shows codes as words", () => {
    expect(codeLabel("DAILY_BALANCE")).toBe("Daily Balance")
    expect(codeLabel("MINIMUM_BALANCE")).toBe("Minimum Balance")
    expect(codeLabel(null)).toBe("")
  })

  it("describes a transaction by its narration, else its type", () => {
    expect(savingsTxnDescription({ narration: "Cash by self", transaction_type: "DEPOSIT" })).toBe("Cash by self")
    expect(savingsTxnDescription({ narration: "  ", transaction_type: "TRANSFER_IN" })).toBe("Transfer In")
    expect(savingsTxnDescription({ narration: null, transaction_type: null })).toBe("")
  })
})

describe("nominee with the member's phone number", () => {
  it("matches however the numbers are written", () => {
    expect(nomineeSharesMemberPhone("9000000001", "9000000001")).toBe(true)
    expect(nomineeSharesMemberPhone("+91 90000-00001", "9000000001")).toBe(true)
  })

  it("does not match different or missing numbers", () => {
    expect(nomineeSharesMemberPhone("9000000002", "9000000001")).toBe(false)
    expect(nomineeSharesMemberPhone("", "")).toBe(false)
    expect(nomineeSharesMemberPhone(null, null)).toBe(false)
  })
})
