/**
 * MIS Annexure I – Coverage of Membership: the printed document, one A4 landscape page like the
 * reference.
 *
 * Reference layout: logo top-left; society and title ("Coverage Of Membership For The Month Ended
 * … (MIS Annexure I)") centred; "From Date : …" / "To : …" on the right; "Scheme :" on the left with
 * "All Members" centred; the table Sr. | Particulars | SF / MF | Others | Total (Col.3 + Col.4) |
 * Of the Total: SC / ST, Minorities, Women, Share croppers / Oral Lessees / Tenant Farmers, SHGs —
 * numbered 1 … 10 with grey headings, row 5 in bold; Generated On / By on the right; "Page :" at the
 * left and "1 of 1" centred at the foot.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { dateTime, dmy } from "./proforma-11"
import { A1_CELLS, annexure1Title, type A1Line, type A1Report } from "@/lib/reports/mis-annexure-1"

export { dateTime, dmy }

export const A1_SCHEME = "All Members"
export const A1_NA = "N.A."
/** Why some cells are 0: not recorded (shown as 0, as in the MIS format) */
export const A1_NOT_RECORDED_NOTE =
  "0 in row 1 (agricultural families) and in the SF/MF, Share croppers / Oral Lessees / Tenant Farmers and SHGs columns: not recorded in the society's records. All members are counted under Others (Col. 4)."

export type A1Data = {
  from: string
  to: string
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  report: A1Report
}

export const A1_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 12, marginBottomMm: 8, marginXMm: 15 } as const

/** Indian digit grouping for counts (4,179), or N.A. */
export const a1Count = (v: number | null) => (v === null ? A1_NA : v.toLocaleString("en-IN"))

/** Lines under the table: the unrecorded zeros explained, then what the data left out. */
export function a1Notes(r: A1Report): string[] {
  return [A1_NOT_RECORDED_NOTE, ...r.notes]
}

export function a1PeriodLines(d: Pick<A1Data, "from" | "to">): string[] {
  return [`From Date : ${dmy(d.from)}`, `To : ${dmy(d.to)}`]
}

// Reference column widths (Excel character units): Sr. 6, Particulars 46, then the eight figures
const UNITS = [6, 46, 10, 10, 12, 10, 11, 10, 15, 10]
const UNIT_TOTAL = UNITS.reduce((t, u) => t + u, 0)
const COLGROUP = `<colgroup>${UNITS.map((u) => `<col style="width:${((u / UNIT_TOTAL) * 100).toFixed(4)}%">`).join("")}</colgroup>`

const rowHtml = (l: A1Line) =>
  `<tr class="${l.bold ? "b" : ""}"><td>${l.no}</td><td>${esc(l.label)}</td>${A1_CELLS.map((c) => {
    const v = l.cells[c.key]
    return `<td class="n${v === null ? " na" : ""}">${esc(a1Count(v))}</td>`
  }).join("")}</tr>`

const THEAD = `<thead>
<tr><th rowspan="2">Sr.</th><th rowspan="2">Particulars</th>${A1_CELLS.slice(0, 3).map((c) => `<th rowspan="2">${esc(c.label)}</th>`).join("")}<th colspan="5">Of the Total</th></tr>
<tr>${A1_CELLS.slice(3).map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr>
<tr class="num">${UNITS.map((_, i) => `<th>${i + 1}</th>`).join("")}</tr>
</thead>`

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 9pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: ${A1_PAGE.widthMm}mm; height: ${A1_PAGE.heightMm}mm;
           padding: ${A1_PAGE.marginTopMm}mm ${A1_PAGE.marginXMm}mm ${A1_PAGE.marginBottomMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; padding-top: 2mm; display: grid; grid-template-columns: 1fr auto 1fr; }
  .pg-foot .pn { font-weight: 700; }
  @media screen { body { background: #e5e7eb; padding: 8mm 0; } .sheet { margin: 0 auto; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); } }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  .band { display: grid; grid-template-columns: 20mm minmax(0, 1fr) 20mm; align-items: start; }
  .logo-cell img { filter: none !important; max-height: 12mm; }
  .titles { text-align: center; padding-top: 2mm; }
  .society { font-size: 12pt; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
  .rep { font-size: 10pt; font-weight: 700; margin-top: 4mm; }
  .dates { text-align: right; margin-top: 4mm; line-height: 1.35; }
  .scheme { display: grid; grid-template-columns: 1fr auto 1fr; font-weight: 700; margin: -4mm 0 3mm; }

  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 0.75pt solid #000; padding: 0.6mm 1mm; line-height: 1.25; vertical-align: bottom; }
  .a1 { border: 1pt solid #000; }
  .a1 thead th { font-weight: 700; text-align: center; vertical-align: middle; background: #d9d9d9; overflow-wrap: anywhere; }
  .a1 td.n { text-align: right; white-space: nowrap; }
  .a1 td.na { color: #444; }
  .a1 tr.b td { font-weight: 700; }
  .note { margin-top: 4mm; }
  .note + .note { margin-top: 1mm; }
  .gen { text-align: right; margin-top: 7mm; line-height: 1.35; }
</style>`

export function a1FileTitle(d: Pick<A1Data, "from" | "to">): string {
  return `MIS-Annexure-I-Coverage-Of-Membership-${dmy(d.from)}-to-${dmy(d.to)}`
}

/** The Annexure as one paginated A4 landscape page (same for preview, print and PDF). */
export function buildA1Html(d: A1Data): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const generatedBy = String(d.generatedBy ?? "").trim()
  const title = annexure1Title(d.from, d.to)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${STYLE}</head><body>
<section class="sheet">
<header>
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${d.societyName ? `<div class="society">${esc(d.societyName)}</div>` : ""}<div class="rep">${esc(title)}</div></div>
    <div></div>
  </div>
  <div class="dates">${a1PeriodLines(d).map((l) => `<div>${esc(l)}</div>`).join("")}</div>
  <div class="scheme"><div>Scheme :</div><div>${esc(A1_SCHEME)}</div><div></div></div>
</header>
<main class="pg-body">
<table class="a1">${COLGROUP}${THEAD}<tbody>${d.report.lines.map(rowHtml).join("")}</tbody></table>
${a1Notes(d.report).map((n) => `<div class="note">${esc(n)}</div>`).join("")}
<div class="gen"><div>Generated On : ${esc(generatedOn)}</div><div>Generated By : ${esc(generatedBy || "-")}</div></div>
</main>
<footer class="pg-foot"><span>Page :</span><span class="pn">1 of 1</span><span></span></footer>
</section>
</body></html>`
}
