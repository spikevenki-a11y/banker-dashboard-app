/**
 * Borrowings Ledger (Proforma 5): the printed document, A4 landscape like the reference, built as
 * explicit pages.
 *
 * Reference layout (columns A … K: 16 × 9, 14, 16 characters, printed one page wide — about 74 %
 * — so the body is about 8pt; 1" top margin): logo in A, society and title centred over B … K;
 * "From Date : …" on the right, then "Scheme :" | scheme (bold, centred on F) | "To : …"; the
 * bordered "Borrowings from:" row; the PURPOSE table of the loans (columns 1 … 8: Loan No., Date,
 * Amount, Due dates, Rate of Interest, Crop); the ledger Date | Particulars | Debit | Credit |
 * Balance | Initials | No. Of days | Products | Interest (Due, Paid) | Remarks, numbered 1 … 11,
 * ending in Total; Generated On / By on the right; "Page x of y" centred at the foot.
 *
 * Each borrowing type (head) starts on a new page; a long ledger continues on the next page under
 * the "Borrowings from" row and the column headings again. With more than one borrowing type the
 * last page carries the subtotal of each and the Grand Total.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { amt, dateTime, dmy } from "./proforma-11"
import type { P5Ledger, P5Report, P5Totals } from "@/lib/reports/proforma-5"

export { amt, dateTime, dmy }

export const P5_TITLE = "Borrowings Ledger (Proforma 5)"
export const P5_HEAD = {
  date: "Date",
  particulars: "Particulars",
  debit: "Debit",
  credit: "Credit",
  balance: "Balance",
  initials: "Initials",
  days: "No. Of days",
  products: "Products",
  interest: "Interest",
  due: "Due",
  paid: "Paid",
  remarks: "Remarks",
} as const
export const P5_PURPOSE = { head: "PURPOSE", loanNo: "Loan No.", date: "Date", amount: "Amount", dueDates: "Due dates", rate: "Rate of Interest", crop: "Crop (in case of crop loan)" } as const
export const P5_FROM = "Borrowings from:"
export const P5_OTHER = "DCCB / (Other)"
export const P5_NIL = "No borrowing has a balance, a transaction or interest due in this period."
export const LOANS_PER_TABLE = 8
export const headTotalText = (name: string) => `Total - ${name}`

export type Proforma5Data = {
  from: string
  to: string
  schemeName: string
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  report: P5Report
}

export const P5_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 25.4, marginBottomMm: 11, marginLeftMm: 19 } as const
/** Excel column widths of the reference (characters) */
export const P5_UNITS = [16, 16, 16, 16, 16, 16, 16, 16, 16, 14, 16] as const
const UNIT_TOTAL = P5_UNITS.reduce((a, b) => a + b, 0)
/** The reference prints its 174 characters one page wide: 257 mm */
export const P5_CONTENT_MM = 257
const ROW_MM = 3.9
const SAFETY_MM = 2

const pct = (u: number) => `${((u / UNIT_TOTAL) * 100).toFixed(4)}%`
const COLS = `<colgroup>${P5_UNITS.map((u) => `<col style="width:${pct(u)}">`).join("")}</colgroup>`
/** the PURPOSE table spans A … I */
const PURPOSE_WIDTH = `${((P5_UNITS.slice(0, 9).reduce((a, b) => a + b, 0) / UNIT_TOTAL) * 100).toFixed(4)}%`
const PURPOSE_COLS = `<colgroup>${P5_UNITS.slice(0, 9).map(() => `<col style="width:${(100 / 9).toFixed(4)}%">`).join("")}</colgroup>`

const a = (v: number | null | undefined) => (v === null || v === undefined ? "" : esc(amt(v)))

const HEAD = `<thead>
<tr class="h1"><th rowspan="2">${P5_HEAD.date}</th><th rowspan="2">${P5_HEAD.particulars}</th><th rowspan="2">${P5_HEAD.debit}</th><th rowspan="2">${P5_HEAD.credit}</th><th rowspan="2">${P5_HEAD.balance}</th><th rowspan="2">${P5_HEAD.initials}</th><th rowspan="2">${P5_HEAD.days}</th><th rowspan="2">${P5_HEAD.products}</th><th colspan="2">${P5_HEAD.interest}</th><th rowspan="2">${P5_HEAD.remarks}</th></tr>
<tr class="h2"><th>${P5_HEAD.due}</th><th>${P5_HEAD.paid}</th></tr>
<tr class="num">${Array.from({ length: 11 }, (_, i) => `<th>${i + 1}</th>`).join("")}</tr>
</thead>`

