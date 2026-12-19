/**
 * MIS Annexure V – Medium and Long Term Loans Issued During the Year According to Categories of
 * Borrowers: the printed document, A4 landscape like the reference, built as explicit pages.
 *
 * Reference layout (columns A … R): logo in A; society and title centred; "For The Month Ended"
 * on the right; "Scheme :" on the left, the scheme centred and "(Amt. Rs.'000)" on the right; the
 * table S.No | Purpose | SF/MF | Others | Total | Of the Total: SC/ST, Minorities, Women,
 * Share croppers / Oral Lessees / Tenant Farmers, SHGs — each No. and Amt. — numbered 1 … 18, with
 * grey headings; sections I … IV with Total (A), Grand Total (B) and Total (A + B) in bold; the
 * note; Generated On / By on the right; "Page :" at the left and "x of y" centred at the foot.
 *
 * Page breaks: the header and the column headings repeat on every page; a section heading is
 * never left at the foot of a page without its first row, and a total never starts a page.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { amt, dateTime, dmy } from "./proforma-11"
import { A5_CELLS, thousands, type A5Cell, type A5Line, type A5Report } from "@/lib/reports/mis-annexure-5"

export { amt, dateTime, dmy }

export const A5_TITLE = "Medium And Long Term Loans Issued During The Year According To Categories Of Borrowers (MIS Annexure V)"
export const A5_AMT_NOTE = "(Amt. Rs.'000)"
export const A5_NOTE = "Note: Term loans given under KCC should also be reported (not applicable for ARDB). No. columns are counts; Amt. columns in Rs. thousands."
export const A5_NA = "N.A."
export const A5_NA_NOTE =
  "N.A. : not recorded in the society's records – SF/MF, share cropper / oral lessee / tenant farmer and SHG status of borrowers, and SGSY / Government-sponsored programme of loans."

export type A5Data = {
  from: string
  to: string
  /** "For The Month Ended : …" or "For The Period : … to …" */
  periodText: string
  /** "Scheme :" value */
  schemeName: string
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  report: A5Report
}

export const A5_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 12, marginBottomMm: 8, marginXMm: 15 } as const
export const A5_CONTENT_MM = A5_PAGE.widthMm - 2 * A5_PAGE.marginXMm // 267
const SAFETY_MM = 2
// Reference column widths (Excel character units): S.No 5, Purpose 34, then No. 7 / Amt. 10 × 8
const UNITS = [5, 34, ...Array.from({ length: 8 }, () => [7, 10]).flat()]
const UNIT_TOTAL = UNITS.reduce((t, u) => t + u, 0)
const COLGROUP = `<colgroup>${UNITS.map((u) => `<col style="width:${((u / UNIT_TOTAL) * 100).toFixed(4)}%">`).join("")}</colgroup>`
const COL_A_MM = (UNITS[0] / UNIT_TOTAL) * A5_CONTENT_MM

/** Count, or N.A. when the category is not recorded. */
export const cellNo = (c: A5Cell | null) => (c ? String(c.no) : A5_NA)
/** Amount in Rs.'000, or N.A. */
export const cellAmt = (c: A5Cell | null) => (c ? amt(thousands(c.paise)) : A5_NA)

export function hasNA(r: A5Report): boolean {
  return r.lines.some((l) => l.kind !== "section" && A5_CELLS.some((c) => l.cells[c.key] === null))
}

/** Extra lines under the reference note: N.A. explained, loans left out of the purpose rows. */
export function extraNotes(r: A5Report): string[] {
  const out: string[] = []
  if (hasNA(r)) out.push(A5_NA_NOTE)
  if (r.unclassified.length) {
    const paise = r.unclassified.reduce((t, l) => t + l.paise, 0)
    const no = r.unclassified.filter((l) => l.counted).length
    out.push(`Not shown above (loan purpose not mapped to an Annexure V row): No. ${no}, Amt. ${amt(thousands(paise))}.`)
  }
  return out
}

// ── Lines ────────────────────────────────────────────────────────────────────

export type A5PrintLine = { stick: boolean; html: string }

const cellsHtml = (l: Exclude<A5Line, { kind: "section" }>) =>
  A5_CELLS.map((c) => {
    const v = l.cells[c.key]
    const na = v === null ? " na" : ""
    return `<td class="n${na}">${esc(cellNo(v))}</td><td class="a${na}">${esc(cellAmt(v))}</td>`
  }).join("")

