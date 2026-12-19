import { describe, expect, it } from "vitest"
import {
  financialYearLabel,
  financialYearOf,
  financialYearStartDate,
  isValidFinancialYear,
  openingBalanceDate,
  previousDay,
} from "./financial-year"

describe("financial year dates", () => {
  it("FY 2024–2025 starts 2024-04-01 and opens on 2024-03-31", () => {
    expect(financialYearLabel(2024)).toBe("2024–2025")
    expect(financialYearStartDate(2024)).toBe("2024-04-01")
    expect(openingBalanceDate(2024)).toBe("2024-03-31")
  })

  it("calculates the opening date for every year", () => {
    expect(openingBalanceDate(2025)).toBe("2025-03-31")
    expect(openingBalanceDate(1999)).toBe("1999-03-31")
  })

  it("previousDay crosses month, year and leap-day boundaries", () => {
    expect(previousDay("2024-03-01")).toBe("2024-02-29")
    expect(previousDay("2023-03-01")).toBe("2023-02-28")
    expect(previousDay("2025-01-01")).toBe("2024-12-31")
  })

  it("previousDay does not depend on the local timezone", () => {
    const tz = process.env.TZ
    for (const zone of ["Asia/Kolkata", "America/Los_Angeles", "Pacific/Kiritimati", "UTC"]) {
      process.env.TZ = zone
      expect(previousDay("2024-04-01")).toBe("2024-03-31")
    }
    process.env.TZ = tz
  })

  it("financialYearOf uses an April start", () => {
    expect(financialYearOf("2025-03-31")).toBe(2024)
    expect(financialYearOf("2025-04-01")).toBe(2025)
  })

  it("rejects invalid years", () => {
    expect(isValidFinancialYear(2024)).toBe(true)
    expect(isValidFinancialYear(2024.5)).toBe(false)
    expect(isValidFinancialYear("2024")).toBe(false)
  })
})
