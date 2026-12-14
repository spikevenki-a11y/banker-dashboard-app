/**
 * Maturity Register for Term, Recurring and Reinvestment Deposits (Proforma 25): the printed
 * document, A4 portrait like the reference, built as explicit pages.
 *
 * Reference layout (columns A … F, equal width): society and title over B … F with the logo in
 * A; "From Date" over "To" on the right, "Scheme :" on the left; the "Deposits maturing in" box
 * (A:C | D:F); the table Date of Deposit / Deposit No. / Date of Maturity / Amount payable on
 * maturity / Amount paid / Balance numbered 1 … 6, ending in Total; the two foot notes;
 * Generated On / By; "Page x of y" centred at the foot.
 *
 * The register groups the deposits by type (Term, Recurring, Reinvestment), each with a
 * subtotal, before the Total. Page breaks: the header, the box and the column headings repeat on
 * every page; a type heading is never left at the foot of a page without its first deposit, a
 * subtotal never starts a page without the deposit above it, and the Total and closing lines
 * stay with the last subtotal. A type that runs on gets "(contd.)".
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { amt, dateTime, dmy } from "./proforma-11"
import type { P25Register } from "@/lib/reports/proforma-25"

export { amt, dateTime, dmy }

export const P25_TITLE = "Maturity Register For Term, Recurring And Reinvestment Deposits Quarterly* (Proforma 25)"
export const P25_MATURING_LABEL = "Deposits maturing in"
export const P25_HEADINGS = ["Date of Deposit", "Deposit No.", "Date of Maturity", "Amount payable on maturity", "Amount paid", "Balance"] as const
export const P25_FOOTNOTES = [
  "*The periodicity for which the register is to be maintained may vary according to the requirement of the PACS",
  "Separate folios may be allotted for each period",
] as const
export const P25_NIL = "No deposit matures in this period."

export type Proforma25Data = {
  from: string
  to: string
  /** "Scheme :" in the header: the deposit types covered */
  schemeName: string
  /** "Deposits maturing in" value */
  periodLabel: string
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  register: P25Register
}

export const P25_PAGE = { widthMm: 210, heightMm: 297, marginTopMm: 14, marginBottomMm: 10, marginXMm: 19 } as const
export const P25_CONTENT_MM = P25_PAGE.widthMm - 2 * P25_PAGE.marginXMm // 172
const COL_MM = P25_CONTENT_MM / 6
const SAFETY_MM = 2

const a = (v: number | null | undefined) => (v === null || v === undefined ? "" : esc(amt(v)))
const cols = (n: number) => `<colgroup>${Array.from({ length: n }, () => `<col style="width:${(100 / n).toFixed(4)}%">`).join("")}</colgroup>`

// ── Lines ────────────────────────────────────────────────────────────────────

export type P25Line = {
  kind: "group" | "row" | "nil" | "sub" | "total"
  /** Index of the deposit-type group (-1 for the Total) */
  group: number
  /** May not start a page: kept with the line above */
  stick: boolean
  html: string
}

const groupRow = (label: string, contd = false) =>
  `<tr class="grp"><td colspan="6">${esc(label)}${contd ? ' <span class="contd">(contd.)</span>' : ""}</td></tr>`

/** Every line of the register table, in order. */
export function registerLines(d: Proforma25Data): P25Line[] {
  const R = d.register
  const lines: P25Line[] = []
  R.groups.forEach((g, gi) => {
    lines.push({ kind: "group", group: gi, stick: false, html: groupRow(g.label) })
    if (!g.rows.length) lines.push({ kind: "nil", group: gi, stick: true, html: `<tr class="nil"><td colspan="6">${esc(P25_NIL)}</td></tr>` })
    g.rows.forEach((r, i) =>
      lines.push({
        kind: "row",
        group: gi,
        stick: i === 0,
        html: `<tr class="row"><td>${esc(dmy(r.depositDate ?? ""))}</td><td class="r">${esc(r.accountNo)}</td><td>${esc(dmy(r.maturityDate))}</td><td class="r">${a(r.payable)}</td><td class="r">${a(r.paid)}</td><td class="r">${a(r.balance)}</td></tr>`,
      })
    )
    lines.push({
      kind: "sub",
      group: gi,
      stick: true,
      html: `<tr class="sub"><td colspan="3">Subtotal – ${esc(g.label)}</td><td class="r">${a(g.subtotal.payable)}</td><td class="r">${a(g.subtotal.paid)}</td><td class="r">${a(g.subtotal.balance)}</td></tr>`,
    })
  })
  lines.push({
    kind: "total",
    group: -1,
    stick: true,
    html: `<tr class="tot"><td>Total</td><td></td><td></td><td class="r">${a(R.total.payable)}</td><td class="r">${a(R.total.paid)}</td><td class="r">${a(R.total.balance)}</td></tr>`,
  })
  return lines
}

