import { describe, expect, it } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  REPORT_LOGO_HEIGHT_MM,
  REPORT_LOGO_MISSING_MESSAGE,
  REPORT_LOGO_NATURAL,
  REPORT_LOGO_PATH,
  REPORT_LOGO_WIDTH_MM,
  reportLogoImgHtml,
} from "./report-logo"
import { buildReportHeaderHtml } from "./report-header"
import { buildDayBookHtml } from "./day-book"
import { buildCashBookHtml } from "./cash-book"

const file = join(process.cwd(), "public", REPORT_LOGO_PATH)

describe("report logo asset", () => {
  it("exists at public/images/NCARDB_LOGO.png", () => {
    expect(existsSync(file), `${REPORT_LOGO_MISSING_MESSAGE}. Every report header needs this file.`).toBe(true)
  })

  it("matches the recorded pixel size, so the printed aspect ratio is exact", () => {
    const png = readFileSync(file)
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG")
    expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual(REPORT_LOGO_NATURAL)
    expect(REPORT_LOGO_WIDTH_MM / REPORT_LOGO_HEIGHT_MM).toBeCloseTo(
      REPORT_LOGO_NATURAL.width / REPORT_LOGO_NATURAL.height,
      3
    )
  })
})

describe("report headers", () => {
  const img = reportLogoImgHtml()

  it("logo markup uses the shared file and size, and reports a missing file", () => {
    expect(img).toContain(REPORT_LOGO_PATH)
    expect(img).toContain(`height:${REPORT_LOGO_HEIGHT_MM}mm`)
    expect(img).toContain(`data-missing="${REPORT_LOGO_MISSING_MESSAGE}"`)
    expect(img).toContain("onerror=")
  })

  it("standard report header places the logo after (right of) the bank block", () => {
    const html = buildReportHeaderHtml("Member Report", "01-04-2026 to 31-03-2027", { bank_name: "Test Bank" })
    expect(html.indexOf(REPORT_LOGO_PATH)).toBeGreaterThan(html.indexOf("Test Bank"))
    expect(html).toContain("justify-content:flex-end")
    expect(html).toContain("Member Report")
  })

  it("cash book (portrait) has the logo top-left, the branch name (no bank name), and no header rule", () => {
    const cash = buildCashBookHtml({
      bankName: "Test Bank Full Registered Name",
      branchName: "Test Branch",
      days: [{ date: "2026-11-17", openingBalance: 0, lines: [] }],
    } as unknown as Parameters<typeof buildCashBookHtml>[0])
    expect(cash).toContain(REPORT_LOGO_PATH)
    expect(cash.indexOf(REPORT_LOGO_PATH)).toBeLessThan(cash.indexOf('class="titles"'))
    expect(cash).not.toContain("Test Bank Full Registered Name")
    // Branch name first, directly above the report title
    expect(cash).toContain('<div class="titles"><div class="branch">Test Branch</div><div class="rep">')
    const css = (sel: string) => cash.match(new RegExp(`\${sel} \{[^}]*\}`))?.[0] ?? ""
    expect(css(".pg-head")).not.toContain("border")
    expect(css(".pg-foot")).toContain("border-top: 1px solid #000") // footer rule kept
    const sheets = cash.split('<section class="sheet">').length - 1
    expect(cash.split(`src="${REPORT_LOGO_PATH}"`).length - 1).toBe(sheets) // one logo per page
  })

  it("day book (Legal landscape) has the logo at the left of the header on every page", () => {
    const day = buildDayBookHtml({ date: "2026-11-17", bankName: "Test Bank", branchName: "Test Branch", groups: [], openingBalance: 0 })
    // Landscape sheets, so the PDF download keeps landscape orientation
    expect(day).toContain('<section class="sheet landscape">')
    expect(day).toContain("size: legal landscape")
    expect(day).toContain(REPORT_LOGO_PATH)
    // Bank day-book format: logo first, then the branch name / title
    expect(day.indexOf(REPORT_LOGO_PATH)).toBeLessThan(day.indexOf('class="titles"'))
    const sheets = day.split('<section class="sheet landscape">').length - 1
    expect(day.split(`src="${REPORT_LOGO_PATH}"`).length - 1).toBe(sheets) // one logo per page
    // Only the branch name (no bank name) above the title on every page
    expect(day).not.toContain("Test Bank")
    expect(day.split('<div class="titles"><div class="branch">Test Branch</div><div class="rep">').length - 1).toBe(sheets)
  })
})
