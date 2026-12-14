/**
 * Gold Stock Register (Proforma 24): the printed document, A4 landscape like the reference,
 * built as explicit pages.
 *
 * Reference layout (columns A … I: 10, 12, 11, 10, 12, 11, 10, 10, 16, left-aligned on the page):
 * logo in A, society (14pt bold) and title (12pt bold) centred over B … I; "From Date : …" on the
 * right, then "Scheme :" | scheme (centred on E) | "To : …"; the register S. No. | Gold bags lodged
 * (Date of lodgement, Loan No., No. of Bags) | Gold bags withdrawn (Date of withdrawal, Loan No.,
 * No. of Bags) | Total No. of bags in safe | Signature of Joint Custodians, numbered 1 … 9, ending
 * in Total; the Note (a) and (b); Generated On / By on the right; "Page x of y" centred at the
 * foot. Body 11pt Calibri, thin borders.
 *
 * The register opens with the bags in the safe brought forward (the reference's first figure
 * already includes them) and its Total carries the bags in the safe at the To Date. The header
 * and column headings repeat on every page; the Total stays with the last row and the Note.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { dateTime, dmy } from "./proforma-11"
import type { P24Register, P24Row } from "@/lib/reports/proforma-24"

export { dateTime, dmy }

export const P24_TITLE = "Gold Stock Register (Proforma 24)"
export const P24_HEAD = {
  sno: "S. No.",
  lodged: "Gold bags lodged",
  withdrawn: "Gold bags withdrawn",
  inSafe: "Total No. of bags in safe",
  sign: "Signature of Joint Custodians",
  lodgeDate: "Date of lodgement",
  withdrawDate: "Date of withdrawal",
  loanNo: "Loan No.",
  bags: "No. of Bags",
} as const
export const P24_NOTE_A =
  "(a) The gold bags may be marked with the respective loan nos. suffixed by the serial no. of bags out of the total, e.g. 3 gold bags with loan no. 023574 may be marked as 023574 followed by 1/3, 2/3 and 3/3 for the three bags"
export const P24_NOTE_B = "(b) The register should be kept in safe custody under the responsibility of authorised officials"
export const P24_NIL = "No gold bags were lodged or withdrawn in this period."
export const openingText = (from: string) => `Opening balance as on ${dmy(from)}`

export type Proforma24Data = {
  from: string
  to: string
  schemeName: string
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  register: P24Register
}

export const P24_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 10, marginBottomMm: 8, marginLeftMm: 19 } as const
/** Excel column widths of the reference (characters) */
export const P24_UNITS = [10, 12, 11, 10, 12, 11, 10, 10, 16] as const
const UNIT_TOTAL = P24_UNITS.reduce((a, b) => a + b, 0)
/** The reference table is 102 characters wide at 100 %: about 204 mm */
export const P24_CONTENT_MM = 204
const SAFETY_MM = 2

const n = (v: number | null | undefined) => (v === null || v === undefined ? "" : esc(v.toLocaleString("en-IN")))
const COLS = `<colgroup>${P24_UNITS.map((u) => `<col style="width:${((u / UNIT_TOTAL) * 100).toFixed(4)}%">`).join("")}</colgroup>`