export function tableLines(d: A5Data): A5PrintLine[] {
  const out: A5PrintLine[] = []
  let afterSection = false
  for (const l of d.report.lines) {
    if (l.kind === "section") {
      out.push({ stick: false, html: `<tr class="sec"><td>${esc(l.no)}</td><td>${esc(l.label)}</td>${'<td class="e"></td>'.repeat(16)}</tr>` })
      afterSection = true
    } else if (l.kind === "row") {
      out.push({ stick: afterSection, html: `<tr class="row"><td>${esc(l.no)}</td><td>${esc(l.label)}</td>${cellsHtml(l)}</tr>` })
      afterSection = false
    } else {
      out.push({ stick: true, html: `<tr class="tot"><td>${esc(l.no)}</td><td>${esc(l.label)}</td>${cellsHtml(l)}</tr>` })
      afterSection = false
    }
  }
  return out
}

// ── Page parts ───────────────────────────────────────────────────────────────

function headerHtml(d: A5Data): string {
  return `<header class="pg-head">
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${d.societyName ? `<div class="society">${esc(d.societyName)}</div>` : ""}<div class="rep">${esc(A5_TITLE)}</div></div>
    <div></div>
  </div>
  <div class="meta1">${esc(d.periodText)}</div>
  <div class="meta2"><div class="tl">Scheme :</div><div class="tn">${esc(d.schemeName)}</div><div class="amtnote">${esc(A5_AMT_NOTE)}</div></div>
</header>`
}

const THEAD = `<thead>
<tr><th rowspan="3">S.No</th><th rowspan="3">Purpose</th><th colspan="2" rowspan="2">SF/MF</th><th colspan="2" rowspan="2">Others</th><th colspan="2" rowspan="2">Total</th><th colspan="10">Of the Total</th></tr>
<tr>${A5_CELLS.slice(3).map((c) => `<th colspan="2">${esc(c.label)}</th>`).join("")}</tr>
<tr>${A5_CELLS.map(() => "<th>No.</th><th>Amt.</th>").join("")}</tr>
<tr class="num">${UNITS.map((_, i) => `<th>${i + 1}</th>`).join("")}</tr>
</thead>`

const tableHtml = (rows: string[]) => `<table class="a5">${COLGROUP}${THEAD}<tbody>${rows.join("")}</tbody></table>`

function endHtml(d: A5Data, generatedOn: string, generatedBy: string): string {
  const notes = [A5_NOTE, ...extraNotes(d.report)]
  return `<div class="end">${notes.map((n, i) => `<div class="note${i ? " more" : ""}">${esc(n)}</div>`).join("")}
<div class="gen"><div>Generated On : ${esc(generatedOn)}</div><div>Generated By : ${esc(generatedBy || "-")}</div></div></div>`
}

