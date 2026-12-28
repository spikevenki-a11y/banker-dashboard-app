/**
 * MIS Annexure XIII – Growth in Share Capital: the printed document, one A4 landscape page like the
 * reference.
 *
 * Reference layout: logo top-left; society and title ("Growth In Share Capital (MIS Annexure XIII)")
 * centred; "For The Month Ended : …" and "(Amt. Rs.'000)" on the right; "Scheme :" on the left with
 * "Share Capital" centred; the table S.No. | Description | No. of members (4 columns) | Share Capital
 * (Amount) (4 columns) | % achievement to plan — numbered 1 … 11 with grey headings, Total in bold;
 * Generated On / By on the right; "Page :" at the left and "1 of 1" centred at the foot.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { amt, dateTime, dmy } from "./proforma-11"
import { A13_HEADINGS, a13PeriodText, a13Thousands, type A13Line, type A13Report } from "@/lib/reports/mis-annexure-13"

export { amt, dateTime, dmy }

export const A13_TITLE = "Growth In Share Capital (MIS Annexure XIII)"
export const A13_SCHEME = "Share Capital"
export const A13_AMT_NOTE = "(Amt. Rs.'000)"
export const A13_NA = "N.A."
export const A13_NA_NOTE = "N.A. : % achievement to plan — no share capital plan (target) is recorded in the society's records."

export type A13Data = {
  to: string
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  report: A13Report
}

export const A13_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 12, marginBottomMm: 8, marginXMm: 15 } as const

/** Counts with Indian grouping (4,179). */
export const a13Count = (n: number) => n.toLocaleString("en-IN")
/** Paise shown in Rs.'000 with two decimals (8,284.50). */
export const a13Amount = (paise: number) => amt(a13Thousands(paise))
export const a13Plan = (p: number | null) => (p === null ? A13_NA : amt(p))

/** The eleven cells of a line after S.No. and Description (columns 3 … 11), as text. */
export function a13Cells(l: A13Line): string[] {
  const m = l.members
  const c = l.capital
  return [
    a13Count(m.previous), a13Count(m.addition), a13Count(m.reduction), a13Count(m.total),
    a13Amount(c.previous), a13Amount(c.addition), a13Amount(c.reduction), a13Amount(c.total),
    a13Plan(l.planPercent),
  ]
}

export function a13Notes(r: A13Report): string[] {
  return [A13_NA_NOTE, ...r.notes]
}

const UNITS = [6, 28, 10, 10, 10, 13, 12, 11, 11, 13, 11]
const UNIT_TOTAL = UNITS.reduce((t, u) => t + u, 0)
const COLGROUP = `<colgroup>${UNITS.map((u) => `<col style="width:${((u / UNIT_TOTAL) * 100).toFixed(4)}%">`).join("")}</colgroup>`

const rowHtml = (l: A13Line) =>
  `<tr class="${l.key === "total" ? "b" : ""}"><td>${l.no ?? ""}</td><td>${esc(l.label)}</td>${a13Cells(l)
    .map((v, i) => `<td class="n${i === 8 && l.planPercent === null ? " na" : ""}">${esc(v)}</td>`)
    .join("")}</tr>`

const THEAD = `<thead>
<tr><th rowspan="2">S.No.</th><th rowspan="2">Description</th><th colspan="4">${esc(A13_HEADINGS.members)}</th><th colspan="4">${esc(A13_HEADINGS.capital)}</th><th rowspan="2">${esc(A13_HEADINGS.cols[8])}</th></tr>
<tr>${A13_HEADINGS.cols.slice(0, 8).map((h) => `<th>${esc(h)}</th>`).join("")}</tr>
<tr class="num">${UNITS.map((_, i) => `<th>${i + 1}</th>`).join("")}</tr>
</thead>`

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 9pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: ${A13_PAGE.widthMm}mm; height: ${A13_PAGE.heightMm}mm;
           padding: ${A13_PAGE.marginTopMm}mm ${A13_PAGE.marginXMm}mm ${A13_PAGE.marginBottomMm}mm;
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
  .meta { display: grid; grid-template-columns: 1fr auto 1fr; align-items: end; margin: 4mm 0 3mm; }
  .meta .tl, .meta .tn { font-weight: 700; }
  .meta .tr { text-align: right; line-height: 1.35; }

  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 0.75pt solid #000; padding: 0.6mm 1mm; line-height: 1.25; vertical-align: bottom; }
  .a13 { border: 1pt solid #000; }
  .a13 thead th { font-weight: 700; text-align: center; vertical-align: middle; background: #d9d9d9; overflow-wrap: anywhere; }
  .a13 td.n { text-align: right; white-space: nowrap; }
  .a13 td.na { color: #444; }
  .a13 tr.b td { font-weight: 700; }
  .note { margin-top: 4mm; }
  .note + .note { margin-top: 1mm; }
  .gen { text-align: right; margin-top: 7mm; line-height: 1.35; }
</style>`

export function a13FileTitle(d: Pick<A13Data, "to">): string {
  return `MIS-Annexure-XIII-Growth-In-Share-Capital-${dmy(d.to)}`
}

/** The Annexure as one A4 landscape page (same for preview, print and PDF). */
export function buildA13Html(d: A13Data): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const generatedBy = String(d.generatedBy ?? "").trim()
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(A13_TITLE)}</title>
${STYLE}</head><body>
<section class="sheet">
<header>
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${d.societyName ? `<div class="society">${esc(d.societyName)}</div>` : ""}<div class="rep">${esc(A13_TITLE)}</div></div>
    <div></div>
  </div>
  <div class="meta"><div class="tl">Scheme :</div><div class="tn">${esc(A13_SCHEME)}</div><div class="tr"><div>${esc(a13PeriodText(d.to))}</div><div>${esc(A13_AMT_NOTE)}</div></div></div>
</header>
<main class="pg-body">
<table class="a13">${COLGROUP}${THEAD}<tbody>${d.report.lines.map(rowHtml).join("")}</tbody></table>
${a13Notes(d.report).map((n) => `<div class="note">${esc(n)}</div>`).join("")}
<div class="gen"><div>Generated On : ${esc(generatedOn)}</div><div>Generated By : ${esc(generatedBy || "-")}</div></div>
</main>
<footer class="pg-foot"><span>Page :</span><span class="pn">1 of 1</span><span></span></footer>
</section>
</body></html>`
}