const HEAD = `<thead>
<tr class="h1"><th rowspan="2">${P24_HEAD.sno}</th><th colspan="3">${P24_HEAD.lodged}</th><th colspan="3">${P24_HEAD.withdrawn}</th><th rowspan="2">${esc(P24_HEAD.inSafe)}</th><th rowspan="2">${esc(P24_HEAD.sign)}</th></tr>
<tr class="h2"><th>${P24_HEAD.lodgeDate}</th><th>${P24_HEAD.loanNo}</th><th class="nb">${P24_HEAD.bags}</th><th>${P24_HEAD.withdrawDate}</th><th>${P24_HEAD.loanNo}</th><th class="nb">${P24_HEAD.bags}</th></tr>
<tr class="num">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<th>${i}</th>`).join("")}</tr>
</thead>`

function rowHtml(r: P24Row): string {
  const L = r.kind === "LODGED"
  const cells = L
    ? `<td>${esc(dmy(r.date))}</td><td class="r">${esc(r.loanNo)}</td><td class="r">${n(r.bags)}</td><td></td><td></td><td></td>`
    : `<td></td><td></td><td></td><td>${esc(dmy(r.date))}</td><td class="r">${esc(r.loanNo)}</td><td class="r">${n(r.bags)}</td>`
  return `<tr><td class="r">${r.sno}</td>${cells}<td class="r">${n(r.inSafe)}</td><td></td></tr>`
}

/** Every body row of the register: the bags brought forward, the movements (or the nil line). */
export function registerRowsHtml(d: Proforma24Data): string[] {
  const g = d.register
  const rows = [`<tr class="open"><td></td><td colspan="6">${esc(openingText(d.from))}</td><td class="r">${n(g.opening)}</td><td></td></tr>`]
  if (!g.rows.length) rows.push(`<tr class="nil"><td></td><td colspan="6">${esc(P24_NIL)}</td><td></td><td></td></tr>`)
  else rows.push(...g.rows.map(rowHtml))
  return rows
}
const totalHtml = (g: P24Register) =>
  `<tr class="tot"><td class="r">Total</td><td></td><td></td><td class="r">${n(g.lodged)}</td><td></td><td></td><td class="r">${n(g.withdrawn)}</td><td class="r">${n(g.closing)}</td><td></td></tr>`
const registerTable = (rows: string[]) => `<table class="reg">${COLS}${HEAD}<tbody>${rows.join("")}</tbody></table>`

const endHtml = (on: string, by: string) => `<div class="end">
<div class="note-h">Note</div>
<div class="note-a">${esc(P24_NOTE_A)}</div>
<div class="note-b">${esc(P24_NOTE_B)}</div>
<div class="gen"><div>Generated On : ${esc(on)}</div><div>Generated By : ${esc(by || "-")}</div></div>
</div>`

function headerHtml(d: Proforma24Data): string {
  return `<header class="pg-head"><table class="hd">${COLS}<tbody>
