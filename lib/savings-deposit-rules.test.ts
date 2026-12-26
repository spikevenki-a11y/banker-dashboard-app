import { describe, expect, it } from "vitest"
import type { Paise } from "@/lib/money"
import {
  PAN_DAILY_CASH_THRESHOLD,
  checkDepositAmount,
  depositAmountInWords,
  depositLimitsOf,
  depositPanError,
  isPanRequiredForDeposit,
  maskPanNo,
  normalizePan,
} from "./savings-deposit-rules"

const P = (n: number) => n as Paise
const NO_LIMITS = depositLimitsOf({})
const LIMITS = depositLimitsOf({ minimum_deposit: "100.00", maximum_deposit: "500000.00", max_cash_deposit_per_txn: "200000.00" })

describe("depositLimitsOf", () => {
  it("reads pg NUMERIC strings as paise", () => {
    expect(LIMITS).toEqual({ minimum: 10_000, maximum: 50_000_000, maxCashPerTxn: 20_000_000 })
  })
  it("treats null, 0, negative and junk as no limit", () => {
    expect(depositLimitsOf({ minimum_deposit: null, maximum_deposit: "0.00", max_cash_deposit_per_txn: "-5" })).toEqual({
      minimum: 0, maximum: 0, maxCashPerTxn: 0,
    })
    expect(depositLimitsOf({ max_cash_deposit_per_txn: "abc" }).maxCashPerTxn).toBe(0)
  })
})

describe("checkDepositAmount", () => {
  it("refuses blank", () => {
    expect(checkDepositAmount("", "CASH", NO_LIMITS)).toEqual({ ok: false, error: "Enter the deposit amount." })
    expect(checkDepositAmount("   ", "CASH", NO_LIMITS).ok).toBe(false)
    expect(checkDepositAmount(undefined, "CASH", NO_LIMITS).ok).toBe(false)
    expect(checkDepositAmount(null, "CASH", NO_LIMITS).ok).toBe(false)
  })
  it("refuses zero", () => {
    expect(checkDepositAmount("0", "CASH", NO_LIMITS)).toEqual({ ok: false, error: "Deposit amount must be more than ₹0.00." })
    expect(checkDepositAmount("0.00", "TRANSFER", NO_LIMITS).ok).toBe(false)
    expect(checkDepositAmount(0, "CASH", NO_LIMITS).ok).toBe(false)
  })
  it("refuses negative", () => {
    expect(checkDepositAmount("-1", "CASH", NO_LIMITS)).toEqual({ ok: false, error: "Deposit amount cannot be negative." })
    expect(checkDepositAmount(-0.01, "CASH", NO_LIMITS).ok).toBe(false)
  })
  it("refuses non-numbers and more than 2 decimals", () => {
    expect(checkDepositAmount("abc", "CASH", NO_LIMITS).ok).toBe(false)
    expect(checkDepositAmount("10.555", "CASH", NO_LIMITS).ok).toBe(false)
    expect(checkDepositAmount({}, "CASH", NO_LIMITS).ok).toBe(false)
  })
  it("accepts a plain amount in exact paise", () => {
    expect(checkDepositAmount("1234.56", "CASH", NO_LIMITS)).toEqual({ ok: true, amount: 123_456 })
    expect(checkDepositAmount("0.01", "CASH", NO_LIMITS)).toEqual({ ok: true, amount: 1 })
    expect(checkDepositAmount(1234.5, "TRANSFER", NO_LIMITS)).toEqual({ ok: true, amount: 123_450 })
  })
  it("applies the scheme minimum (the minimum itself is allowed)", () => {
    expect(checkDepositAmount("99.99", "CASH", LIMITS)).toEqual({ ok: false, error: "Minimum deposit for this scheme is ₹100.00." })
    expect(checkDepositAmount("100", "CASH", LIMITS).ok).toBe(true)
  })
  it("applies the scheme maximum to every voucher type (exactly at the limit is allowed)", () => {
    expect(checkDepositAmount("500000", "TRANSFER", LIMITS).ok).toBe(true)
    expect(checkDepositAmount("500000.01", "TRANSFER", LIMITS)).toEqual({ ok: false, error: "Maximum deposit for this scheme is ₹5,00,000.00." })
  })
  it("applies the cash limit per transaction to CASH only (exactly at the limit is allowed)", () => {
    expect(checkDepositAmount("200000", "CASH", LIMITS)).toEqual({ ok: true, amount: 20_000_000 })
    expect(checkDepositAmount("200000.01", "CASH", LIMITS)).toEqual({
      ok: false,
      error: "Cash deposit limit for this scheme is ₹2,00,000.00 per transaction.",
    })
    expect(checkDepositAmount("200000.01", "TRANSFER", LIMITS).ok).toBe(true)
    expect(checkDepositAmount("200000.01", "", LIMITS).ok).toBe(true) // type not picked yet
  })
  it("has no cash limit when the scheme sets none", () => {
    expect(checkDepositAmount("99999999.99", "CASH", NO_LIMITS).ok).toBe(true)
  })
})