/** Every body row of a ledger (or the nil line when there is no ledger). */
export function ledgerRowsHtml(l: P5Ledger | null): string[] {
  if (!l) return [`<tr class="nil"><td></td><td colspan="10">${esc(P5_NIL)}</td></tr>`]
  return l.rows.map(
    (r) =>
      `<tr><td>${esc(dmy(r.date))}</td><td>${esc(r.particulars)}</td><td class="r">${a(r.debit)}</td><td class="r">${a(r.credit)}</td><td class="r">${a(r.balance)}</td><td>${esc(r.initials)}</td><td class="r">${r.days ?? ""}</td><td class="r">${a(r.products)}</td><td class="r">${a(r.interestDue)}</td><td class="r">${a(r.interestPaid)}</td><td>${esc(r.remarks)}</td></tr>`
  )
}
const totalRow = (label: string, t: P5Totals, cls = "tot") =>
  `<tr class="${cls}"><td></td><td>${esc(label)}</td><td class="r">${a(t.debit)}</td><td class="r">${a(t.credit)}</td><td></td><td></td><td></td><td class="r">${a(t.products)}</td><td class="r">${a(t.interestDue)}</td><td class="r">${a(t.interestPaid)}</td><td></td></tr>`
const ZERO: P5Totals = { debit: 0, credit: 0, products: 0, interestDue: 0, interestPaid: 0, otherCharges: 0 }
const ledgerTotalHtml = (l: P5Ledger | null) => totalRow("Total", l ? l.totals : ZERO)
const ledgerTable = (rows: string[]) => `<table class="reg">${COLS}${HEAD}<tbody>${rows.join("")}</tbody></table>`

/** Subtotal of each borrowing type and the Grand Total (only with more than one type). */
export function summaryHtml(r: P5Report): string {
  if (r.ledgers.length < 2) return ""
  return `<table class="reg sum">${COLS}<tbody>${r.ledgers.map((l) => totalRow(headTotalText(l.headName), l.totals, "sub")).join("")}${totalRow("Grand Total", r.grand)}</tbody></table>`
}

const fromBoxHtml = (l: P5Ledger | null) =>
  `<table class="box">${COLS}<tbody><tr><td colspan="2" class="b">${esc(P5_FROM)}</td><td colspan="2">${esc(l?.headName ?? "")}</td><td colspan="2" class="b">${esc(P5_OTHER)}</td><td colspan="5">${esc(l ? `${l.head}${l.types ? ` - ${l.types}` : ""}` : "")}</td></tr></tbody></table>`

function purposeHtml(l: P5Ledger | null): string {
  const loans = l?.loans ?? []
  const chunks: (typeof loans)[] = []
  for (let i = 0; i < Math.max(1, loans.length); i += LOANS_PER_TABLE) chunks.push(loans.slice(i, i + LOANS_PER_TABLE))
  return chunks
    .map((c, k) => {
      const cell = (f: (x: (typeof loans)[number]) => string) =>
        Array.from({ length: LOANS_PER_TABLE }, (_, i) => `<td>${c[i] ? esc(f(c[i])) : ""}</td>`).join("")
      return `<table class="pur" style="width:${PURPOSE_WIDTH}">${PURPOSE_COLS}<tbody>
<tr class="ph"><th>${P5_PURPOSE.head}</th>${Array.from({ length: LOANS_PER_TABLE }, (_, i) => `<th>${k * LOANS_PER_TABLE + i + 1}</th>`).join("")}</tr>
<tr><td>${P5_PURPOSE.loanNo}</td>${cell((x) => x.loanNo)}</tr>
<tr><td>${P5_PURPOSE.date}</td>${cell((x) => (x.date ? dmy(x.date) : "-"))}</tr>
<tr><td>${P5_PURPOSE.amount}</td>${cell((x) => amt(x.amount))}</tr>
<tr><td>${P5_PURPOSE.dueDates}</td>${cell((x) => x.dueDates)}</tr>
<tr><td>${P5_PURPOSE.rate}</td>${cell((x) => x.rate)}</tr>
<tr class="crop"><td>${P5_PURPOSE.crop}</td>${cell((x) => x.crop)}</tr>
</tbody></table>`
    })
    .join("")
}

const endHtml = (on: string, by: string) =>
  `<div class="end"><div class="gen"><div>Generated On : ${esc(on)}</div><div>Generated By : ${esc(by || "-")}</div></div></div>`

