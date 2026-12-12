import { describe, expect, it } from "vitest"
import {
  computeTermMaturity,
  DEFAULT_INTEREST_ROUNDING,
  interestRoundingOf,
  parsePolicyInput,
  periodInterest,
  termsOfVersion,
  type InterestRounding,
  type PolicyVersion,
} from "./fd-interest-policy"

// 2025-01-01 + 12 months = 365 days, so at 1% p.a. simple interest the calculated
// interest is exactly principal / 100: ₹12,549 → ₹125.49
const oneYearAt1Pct = (principal: number, interestRounding?: InterestRounding) =>
  computeTermMaturity({ principal, annualRate: 1, openDate: "2025-01-01", months: 12, days: 0, compounding: "NONE", interestRounding })

describe("Interest Rounding Method — final interest amount", () => {
  // [calculated interest, round down, round up]
  const table: [number, number, number][] = [
    [125.0, 125, 125],
    [125.01, 125, 126],
    [125.49, 125, 126],
    [125.99, 125, 126],
    [250.75, 250, 251],
    [125.78, 125, 126],
  ]

  it.each(table)("₹%s → Round Down ₹%s, Round Up ₹%s", (calculated, down, up) => {
    const principal = Math.round(calculated * 100)
    expect(oneYearAt1Pct(principal).totalDays).toBe(365)

    const d = oneYearAt1Pct(principal, "ROUND_DOWN")
    expect(d.interest).toBe(down)
    expect(d.maturityAmount).toBe(principal + down)

    const u = oneYearAt1Pct(principal, "ROUND_UP")
    expect(u.interest).toBe(up)
    expect(u.maturityAmount).toBe(principal + up)
  })

  it("defaults to Round Down when no method is given", () => {
    expect(oneYearAt1Pct(12599).interest).toBe(125)
    expect(DEFAULT_INTEREST_ROUNDING).toBe("ROUND_DOWN")
  })

  it("rounds only the final interest, not an intermediate paise value", () => {
    // ₹12,500.40 at 1% for a year = ₹125.004: paise-first would give ₹125.00 and stay ₹125
    expect(oneYearAt1Pct(12500.4, "ROUND_UP").interest).toBe(126)
    expect(oneYearAt1Pct(12500.4, "ROUND_DOWN").interest).toBe(125)
  })

  it("rounds compound interest the same way", () => {
    // ₹1,00,000 at 12% compounded monthly for 365 days: 100000 × (1.01^12 − 1) = ₹12,682.50…
    const base = { principal: 100000, annualRate: 12, openDate: "2025-01-01", months: 12, days: 0, compounding: "MONTHLY" as const }
    expect(computeTermMaturity({ ...base, interestRounding: "ROUND_DOWN" }).interest).toBe(12682)
    expect(computeTermMaturity({ ...base, interestRounding: "ROUND_UP" }).interest).toBe(12683)
  })

  it("does not round an exact compound interest up because of floating-point noise", () => {
    // ₹1,000 at 10% compounded yearly for one year = exactly ₹100
    const r = computeTermMaturity({
      principal: 1000, annualRate: 10, openDate: "2025-01-01", months: 12, days: 0, compounding: "YEARLY", interestRounding: "ROUND_UP",
    })
    expect(r.interest).toBe(100)
    expect(r.maturityAmount).toBe(1100)
  })

  it("uses simple interest when paid out periodically, even with compounding set", () => {
    const r = computeTermMaturity({
      principal: 100000, annualRate: 12, openDate: "2025-01-01", months: 12, days: 0,
      compounding: "MONTHLY", interestRounding: "ROUND_UP", cumulative: false,
    })
    expect(r.compounded).toBe(false)
    expect(r.interest).toBe(12000)
  })

  it("keeps maturity − principal equal to the interest, so the voucher balances", () => {
    for (const method of ["ROUND_DOWN", "ROUND_UP"] as const) {
      for (const principal of [10000.55, 25075, 99999.99, 1234567.89]) {
        const r = computeTermMaturity({ principal, annualRate: 7.25, openDate: "2025-03-15", months: 7, days: 13, interestRounding: method })
        // integer paise: debit (interest expense) = credit (added to the deposit)
        expect(Math.round(r.maturityAmount * 100) - Math.round(principal * 100)).toBe(Math.round(r.interest * 100))
        expect(Number.isInteger(r.interest)).toBe(true)
      }
    }
  })
})

describe("periodInterest (periodic payouts)", () => {
  it("rounds each payout by the method", () => {
    // ₹1,00,000 at 7.5% for 31 days = ₹636.986…
    expect(periodInterest(100000, 7.5, 31, "ROUND_DOWN")).toBe(636)
    expect(periodInterest(100000, 7.5, 31, "ROUND_UP")).toBe(637)
    expect(periodInterest(100000, 7.5, 31)).toBe(636)
    expect(periodInterest(100000, 7.5, 0, "ROUND_UP")).toBe(0)
  })
})

describe("saving the method", () => {
  const body = {
    policy_name: "FD 2026",
    scheme_id: 3,
    compounding_frequency: "NONE",
    effective_from: "2026-01-01",
    rate_slabs: [{ tenure_from_days: 7, tenure_to_days: 365, interest_rate: 7 }],
    maturity_rounding: "NEAREST_RUPEE",
  }

  it("defaults to Round Down when the form does not send it", () => {
    const r = parsePolicyInput(body)
    expect("terms" in r && r.terms.interest_rounding).toBe("ROUND_DOWN")
  })

  it("accepts Round Up and Round Down", () => {
    for (const m of ["ROUND_UP", "ROUND_DOWN"]) {
      const r = parsePolicyInput({ ...body, interest_rounding: m })
      expect("terms" in r && r.terms.interest_rounding).toBe(m)
    }
  })

  it("rejects anything else", () => {
    for (const m of ["NEAREST", "round_up", "", 1]) {
      const r = parsePolicyInput({ ...body, interest_rounding: m })
      expect("error" in r && r.error).toBe("Interest Rounding Method must be Round Down or Round Up.")
    }
  })

  it("reads versions saved before the setting existed as Round Down", () => {
    expect(interestRoundingOf(undefined)).toBe("ROUND_DOWN")
    expect(interestRoundingOf(null)).toBe("ROUND_DOWN")
    expect(interestRoundingOf("ROUND_UP")).toBe("ROUND_UP")
    const legacy = { ...body, scheme_id: 3, effective_to: null } as unknown as PolicyVersion & { scheme_id: number }
    expect(termsOfVersion(legacy).interest_rounding).toBe("ROUND_DOWN")
  })

  it("carries the saved method into later versions (edit, close, activate)", () => {
    const saved = { ...body, effective_to: null, interest_rounding: "ROUND_UP" } as unknown as PolicyVersion & { scheme_id: number }
    expect(termsOfVersion(saved).interest_rounding).toBe("ROUND_UP")
  })
})