const footerHtml = (page: number, pages: number) =>
  `<footer class="pg-foot"><span class="pl">Page :</span><span class="pn">${page} of ${pages}</span><span></span></footer>`

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 8pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  .sheet { width: ${A5_PAGE.widthMm}mm; height: ${A5_PAGE.heightMm}mm;
           padding: ${A5_PAGE.marginTopMm}mm ${A5_PAGE.marginXMm}mm ${A5_PAGE.marginBottomMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head { flex: none; margin-bottom: 3mm; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; padding-top: 2mm; display: grid; grid-template-columns: 1fr auto 1fr; }
  .pg-foot .pn { font-weight: 700; }

  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  /* Logo in column A; society and title centred on the page */
  .band { display: grid; grid-template-columns: ${COL_A_MM.toFixed(2)}mm minmax(0, 1fr) ${COL_A_MM.toFixed(2)}mm; align-items: start; }
  .logo-cell { display: flex; justify-content: flex-start; }
  .logo-cell img { filter: none !important; max-height: 11mm; }
  .titles { text-align: center; padding-top: 2mm; }
  .society { font-size: 11.5pt; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
  .rep { font-size: 9.5pt; font-weight: 700; margin-top: 3.5mm; }
  .meta1 { text-align: right; margin-top: 3mm; }
  .meta2 { display: grid; grid-template-columns: 1fr auto 1fr; align-items: baseline; }
  .meta2 .tl, .meta2 .tn { font-weight: 700; }
  .meta2 .tn { text-align: center; }
  .meta2 .amtnote { text-align: right; }

  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  tr { break-inside: avoid; }
  th, td { border: 0.75pt solid #000; padding: 0.25mm 0.7mm; line-height: 1.2; vertical-align: top; }
  .a5 { border: 1pt solid #000; }
  .a5 thead th { font-weight: 700; text-align: center; vertical-align: middle; background: #d9d9d9; overflow-wrap: anywhere; }
  .a5 tbody td { overflow-wrap: anywhere; }
  .a5 td.n, .a5 td.a { text-align: right; white-space: nowrap; vertical-align: bottom; }
  .a5 td.na { color: #444; }
  .a5 tr.sec td, .a5 tr.tot td { font-weight: 700; }
  .note { margin-top: 5mm; }
  .note.more { margin-top: 1mm; }
  .gen { text-align: right; margin-top: 7mm; line-height: 1.35; }
</style>`

function documentHtml(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${STYLE}</head><body>
${body}
</body></html>`
}

// ── Pagination ───────────────────────────────────────────────────────────────

export type A5Layout = {
  /** Height of the page body (between the page header and the footer) */
  bodyMm: number
  /** Column headings at the top of every page */
  headMm: number
  /** Notes and Generated On / By after the table */
  endMm: number
  lineMm: number[]
}

/** Rough heights, used only when no measured layout is given (on the large side). */
export function estimateA5Layout(d: A5Data): A5Layout {
  return {
    bodyMm: A5_PAGE.heightMm - A5_PAGE.marginTopMm - A5_PAGE.marginBottomMm - 37,
    headMm: 4 * 4.4,
    endMm: 24 + 4.5 * extraNotes(d.report).length,
    lineMm: tableLines(d).map((l) => (/(Animal|Other agricultural|Other Priority)/.test(l.html) ? 7.6 : 4.1)),
  }
}

export function paginateA5(d: A5Data, layout: A5Layout): number[][] {
  const lines = tableLines(d)
  const h = (i: number) => layout.lineMm[i] ?? 4.4
  const room = Math.max(60, layout.bodyMm - SAFETY_MM)
  const units: number[][] = []
  lines.forEach((l, i) => (l.stick && units.length ? units[units.length - 1].push(i) : units.push([i])))
  const pages: number[][] = [[]]
  let used = layout.headMm
  units.forEach((u, k) => {
    const unitMm = u.reduce((t, i) => t + h(i), 0) + (k === units.length - 1 ? layout.endMm : 0)
    if (pages[pages.length - 1].length && used + unitMm > room) {
      pages.push([])
      used = layout.headMm
    }
    pages[pages.length - 1].push(...u)
    used += u.reduce((t, i) => t + h(i), 0)
  })
  return pages
}

// ── Documents ────────────────────────────────────────────────────────────────

export function a5FileTitle(d: Pick<A5Data, "from" | "to">): string {
  return `MIS-Annexure-V-MT-LT-Loans-${dmy(d.from)}-to-${dmy(d.to)}`
}

export function buildA5Html(d: A5Data, layout: A5Layout = estimateA5Layout(d)): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const generatedBy = String(d.generatedBy ?? "").trim()
  const lines = tableLines(d)
  const pages = paginateA5(d, layout)
  const sheets = pages.map(
    (p, i) => `<section class="sheet">
${headerHtml(d)}
<main class="pg-body">
${tableHtml(p.map((k) => lines[k].html))}
${i === pages.length - 1 ? endHtml(d, generatedOn, generatedBy) : ""}
</main>
${footerHtml(i + 1, pages.length)}
</section>`
  )
  return documentHtml(A5_TITLE, sheets.join("\n"))
}

/** Unpaginated copy used only to measure heights in the browser. */
export function buildA5MeasureHtml(d: A5Data): string {
  const lines = tableLines(d)
  return documentHtml(
    "MIS Annexure V (measure)",
    `<section class="sheet" id="m-page">${headerHtml(d)}<main class="pg-body"></main>${footerHtml(1, 1)}</section>
<div class="m-flow" style="width:${A5_CONTENT_MM}mm">
<div id="m-head" style="display:flow-root">${tableHtml([])}</div>
<div id="m-lines">${tableHtml(lines.map((l) => l.html))}</div>
<div id="m-end" style="display:flow-root">${endHtml(d, "00-00-0000 00:00:00", "-")}</div>
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