// ── Page parts ───────────────────────────────────────────────────────────────

function headerHtml(d: Proforma25Data): string {
  return `<header class="pg-head">
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${d.societyName ? `<div class="society">${esc(d.societyName)}</div>` : ""}<div class="rep">${esc(P25_TITLE)}</div></div>
  </div>
  <div class="meta1">From Date : ${esc(dmy(d.from))}</div>
  <div class="meta2"><div class="tl">Scheme :</div><div class="tn">${esc(d.schemeName)}</div><div class="to">To : ${esc(dmy(d.to))}</div></div>
</header>`
}

const topHtml = (d: Proforma25Data) =>
  `<table class="mat">${cols(6)}<tbody><tr><th colspan="3">${esc(P25_MATURING_LABEL)}</th><td colspan="3">${esc(d.periodLabel)}</td></tr></tbody></table>`

const THEAD = `<thead><tr class="hd">${P25_HEADINGS.map((h) => `<th>${esc(h)}</th>`).join("")}</tr><tr class="num">${P25_HEADINGS.map((_, i) => `<th>${i + 1}</th>`).join("")}</tr></thead>`

const tableHtml = (rows: string[]) => `<table class="reg">${cols(6)}${THEAD}<tbody>${rows.join("")}</tbody></table>`

function endHtml(generatedOn: string, generatedBy: string): string {
  return `<div class="end">${P25_FOOTNOTES.map((n) => `<div class="note">${esc(n)}</div>`).join("")}
<div class="gen"><div>Generated On : ${esc(generatedOn)}</div><div>Generated By : ${esc(generatedBy || "-")}</div></div></div>`
}

const footerHtml = (page: number, pages: number) => `<footer class="pg-foot">Page ${page} of ${pages}</footer>`