describe("isPanRequiredForDeposit", () => {
  const T = PAN_DAILY_CASH_THRESHOLD
  it("threshold is ₹10,00,000.00", () => {
    expect(T).toBe(100_000_000)
  })
  it("today's cash + this deposit just below, exactly at, and above ₹10 lakh", () => {
    expect(isPanRequiredForDeposit("CASH", P(0), P(T - 1))).toBe(false)
    expect(isPanRequiredForDeposit("CASH", P(0), P(T))).toBe(false) // exactly ₹10,00,000.00: not more than
    expect(isPanRequiredForDeposit("CASH", P(0), P(T + 1))).toBe(true)
  })
  it("counts deposits already made today (several accounts summed by the server)", () => {
    expect(isPanRequiredForDeposit("CASH", P(60_000_000), P(40_000_000))).toBe(false) // 6L + 4L = 10L
    expect(isPanRequiredForDeposit("CASH", P(60_000_000), P(40_000_001))).toBe(true)
    expect(isPanRequiredForDeposit("CASH", P(T), P(1))).toBe(true)
  })
  it("never for transfer deposits", () => {
    expect(isPanRequiredForDeposit("TRANSFER", P(T), P(T))).toBe(false)
    expect(isPanRequiredForDeposit("", P(T), P(T))).toBe(false)
  })
})

describe("PAN", () => {
  it("normalizes spaces and case", () => {
    expect(normalizePan(" abcpk 1234f ")).toBe("ABCPK1234F")
    expect(normalizePan(null)).toBe("")
  })
  it("is required when asked for", () => {
    expect(depositPanError("")).toMatch(/PAN is required/)
    expect(depositPanError("  ")).toMatch(/PAN is required/)
  })
  it("checks the format", () => {
    expect(depositPanError("ABCPK1234F")).toBeNull()
    expect(depositPanError("abcpk1234f")).toBeNull()
    expect(depositPanError("ABCPK1234")).toMatch(/exactly 10 characters/)
    expect(depositPanError("ABCP11234F")).toMatch(/first 5 characters/)
    expect(depositPanError("ABCPKX234F")).toMatch(/6 to 9/)
    expect(depositPanError("ABCPK12345")).toMatch(/last character/)
    expect(depositPanError("ABCXK1234F")).toMatch(/4th character/)
  })
  it("checks the 5th character against the holder's surname", () => {
    expect(depositPanError("ABCPK1234F", "Ravi Kumar")).toBeNull()
    expect(depositPanError("ABCPS1234F", "Ravi Kumar")).toMatch(/5th character/)
  })
  it("masks all but the last 4", () => {
    expect(maskPanNo("abcpk1234f")).toBe("XXXXXX234F")
    expect(maskPanNo("")).toBe("")
  })
})

describe("depositAmountInWords", () => {
  it("Indian system with lakh / crore and paise", () => {
    expect(depositAmountInWords(P(10_568_050))).toBe("Rupees One lakh, five thousand, six hundred and eighty and fifty paise Only")
    expect(depositAmountInWords(P(100_000_000))).toBe("Rupees Ten lakh Only")
    expect(depositAmountInWords(P(1_234_567_801))).toBe(
      "Rupees One crore, twenty-three lakh, forty-five thousand, six hundred and seventy-eight and one paise Only"
    )
    expect(depositAmountInWords(P(5))).toBe("Rupees Zero and five paise Only")
  })
})