<tr class="r1"><td class="logo">${reportLogoImgHtml()}</td><td colspan="8" class="society">${esc(d.societyName ?? "")}</td></tr>
<tr class="r2"><td></td><td colspan="8" class="rep">${esc(P24_TITLE)}</td></tr>
<tr><td colspan="6"></td><td colspan="3" class="r">From Date : ${esc(dmy(d.from))}</td></tr>
<tr><td class="b">Scheme :</td><td colspan="2"></td><td colspan="3" class="b c">${esc(d.schemeName)}</td><td colspan="3" class="r">To : ${esc(dmy(d.to))}</td></tr>
</tbody></table></header>`
}
const footerHtml = (page: number, pages: number) => `<footer class="pg-foot">Page ${page} of ${pages}</footer>`

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 11pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: ${P24_PAGE.widthMm}mm; height: ${P24_PAGE.heightMm}mm;
           padding: ${P24_PAGE.marginTopMm}mm 0 ${P24_PAGE.marginBottomMm}mm ${P24_PAGE.marginLeftMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head, .pg-body { width: ${P24_CONTENT_MM}mm; }
  .pg-head { flex: none; margin-bottom: 3mm; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; padding-top: 2mm; text-align: center; margin-left: -${P24_PAGE.marginLeftMm}mm; width: ${P24_PAGE.widthMm}mm; }
  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  table { border-collapse: collapse; table-layout: fixed; width: 100%; }
  tr { break-inside: avoid; }
  td, th { padding: 0.2mm 0.9mm; line-height: 1.2; overflow-wrap: anywhere; text-align: left; font-weight: 400; }
  .r { text-align: right; }
  .c { text-align: center; }
  .b { font-weight: 700; }
  .hd td { border: none; padding-top: 0; padding-bottom: 0; white-space: nowrap; }
  .hd td.society { font-size: 14pt; font-weight: 700; text-align: center; vertical-align: middle; height: 10.6mm; white-space: normal; }
  .hd td.rep { font-size: 12pt; font-weight: 700; text-align: center; vertical-align: middle; height: 7.7mm; }
  .hd td.logo { vertical-align: top; }
  .hd td.logo img { filter: none !important; max-height: 11mm; }
  .hd td.b.c { white-space: normal; }

  .reg th, .reg td { border: 0.75pt solid #000; height: 5.3mm; vertical-align: top; }
  .reg { border: 1.5pt solid #000; }
  .reg thead th { font-weight: 700; text-align: center; vertical-align: middle; }
  .reg tr.h1 th, .reg tr.h2 th { height: 7.9mm; line-height: 1.05; }
  .reg td.r { white-space: nowrap; }
  .reg th.nb { white-space: nowrap; padding-left: 0; padding-right: 0; letter-spacing: -0.15pt; }
  .reg tr.open td, .reg tr.nil td { font-style: italic; }
  .reg tr.tot td { font-weight: 700; }

  .end { margin-top: 5.3mm; }
  .note-h { font-weight: 700; height: 5.3mm; }
  .note-a { min-height: 15.9mm; }
  .note-b { min-height: 10.6mm; }
  .gen { text-align: right; margin-top: 5.3mm; line-height: 1.35; }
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

export type Proforma24Layout = {
  bodyMm: number
  /** column headings */
  headMm: number
  /** each body row (see registerRowsHtml) */
  rowMm: number[]
  totalMm: number
  /** Note and Generated On / By */
  endMm: number
}

export function estimateProforma24Layout(d: Proforma24Data): Proforma24Layout {
  return {
    bodyMm: P24_PAGE.heightMm - P24_PAGE.marginTopMm - P24_PAGE.marginBottomMm - 38 - 7,
    headMm: 21.5,
    rowMm: registerRowsHtml(d).map(() => 5.3),
    totalMm: 5.3,
    endMm: 52,
  }
}

/** Body rows on each page; the Total, Note and Generated On / By go on the last. */
export function paginateProforma24(d: Proforma24Data, layout: Proforma24Layout): number[][] {
  const room = Math.max(60, layout.bodyMm - SAFETY_MM)
  const count = registerRowsHtml(d).length
  const tail = layout.totalMm + layout.endMm
  const pages: number[][] = [[]]
  let used = layout.headMm
  for (let i = 0; i < count; i++) {
    const h = layout.rowMm[i] ?? 5.3
    const need = h + (i === count - 1 ? tail : 0)
    if (used + need > room && pages[pages.length - 1].length) {
      pages.push([])
      used = layout.headMm
    }
    pages[pages.length - 1].push(i)
    used += h
  }
  return pages
}

export function proforma24FileTitle(d: Pick<Proforma24Data, "from" | "to">): string {
  return `Proforma-24-Gold-Stock-Register-${dmy(d.from)}-to-${dmy(d.to)}`
}

export function buildProforma24Html(d: Proforma24Data, layout: Proforma24Layout = estimateProforma24Layout(d)): string {
  const on = dateTime(d.generatedOn ?? new Date())
  const by = String(d.generatedBy ?? "").trim()
  const rows = registerRowsHtml(d)
  const pages = paginateProforma24(d, layout)
  const sheets = pages.map((p, i) => {
    const last = i === pages.length - 1
    return `<section class="sheet">
${headerHtml(d)}
<main class="pg-body">
${registerTable([...p.map((k) => rows[k]), ...(last ? [totalHtml(d.register)] : [])])}
${last ? endHtml(on, by) : ""}
</main>
${footerHtml(i + 1, pages.length)}
</section>`
  })
  return documentHtml(P24_TITLE, sheets.join("\n"))
}

/** Unpaginated copy used only to measure heights in the browser. */
export function buildProforma24MeasureHtml(d: Proforma24Data): string {
  return documentHtml(
    "Proforma 24 (measure)",
    `<section class="sheet" id="m-page">${headerHtml(d)}<main class="pg-body"></main>${footerHtml(1, 1)}</section>
<div style="width:${P24_CONTENT_MM}mm">
<div id="m-head" style="display:flow-root">${registerTable([])}</div>
<div id="m-rows">${registerTable([...registerRowsHtml(d), totalHtml(d.register)])}</div>
<div id="m-end" style="display:flow-root">${endHtml("00-00-0000 00:00:00", "-")}</div>
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