const STYLE = `<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 9pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  .sheet { width: ${P25_PAGE.widthMm}mm; height: ${P25_PAGE.heightMm}mm;
           padding: ${P25_PAGE.marginTopMm}mm ${P25_PAGE.marginXMm}mm ${P25_PAGE.marginBottomMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head { flex: none; margin-bottom: 4mm; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; padding-top: 2mm; text-align: center; }

  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  /* Logo in column A; society and title centred over columns B … F */
  .band { display: grid; grid-template-columns: ${COL_MM.toFixed(2)}mm minmax(0, 1fr); align-items: start; }
  .logo-cell { display: flex; justify-content: flex-start; }
  .logo-cell img { filter: none !important; }
  .titles { text-align: center; padding-top: 3mm; }
  .society { font-size: 13pt; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
  .rep { font-size: 10pt; font-weight: 700; margin-top: 3mm; }
  .meta1 { text-align: right; margin-top: 2mm; }
  .meta2 { display: grid; grid-template-columns: ${(COL_MM * 1.5).toFixed(2)}mm minmax(0, 1fr) ${(COL_MM * 1.5).toFixed(2)}mm; align-items: baseline; margin-top: 0.5mm; }
  .meta2 .tl { font-weight: 700; }
  .meta2 .tn { text-align: center; font-weight: 700; overflow-wrap: anywhere; }
  .meta2 .to { text-align: right; }

  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  tr { break-inside: avoid; }
  th, td { border: 1px solid #808080; padding: 0.4mm 0.8mm; line-height: 1.2; overflow-wrap: anywhere; vertical-align: top; }
  .mat { border: 1.5px solid #808080; margin-bottom: 4mm; }
  .mat th { font-weight: 700; text-align: left; }
  .reg { border: 1.5px solid #808080; }
  .reg thead tr.hd th { font-weight: 700; text-align: center; vertical-align: middle; height: 13mm; }
  .reg thead tr.num th { font-weight: 700; text-align: center; }
  .reg td.r { text-align: right; white-space: nowrap; }
  .reg tr.grp td { font-weight: 700; background: #f2f2f2; }
  .reg tr.grp .contd { font-weight: 400; font-style: italic; }
  .reg tr.nil td { font-style: italic; }
  .reg tr.sub td, .reg tr.tot td { font-weight: 700; }
  .reg tr.tot td { border-top: 1.5px solid #808080; }
  .note { margin-top: 5mm; }
  .gen { text-align: right; margin-top: 6mm; line-height: 1.4; }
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

export type Proforma25Layout = {
  /** Height of the page body (between the page header and the footer) */
  bodyMm: number
  /** The "Deposits maturing in" box and the column headings at the top of every page */
  topMm: number
  /** Foot notes and Generated On / By after the table */
  endMm: number
  /** Each register line (see registerLines) */
  lineMm: number[]
}

/** Lines on each page; `contd` names the group whose heading is repeated at the top. */
export type P25Page = { lines: number[]; contd: number | null; end: boolean }

/** Rough heights, used only when no measured layout is given (on the large side). */
export function estimateProforma25Layout(d: Proforma25Data): Proforma25Layout {
  return {
    bodyMm: P25_PAGE.heightMm - P25_PAGE.marginTopMm - P25_PAGE.marginBottomMm - (d.societyName ? 47 : 40),
    topMm: 4.8 + 4 + 13 + 4.6,
    endMm: 30,
    lineMm: registerLines(d).map(() => 4.6),
  }
}

export function paginateProforma25(d: Proforma25Data, layout: Proforma25Layout): P25Page[] {
  const lines = registerLines(d)
  const h = (i: number) => layout.lineMm[i] ?? 4.6
  const room = Math.max(60, layout.bodyMm - SAFETY_MM)
  // Units that cannot be split: a line with every following line that sticks to it
  const units: number[][] = []
  lines.forEach((l, i) => (l.stick && units.length ? units[units.length - 1].push(i) : units.push([i])))

  const pages: P25Page[] = [{ lines: [], contd: null, end: false }]
  let used = layout.topMm
  units.forEach((u, k) => {
    const unitMm = u.reduce((t, i) => t + h(i), 0) + (k === units.length - 1 ? layout.endMm : 0)
    const page = pages[pages.length - 1]
    if (page.lines.length && used + unitMm > room) {
      // Continue the deposit type at the top of the next page
      const first = lines[u[0]]
      const contd = first.kind !== "group" && first.group >= 0 ? first.group : null
      const contdMm = contd === null ? 0 : h(lines.findIndex((l) => l.kind === "group" && l.group === contd))
      pages.push({ lines: [], contd, end: false })
      used = layout.topMm + contdMm
    }
    pages[pages.length - 1].lines.push(...u)
    used += u.reduce((t, i) => t + h(i), 0)
  })
  pages[pages.length - 1].end = true
  return pages
}

// ── Documents ────────────────────────────────────────────────────────────────

export function proforma25FileTitle(d: Pick<Proforma25Data, "from" | "to">): string {
  return `Proforma-25-Maturity-Register-${dmy(d.from)}-to-${dmy(d.to)}`
}

export function buildProforma25Html(d: Proforma25Data, layout: Proforma25Layout = estimateProforma25Layout(d)): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const generatedBy = String(d.generatedBy ?? "").trim()
  const lines = registerLines(d)
  const pages = paginateProforma25(d, layout)
  const sheets = pages.map((p, i) => {
    const rows = [...(p.contd !== null ? [groupRow(d.register.groups[p.contd].label, true)] : []), ...p.lines.map((k) => lines[k].html)]
    return `<section class="sheet">
${headerHtml(d)}
<main class="pg-body">
${topHtml(d)}
${tableHtml(rows)}
${p.end ? endHtml(generatedOn, generatedBy) : ""}
</main>
${footerHtml(i + 1, pages.length)}
</section>`
  })
  return documentHtml(P25_TITLE, sheets.join("\n"))
}

/** Unpaginated copy used only to measure heights in the browser. */
export function buildProforma25MeasureHtml(d: Proforma25Data): string {
  const lines = registerLines(d)
  return documentHtml(
    "Proforma 25 (measure)",
    `<section class="sheet" id="m-page">${headerHtml(d)}<main class="pg-body"></main>${footerHtml(1, 1)}</section>
<div class="m-flow" style="width:${P25_CONTENT_MM}mm">
<div id="m-top" style="display:flow-root">${topHtml(d)}${tableHtml([])}</div>
<div id="m-lines">${tableHtml(lines.map((l) => l.html))}</div>
<div id="m-end" style="display:flow-root">${endHtml("00-00-0000 00:00:00", "-")}</div>
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
