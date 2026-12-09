// Excel and PDF downloads of a Report Bot answer — every row, not just the 200 shown in the chat.
import { downloadPdf } from "@/app/reports/_components/download-pdf"
import { openPrintWindow } from "@/app/reports/_components/open-print-window"
import type { MemberProfile } from "@/lib/report-bot/member-profile"
import type { BranchInfo } from "@/app/reports/_components/use-branch-info"
import { escapeHtml } from "@/lib/print/print-html"
import { excelFormat, formatCell } from "./format"
import type { ReportResult } from "./types"

const xml = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

function fileName(title: string, ext: string) {
  const stamp = new Date().toISOString().slice(0, 10)
  return `${title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "report"}-${stamp}.${ext}`
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Excel (SpreadsheetML .xls, opens in Excel / LibreOffice / Google Sheets) — numbers stay numbers. */
export function downloadExcel(result: ReportResult, title: string, subtitle: string) {
  const { headers, rows, totals } = result
  const styles = headers
    .map((h, i) => ({ i, fmt: excelFormat(h) }))
    .filter(x => x.fmt)
    .map(x => `<Style ss:ID="n${x.i}"><NumberFormat ss:Format="${xml(x.fmt)}"/></Style><Style ss:ID="t${x.i}"><Font ss:Bold="1"/><NumberFormat ss:Format="${xml(x.fmt)}"/></Style>`)
    .join("")
  const cell = (hi: number, v: unknown, total = false) => {
    const h = headers[hi]
    if (v === null || v === undefined || v === "") return "<Cell/>"
    if (h.type === "number" && Number.isFinite(Number(v))) return `<Cell ss:StyleID="${total ? "t" : "n"}${hi}"><Data ss:Type="Number">${Number(v)}</Data></Cell>`
    return `<Cell${total ? ' ss:StyleID="b"' : ""}><Data ss:Type="String">${xml(h.type === "date" ? formatCell(h, v) : v)}</Data></Cell>`
  }
  const hasTotals = headers.some(h => totals[h.key] !== undefined)
  const body = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#E0E0E0" ss:Pattern="Solid"/></Style><Style ss:ID="b"><Font ss:Bold="1"/></Style><Style ss:ID="title"><Font ss:Bold="1" ss:Size="13"/></Style>${styles}</Styles>
<Worksheet ss:Name="Report"><Table>
${headers.map(h => `<Column ss:Width="${h.type === "number" ? 95 : h.type === "date" ? 75 : 140}"/>`).join("")}
<Row><Cell ss:StyleID="title"><Data ss:Type="String">${xml(title)}</Data></Cell></Row>
<Row><Cell><Data ss:Type="String">${xml(subtitle)}</Data></Cell></Row>
<Row/>
<Row ss:StyleID="h">${headers.map(h => `<Cell><Data ss:Type="String">${xml(h.label)}</Data></Cell>`).join("")}</Row>
${rows.map(r => `<Row>${headers.map((h, i) => cell(i, r[h.key])).join("")}</Row>`).join("\n")}
${hasTotals ? `<Row>${headers.map((h, i) => (totals[h.key] !== undefined ? cell(i, totals[h.key], true) : i === 0 ? '<Cell ss:StyleID="b"><Data ss:Type="String">Total</Data></Cell>' : "<Cell/>")).join("")}</Row>` : ""}
</Table></Worksheet></Workbook>`
  save(new Blob([body], { type: "application/vnd.ms-excel" }), fileName(title, "xls"))
}

/** The report as an HTML table — shared by PDF and Print */
function reportHtml(result: ReportResult, subtitle: string) {
  const { headers, rows, totals } = result
  const hasTotals = headers.some(h => totals[h.key] !== undefined)
  const th = (h: (typeof headers)[number]) => `<th style="border:1px solid #999;padding:4px 6px;background:#eee;text-align:${h.type === "number" ? "right" : "left"}">${escapeHtml(h.label)}</th>`
  const td = (h: (typeof headers)[number], v: unknown, bold = false) =>
    `<td style="border:1px solid #bbb;padding:3px 6px;white-space:nowrap;${h.type === "number" ? "text-align:right;" : ""}${bold ? "font-weight:bold;" : ""}">${escapeHtml(formatCell(h, v))}</td>`
  const html = `
<div style="font-size:12px;margin-bottom:6px;color:#333">${escapeHtml(subtitle)}</div>
<table style="border-collapse:collapse;width:100%;font-size:11px">
<thead><tr><th style="border:1px solid #999;padding:4px 6px;background:#eee">#</th>${headers.map(th).join("")}</tr></thead>
<tbody>
${rows.map((r, i) => `<tr><td style="border:1px solid #bbb;padding:3px 6px;text-align:right">${i + 1}</td>${headers.map(h => td(h, r[h.key])).join("")}</tr>`).join("\n")}
${hasTotals ? `<tr><td style="border:1px solid #bbb;padding:3px 6px;font-weight:bold">Total</td>${headers.map(h => (totals[h.key] !== undefined ? td(h, totals[h.key], true) : '<td style="border:1px solid #bbb"></td>')).join("")}</tr>` : ""}
</tbody></table>`
  return html
}

/** PDF with the bank / branch header on every page (same engine as the report screens). */
export async function downloadReportPdf(result: ReportResult, title: string, subtitle: string, branchInfo: BranchInfo | null) {
  // wide reports get a smaller font so every column fits the page
  const fontScale = result.headers.length > 9 ? 0.8 : result.headers.length > 6 ? 0.9 : 1
  await downloadPdf(title, subtitle, branchInfo, reportHtml(result, subtitle), { avoidRowSplit: true, fontScale })
}

/** Browser print with the bank / branch header (same window as the report screens' Print). */
export function printReport(result: ReportResult, title: string, subtitle: string, branchInfo: BranchInfo | null) {
  openPrintWindow(title, subtitle, branchInfo, reportHtml(result, subtitle))
}

// ---------------------------------------------------------------------------
// Member profile: grouped sections
// ---------------------------------------------------------------------------
type Section = MemberProfile["sections"][number]
type FieldItem = Extract<Section, { kind: "fields" }>["items"][number]

const itemText = (it: FieldItem) =>
  it.value === null || it.value === undefined || it.value === "" ? "-"
    : it.type === "money" ? formatCell({ key: "v", label: "", type: "number", unit: "money" }, it.value)
    : it.type === "date" ? formatCell({ key: "v", label: "", type: "date" }, it.value)
    : String(it.value)

function profileHtml(p: MemberProfile) {
  const box = "border:1px solid #bbb;padding:3px 6px"
  return p.sections.map(s => {
    const head = `<h3 style="font-size:13px;margin:12px 0 4px;border-bottom:1px solid #333">${escapeHtml(s.title)}</h3>`
    if (s.kind === "fields") {
      const cells = s.items.map(it => `<td style="${box};background:#f4f4f4;width:18%">${escapeHtml(it.label)}</td><td style="${box};width:32%">${escapeHtml(itemText(it))}</td>`)
      const rows: string[] = []
      for (let i = 0; i < cells.length; i += 2) rows.push(`<tr>${cells[i]}${cells[i + 1] ?? `<td style="${box}"></td><td style="${box}"></td>`}</tr>`)
      return `${head}<table style="border-collapse:collapse;width:100%;font-size:11px">${rows.join("")}</table>`
    }
    if (!s.rows.length) return `${head}<div style="font-size:11px;color:#555">${escapeHtml(s.empty)}</div>`
    const hasTotals = Object.keys(s.totals).length > 0
    return `${head}<table style="border-collapse:collapse;width:100%;font-size:11px">
<thead><tr>${s.headers.map(h => `<th style="${box};background:#eee;text-align:${h.type === "number" ? "right" : "left"}">${escapeHtml(h.label)}</th>`).join("")}</tr></thead>
<tbody>${s.rows.map(r => `<tr>${s.headers.map(h => `<td style="${box};${h.type === "number" ? "text-align:right;" : ""}">${escapeHtml(formatCell(h, r[h.key]))}</td>`).join("")}</tr>`).join("")}
${hasTotals ? `<tr>${s.headers.map((h, i) => `<td style="${box};font-weight:bold;${h.type === "number" ? "text-align:right;" : ""}">${s.totals[h.key] !== undefined ? escapeHtml(formatCell(h, s.totals[h.key])) : i === 0 ? "Total" : ""}</td>`).join("")}</tr>` : ""}
</tbody></table>`
  }).join("\n")
}

const profileTitle = (p: MemberProfile) => `Member Profile — ${p.membershipNo} ${p.name}`.trim()

export async function downloadProfilePdf(p: MemberProfile, branchInfo: BranchInfo | null) {
  await downloadPdf(profileTitle(p), "Consolidated member details", branchInfo, profileHtml(p), { avoidRowSplit: true, fontScale: 0.9 })
}

export function printProfile(p: MemberProfile, branchInfo: BranchInfo | null) {
  openPrintWindow(profileTitle(p), "Consolidated member details", branchInfo, profileHtml(p))
}

/** One sheet, sections one below the other */
export function downloadProfileExcel(p: MemberProfile) {
  const cell = (v: unknown, num = false, style = "") =>
    v === null || v === undefined || v === "" ? "<Cell/>"
      : num && Number.isFinite(Number(v)) ? `<Cell ss:StyleID="${style || "n"}"><Data ss:Type="Number">${Number(v)}</Data></Cell>`
      : `<Cell${style ? ` ss:StyleID="${style}"` : ""}><Data ss:Type="String">${xml(v)}</Data></Cell>`
  const rows: string[] = [`<Row>${cell(profileTitle(p), false, "title")}</Row>`, "<Row/>"]
  for (const s of p.sections) {
    rows.push(`<Row>${cell(s.title, false, "title")}</Row>`)
    if (s.kind === "fields") {
      for (const it of s.items) rows.push(`<Row>${cell(it.label, false, "b")}${it.type === "money" ? cell(it.value, true) : cell(itemText(it))}</Row>`)
    } else if (!s.rows.length) {
      rows.push(`<Row>${cell(s.empty)}</Row>`)
    } else {
      rows.push(`<Row ss:StyleID="h">${s.headers.map(h => cell(h.label)).join("")}</Row>`)
      for (const r of s.rows) rows.push(`<Row>${s.headers.map(h => (h.type === "number" ? cell(r[h.key], true) : cell(h.type === "date" ? formatCell(h, r[h.key]) : r[h.key]))).join("")}</Row>`)
      if (Object.keys(s.totals).length) rows.push(`<Row>${s.headers.map((h, i) => (s.totals[h.key] !== undefined ? cell(s.totals[h.key], true, "t") : i === 0 ? cell("Total", false, "b") : "<Cell/>")).join("")}</Row>`)
    }
    rows.push("<Row/>")
  }
  const body = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#E0E0E0" ss:Pattern="Solid"/></Style><Style ss:ID="b"><Font ss:Bold="1"/></Style><Style ss:ID="title"><Font ss:Bold="1" ss:Size="12"/></Style><Style ss:ID="n"><NumberFormat ss:Format="#,##0.00"/></Style><Style ss:ID="t"><Font ss:Bold="1"/><NumberFormat ss:Format="#,##0.00"/></Style></Styles>
<Worksheet ss:Name="Member Profile"><Table>
${Array.from({ length: 9 }, () => '<Column ss:Width="110"/>').join("")}
${rows.join("\n")}
</Table></Worksheet></Workbook>`
  save(new Blob([body], { type: "application/vnd.ms-excel" }), fileName(`member-${p.membershipNo}-profile`, "xls"))
}
