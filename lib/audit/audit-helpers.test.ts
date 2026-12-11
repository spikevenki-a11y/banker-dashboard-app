import { describe, it, expect } from "vitest"
import { csvField, toCsv } from "./csv"
import { parseAuditRange, AUDIT_MAX_LIMIT } from "./params"
import { QUICK_ACTIONS, canUseQuickAction } from "../quick-actions"

describe("audit CSV", () => {
  it("quotes and escapes fields", () => {
    expect(csvField('a "b", c')).toBe('"a ""b"", c"')
    expect(csvField(null)).toBe('""')
  })
  it("neutralises spreadsheet formulas in text", () => {
    expect(csvField("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`)
    expect(csvField("@cmd")).toBe(`"'@cmd"`)
    expect(csvField(-5)).toBe('"-5"') // numbers stay numbers
  })
  it("starts with a BOM and uses CRLF", () => {
    expect(toCsv(["A"], [[1]])).toBe('﻿"A"\r\n"1"\r\n')
  })
})

describe("audit date range", () => {
  const p = (q: string) => parseAuditRange(new URLSearchParams(q), new Date("2026-12-11T10:00:00Z"))
  it("defaults to the last 30 days", () => {
    expect(p("")).toEqual({ from: "2026-11-11", to: "2026-12-11", limit: 500 })
  })
  it("rejects bad input", () => {
    expect(p("from=2026-13-01")).toHaveProperty("error")
    expect(p("from=2026-12-11&to=2026-12-01")).toHaveProperty("error")
    expect(p("from=2024-01-01&to=2026-01-01")).toHaveProperty("error")
    expect(p("from=x'; drop table users;--")).toHaveProperty("error")
  })
  it("caps the limit", () => {
    expect(p(`limit=999999`)).toMatchObject({ limit: AUDIT_MAX_LIMIT })
    expect(p(`limit=-1`)).toMatchObject({ limit: 500 })
  })
})

describe("quick actions follow the shared page rules", () => {
  it("never offer an Auditor an operational action", () => {
    const offered = QUICK_ACTIONS.filter((a) => canUseQuickAction(a, "auditor")).map((a) => a.href)
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.every((h) => h.startsWith("/reports") || h === "/fas/verify-vouchers" || h === "/report-bot")).toBe(true)
  })
  it("leave other roles' actions as they were", () => {
    const before = (role: string) => QUICK_ACTIONS.filter((a) => !a.requiresAdmin || role === "admin").length
    for (const role of ["admin", "banker", "manager"]) {
      expect(QUICK_ACTIONS.filter((a) => canUseQuickAction(a, role)).length).toBe(before(role))
    }
  })
})