function headerHtml(d: Proforma5Data): string {
  return `<header class="pg-head"><table class="hd">${COLS}<tbody>
<tr class="r1"><td class="logo">${reportLogoImgHtml()}</td><td colspan="10" class="society">${esc(d.societyName ?? "")}</td></tr>
<tr class="r2"><td></td><td colspan="10" class="rep">${esc(P5_TITLE)}</td></tr>
<tr><td colspan="8"></td><td colspan="3" class="r">From Date : ${esc(dmy(d.from))}</td></tr>
<tr><td class="b">Scheme :</td><td colspan="4"></td><td class="sch"><div>${esc(d.schemeName)}</div></td><td colspan="2"></td><td colspan="3" class="r">To : ${esc(dmy(d.to))}</td></tr>
</tbody></table></header>`
}
const footerHtml = (page: number, pages: number) => `<footer class="pg-foot">Page ${page} of ${pages}</footer>`

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 8.1pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: ${P5_PAGE.widthMm}mm; height: ${P5_PAGE.heightMm}mm;
           padding: ${P5_PAGE.marginTopMm}mm 0 ${P5_PAGE.marginBottomMm}mm ${P5_PAGE.marginLeftMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head, .pg-body { width: ${P5_CONTENT_MM}mm; }
  .pg-head { flex: none; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; padding-top: 6mm; text-align: center; margin-left: -${P5_PAGE.marginLeftMm}mm; width: ${P5_PAGE.widthMm}mm; }
  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  table { border-collapse: collapse; table-layout: fixed; width: 100%; }
  tr { break-inside: avoid; }
  td, th { padding: 0.15mm 0.7mm; line-height: 1.2; overflow-wrap: anywhere; text-align: left; font-weight: 400; }
  .r { text-align: right; }
  .b { font-weight: 700; }
  .hd td { border: none; padding-top: 0; padding-bottom: 0; height: ${ROW_MM}mm; white-space: nowrap; }
  .hd td.society { font-size: 10.4pt; font-weight: 700; text-align: center; vertical-align: middle; height: 7.8mm; white-space: normal; }
  .hd td.rep { font-size: 8.9pt; font-weight: 700; text-align: center; vertical-align: middle; height: 5.7mm; }
  .hd td.logo { vertical-align: top; }
  .hd td.logo img { filter: none !important; max-height: 9mm; }
  .hd td.sch { overflow: visible; }
  .hd td.sch div { width: 500%; margin-left: -200%; text-align: center; font-weight: 700; white-space: normal; }

  .box { margin-top: ${ROW_MM}mm; border: 0.75pt solid #808080; }
  .box td { height: ${ROW_MM}mm; vertical-align: top; border-left: 0.75pt solid #808080; }
  .pur { margin-top: ${ROW_MM}mm; }
  .pur th, .pur td { border: 0.75pt solid #808080; height: ${ROW_MM}mm; vertical-align: top; }
  .pur tr.ph th { font-weight: 700; text-align: center; vertical-align: middle; height: 4.7mm; }
  .pur tr.crop td { height: 7.8mm; }

  .reg { margin-top: ${ROW_MM}mm; }
  .reg th, .reg td { border: 0.75pt solid #808080; height: ${ROW_MM}mm; vertical-align: top; }
  .reg thead th { font-weight: 700; text-align: center; vertical-align: middle; }
  .reg tr.h1 th, .reg tr.h2 th { height: 4.7mm; line-height: 1.05; }
  .reg td.r { white-space: nowrap; }
  .reg tr.nil td { font-style: italic; }
  .reg tr.tot td, .reg tr.sub td { font-weight: 700; }
  .reg.sum { margin-top: ${ROW_MM}mm; }

  .end { margin-top: ${ROW_MM * 2}mm; }
  .gen { text-align: right; line-height: 1.35; }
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

export type Proforma5Layout = {
  bodyMm: number
  /** "Borrowings from" row */
  boxMm: number
  /** PURPOSE table(s) of each ledger */
  purposeMm: number[]
  /** ledger column headings */
  headMm: number
  /** body rows of each ledger (see ledgerRowsHtml) */
  rowMm: number[][]
  totalMm: number
  summaryMm: number
  endMm: number
}

const ledgersOf = (d: Proforma5Data): (P5Ledger | null)[] => (d.report.ledgers.length ? d.report.ledgers : [null])

export function estimateProforma5Layout(d: Proforma5Data): Proforma5Layout {
  const ls = ledgersOf(d)
  return {
    bodyMm: P5_PAGE.heightMm - P5_PAGE.marginTopMm - P5_PAGE.marginBottomMm - 21.3 - 11,
    boxMm: ROW_MM * 2,
    purposeMm: ls.map((l) => Math.ceil(Math.max(1, l?.loans.length ?? 0) / LOANS_PER_TABLE) * 32.5),
    headMm: 14,
    rowMm: ls.map((l) => ledgerRowsHtml(l).map(() => ROW_MM)),
    totalMm: ROW_MM,
    summaryMm: d.report.ledgers.length > 1 ? ROW_MM * (d.report.ledgers.length + 2) : 0,
    endMm: 15,
  }
}

export type P5Page = { ledger: number; first: boolean; rows: number[]; total: boolean; summary: boolean; end: boolean }

/** Each ledger from a new page; its Total with its last row; the summary and Generated On / By on the last page. */
export function paginateProforma5(d: Proforma5Data, layout: Proforma5Layout): P5Page[] {
  const room = Math.max(40, layout.bodyMm - SAFETY_MM)
  const ls = ledgersOf(d)
  const pages: P5Page[] = []
  ls.forEach((l, li) => {
    const lastLedger = li === ls.length - 1
    const count = ledgerRowsHtml(l).length
    let page: P5Page = { ledger: li, first: true, rows: [], total: false, summary: false, end: false }
    let used = layout.boxMm + (layout.purposeMm[li] ?? 0) + layout.headMm
    for (let i = 0; i < count; i++) {
      const h = layout.rowMm[li]?.[i] ?? ROW_MM
      const need = h + (i === count - 1 ? layout.totalMm : 0) // the last row keeps the Total with it
      if (used + need > room && page.rows.length) {
        pages.push(page)
        page = { ledger: li, first: false, rows: [], total: false, summary: false, end: false }
        used = layout.boxMm + layout.headMm
      }
      page.rows.push(i)
      used += h
    }
    page.total = true
    used += layout.totalMm
    if (lastLedger && used + layout.summaryMm + layout.endMm > room) {
      // the borrowing type totals and the signature block go on a page of their own rather than split the ledger
      pages.push(page)
      page = { ledger: li, first: false, rows: [], total: false, summary: false, end: false }
    }
    page.summary = lastLedger
    page.end = lastLedger
    pages.push(page)
  })
  return pages
}

export function proforma5FileTitle(d: Pick<Proforma5Data, "from" | "to">): string {
  return `Proforma-5-Borrowings-Ledger-${dmy(d.from)}-to-${dmy(d.to)}`
}

export function buildProforma5Html(d: Proforma5Data, layout: Proforma5Layout = estimateProforma5Layout(d)): string {
  const on = dateTime(d.generatedOn ?? new Date())
  const by = String(d.generatedBy ?? "").trim()
  const ls = ledgersOf(d)
  const rows = ls.map(ledgerRowsHtml)
  const pages = paginateProforma5(d, layout)
  const sheets = pages.map((p, i) => {
    const l = ls[p.ledger]
    return `<section class="sheet">
${headerHtml(d)}
<main class="pg-body">
${p.rows.length || p.total ? fromBoxHtml(l) : ""}
${p.first ? purposeHtml(l) : ""}
${ledgerTable([...p.rows.map((k) => rows[p.ledger][k]), ...(p.total ? [ledgerTotalHtml(l)] : [])])}
${p.summary ? summaryHtml(d.report) : ""}
${p.end ? endHtml(on, by) : ""}
</main>
${footerHtml(i + 1, pages.length)}
</section>`
  })
  return documentHtml(P5_TITLE, sheets.join("\n"))
}

/** Unpaginated copy used only to measure heights in the browser. */
export function buildProforma5MeasureHtml(d: Proforma5Data): string {
  const ls = ledgersOf(d)
  return documentHtml(
    "Proforma 5 (measure)",
    `<section class="sheet" id="m-page">${headerHtml(d)}<main class="pg-body"></main>${footerHtml(1, 1)}</section>
<div style="width:${P5_CONTENT_MM}mm">
<div id="m-box" style="display:flow-root">${fromBoxHtml(ls[0])}</div>
<div id="m-head" style="display:flow-root">${ledgerTable([])}</div>
${ls.map((l, i) => `<div class="m-pur" data-i="${i}" style="display:flow-root">${purposeHtml(l)}</div><div class="m-rows" data-i="${i}">${ledgerTable([...ledgerRowsHtml(l), ledgerTotalHtml(l)])}</div>`).join("\n")}
<div id="m-sum" style="display:flow-root">${summaryHtml(d.report)}</div>
<div id="m-end" style="display:flow-root">${endHtml("00-00-0000 00:00:00", "-")}</div>
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
