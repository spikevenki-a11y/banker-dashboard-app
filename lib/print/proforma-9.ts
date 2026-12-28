/**
 * Medium Term / Long Term Disbursement cum Loan Ledger (Proforma 9): the printed document,
 * A4 landscape like the reference, built as explicit pages.
 *
 * Reference layout (columns A … K: 16, 16, 16, 16, 16, 10, 16, 14, 14, 14, 16): logo in A, society
 * and title centred; "From Date : …" on the right, then "Scheme :" | scheme (centred) | "To : …";
 * the loan particulars (Loan No. / Membership No., Name / Address, Village / Maximum Borrowing
 * Power); the box Loan amount sanctioned | Purpose | Cost of Investment | Loan amount |
 * Benefiting area; the box Disbursement Voucher No. / Resolution No. & Date / D.C.C.B. Loan No.;
 * the land particulars and Remarks; "Ledger:" and the ledger Date | Particulars | Debit | Credit |
 * Balance | No. of days | Initials | Products | Interest Due / Recd | Initials, numbered 1 … 10
 * (the first Initials column unnumbered), ending in Total; Generated On / By on the right;
 * "Page x of y" centred at the foot. All borders thin grey (#808080).
 *
 * Each loan starts on a new page; the header repeats on every page and the ledger headings on
 * every page a ledger runs on to; the Total stays with the last ledger row. With more than one
 * loan a summary of the loans, with the grand total, follows the last ledger.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { amt, dateTime, dmy } from "./proforma-11"
import type { P9Ledger, P9Summary } from "@/lib/reports/proforma-9"

export { amt, dateTime, dmy }

export const P9_TITLE = "Medium Term/Long Term Disbursement Cum Loan Ledger (Proforma 9)"
export const P9_LABELS = {
  loanNo: "Loan No.:",
  membershipNo: "Membership. No.:",
  name: "Name of Borrower:",
  address: "Address:",
  village: "Village:",
  maxBorrowing: "Maximum Borrowing Power as on date of sanction:",
  box1: ["Loan amount sanctioned", "Purpose", "Cost of Investment", "Loan amount", "Benefiting area"],
  voucher: "Disbursement Voucher No.:",
  resolution: "Resolution No. & Date:",
  dccb: "D.C.C.B. Loan No.:",
  landVillage: "Name of village where land is situated:",
  holding: "Total holding(Acre):",
  wet: "Wet:",
  dry: "Dry:",
  value: "Value of the property:",
  assignee: "Whether assignee of land:",
  deed: "Mortgage Deed No. & Date. (for LT Loan):",
  extent: "Extent Mortgaged (for LT loan):",
  remarks: "Remarks:",
  ledger: "Ledger:",
} as const
export const P9_HEADINGS = ["Date", "Particulars", "Debit", "Credit", "Balance", "No. of days", "Initials", "Products", "Due", "Recd", "Initials"] as const
/** Column numbers under the headings (the first Initials column has none). */
export const P9_NUMBERS = ["1", "2", "3", "4", "5", "6", "", "7", "8", "9", "10"] as const
export const P9_NIL = "No transaction in this period."
/** Printed when no MT / LT loan of the filters has anything to show */
export const P9_NONE = "No MT / LT loan has a balance, a transaction or interest due in this period."

export type Proforma9Data = {
  from: string
  to: string
  /** Scheme of the run ("Medium Term / Long Term Loan", "Long Term Loan", or a scheme) */
  schemeName: string
  /** The member whose loans were asked for (blank/null = every member) */
  membershipNo?: string | null
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  ledgers: P9Ledger[]
  summary: P9Summary
}

export const P9_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 10, marginBottomMm: 8, marginXMm: 15 } as const
export const P9_CONTENT_MM = P9_PAGE.widthMm - 2 * P9_PAGE.marginXMm // 267
const UNITS = [16, 16, 16, 16, 16, 10, 16, 14, 14, 14, 16]
const UNIT_TOTAL = UNITS.reduce((a, b) => a + b, 0) // 164
const pct = (u: number) => `${((u / UNIT_TOTAL) * 100).toFixed(4)}%`
const COLS11 = `<colgroup>${UNITS.map((u) => `<col style="width:${pct(u)}">`).join("")}</colgroup>`
const COLS5 = `<colgroup>${Array.from({ length: 5 }, () => '<col style="width:20%">').join("")}</colgroup>`
const BOX_WIDTH = pct(80)
const SAFETY_MM = 2

const a = (v: number | null | undefined) => (v === null || v === undefined ? "" : esc(amt(v)))
const t = (v: unknown) => esc(String(v ?? ""))

// ── Blocks ───────────────────────────────────────────────────────────────────

function particularsHtml(l: P9Ledger): string {
  const p = l.particulars
  const L = P9_LABELS
  const pair = (l1: string, v1: string, l2: string, v2: string, r1 = false, r2 = false) =>
    `<tr><th colspan="2">${esc(l1)}</th><td colspan="2"${r1 ? ' class="r"' : ""}>${v1}</td><th colspan="2">${esc(l2)}</th><td colspan="5"${r2 ? ' class="r"' : ""}>${v2}</td></tr>`
  return `<div class="part">
<table class="kv">${COLS11}<tbody>
${pair(L.loanNo, t(p.loanNo), L.membershipNo, t(p.membershipNo), true, true)}
${pair(L.name, t(p.borrowerName), L.address, t(p.address))}
${pair(L.village, t(p.village), L.maxBorrowing, a(p.maxBorrowingPower), false, true)}
</tbody></table>
<table class="box b1" style="width:${BOX_WIDTH}">${COLS5}<tbody>
<tr class="bh">${L.box1.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>
<tr><td class="r">${a(p.sanctionedAmount)}</td><td>${t(p.purpose)}</td><td class="r">${a(p.costOfInvestment)}</td><td class="r">${a(p.loanAmount)}</td><td>${t(p.benefitingArea)}</td></tr>
<tr class="blank"><td></td><td></td><td></td><td></td><td></td></tr>
</tbody></table>
<table class="box b2" style="width:${BOX_WIDTH}">${COLS5}<tbody>
<tr class="blank"><td></td><td></td><td></td><td></td><td></td></tr>
<tr class="tall"><td>${esc(L.voucher)}</td><td>${t(p.disbursementVoucherNo)}</td><td></td><td></td><td></td></tr>
<tr class="tall"><td>${esc(L.resolution)}</td><td>${t(p.resolution)}</td><td></td><td></td><td></td></tr>
<tr class="tall"><td>${esc(L.dccb)}</td><td>${t(p.dccbLoanNo)}</td><td></td><td></td><td></td></tr>
</tbody></table>
<table class="kv land">${COLS11}<tbody>
${pair(L.landVillage, t(p.landVillage), L.holding, t(p.totalHolding))}
${pair(L.wet, t(p.wet), L.dry, t(p.dry))}
${pair(L.value, a(p.propertyValue), L.assignee, t(p.assignee), true)}
${pair(L.deed, t(p.mortgageDeed), L.extent, t(p.extentMortgaged))}
<tr><th colspan="2">${esc(L.remarks)}</th><td colspan="2">${t(p.remarks)}</td><td colspan="7" class="none"></td></tr>
</tbody></table>
<div class="lbl">${esc(L.ledger)}</div>
</div>`
}

const LEDGER_HEAD = `<thead>
<tr class="h1"><th rowspan="2">Date</th><th rowspan="2">Particulars</th><th rowspan="2">Debit</th><th rowspan="2">Credit</th><th rowspan="2">Balance</th><th rowspan="2">No. of days</th><th rowspan="2">Initials</th><th rowspan="2">Products</th><th colspan="2">Interest</th><th rowspan="2">Initials</th></tr>
<tr class="h2"><th>Due</th><th>Recd</th></tr>
<tr class="num">${P9_NUMBERS.map((n) => `<th>${n}</th>`).join("")}</tr>
</thead>`

export function ledgerRowsHtml(l: P9Ledger): string[] {
  if (!l.rows.length) return [`<tr class="nil"><td></td><td colspan="10">${esc(P9_NIL)}</td></tr>`]
  return l.rows.map(
    (r) =>
      `<tr class="${r.kind === "OPENING" ? "open" : "row"}"><td>${esc(dmy(r.date))}</td><td>${esc(r.particulars)}</td><td class="r">${a(r.debit)}</td><td class="r">${a(r.credit)}</td><td class="r">${a(r.balance)}</td><td class="r">${r.days ?? ""}</td><td>${t(r.initials)}</td><td class="r">${a(r.products)}</td><td class="r">${a(r.interestDue)}</td><td class="r">${a(r.interestRecd)}</td><td>${t(r.interestInitials)}</td></tr>`
  )
}

const totalHtml = (l: P9Ledger) =>
  `<tr class="tot"><td></td><td>Total</td><td class="r">${a(l.totals.debit)}</td><td class="r">${a(l.totals.credit)}</td><td></td><td></td><td></td><td class="r">${a(l.totals.products)}</td><td class="r">${a(l.totals.interestDue)}</td><td class="r">${a(l.totals.interestRecd)}</td><td></td></tr>`

const ledgerTable = (rows: string[]) => `<table class="led">${COLS11}${LEDGER_HEAD}<tbody>${rows.join("")}</tbody></table>`

// Summary of the loans (more than one loan): Loan No. | Name | Scheme | Debit | Credit | Products | Interest Due | Interest Recd
export const P9_SUMMARY_TITLE = "Summary of loans"
const SUM_UNITS = [16, 32, 26, 16, 16, 16, 14, 14, 14]
const SUM_COLS = `<colgroup>${SUM_UNITS.map((u) => `<col style="width:${pct(u)}">`).join("")}</colgroup>`
const SUM_HEAD = `<thead><tr class="h1"><th>Loan No.</th><th>Name of Borrower</th><th>Scheme</th><th>Opening Balance</th><th>Debit</th><th>Credit</th><th>Closing Balance</th><th>Interest Due</th><th>Interest Recd</th></tr></thead>`
export function summaryRowsHtml(d: Proforma9Data): string[] {
  return d.ledgers.map(
    (l) =>
      `<tr class="row"><td>${t(l.loanNo)}</td><td>${t(l.particulars.borrowerName)}</td><td>${t(l.schemeName)}</td><td class="r">${a(l.opening)}</td><td class="r">${a(l.totals.debit)}</td><td class="r">${a(l.totals.credit)}</td><td class="r">${a(l.closing)}</td><td class="r">${a(l.totals.interestDue)}</td><td class="r">${a(l.totals.interestRecd)}</td></tr>`
  )
}
const summaryTotalHtml = (d: Proforma9Data) => {
  const s = d.summary
  const open = d.ledgers.reduce((x, l) => x + Math.round(l.opening * 100), 0) / 100
  const close = d.ledgers.reduce((x, l) => x + Math.round(l.closing * 100), 0) / 100
  return `<tr class="tot"><td colspan="3">Grand Total (${s.loans} loans)</td><td class="r">${a(open)}</td><td class="r">${a(s.debit)}</td><td class="r">${a(s.credit)}</td><td class="r">${a(close)}</td><td class="r">${a(s.interestDue)}</td><td class="r">${a(s.interestRecd)}</td></tr>`
}
const summaryTable = (rows: string[]) => `<div class="lbl">${esc(P9_SUMMARY_TITLE)}:</div><table class="led sum">${SUM_COLS}${SUM_HEAD}<tbody>${rows.join("")}</tbody></table>`

function headerHtml(d: Proforma9Data, schemeName: string): string {
  return `<header class="pg-head">
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${d.societyName ? `<div class="society">${esc(d.societyName)}</div>` : ""}<div class="rep">${esc(P9_TITLE)}</div></div>
    <div></div>
  </div>
  <div class="meta1">From Date : ${esc(dmy(d.from))}</div>
  <div class="meta2"><div class="tl">Scheme :</div><div class="tn">${esc(schemeName)}</div><div class="to">To : ${esc(dmy(d.to))}</div></div>
</header>`
}

const endHtml = (on: string, by: string) => `<div class="gen"><div>Generated On : ${esc(on)}</div><div>Generated By : ${esc(by || "-")}</div></div>`
const footerHtml = (page: number, pages: number) => `<footer class="pg-foot">Page ${page} of ${pages}</footer>`

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 8.5pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  .sheet { width: ${P9_PAGE.widthMm}mm; height: ${P9_PAGE.heightMm}mm;
           padding: ${P9_PAGE.marginTopMm}mm ${P9_PAGE.marginXMm}mm ${P9_PAGE.marginBottomMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head { flex: none; margin-bottom: 3mm; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; padding-top: 2mm; text-align: center; }

  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  .band { display: grid; grid-template-columns: ${pct(16)} minmax(0, 1fr) ${pct(16)}; align-items: start; }
  .logo-cell { display: flex; justify-content: flex-start; }
  .logo-cell img { filter: none !important; max-height: 11mm; }
  .titles { text-align: center; padding-top: 2mm; }
  .society { font-size: 11.5pt; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
  .rep { font-size: 9.5pt; font-weight: 700; margin-top: 2.5mm; }
  .meta1 { text-align: right; margin-top: 2mm; }
  .meta2 { display: grid; grid-template-columns: 1fr auto 1fr; align-items: baseline; }
  .meta2 .tl, .meta2 .tn { font-weight: 700; }
  .meta2 .tn { text-align: center; }
  .meta2 .to { text-align: right; }

  table { border-collapse: collapse; table-layout: fixed; }
  tr { break-inside: avoid; }
  th, td { border: 0.75pt solid #808080; padding: 0.3mm 0.8mm; line-height: 1.2; vertical-align: top; overflow-wrap: anywhere; text-align: left; font-weight: 400; }
  td.r { text-align: right; }
  .kv, .led { width: 100%; }
  .kv th { font-weight: 700; }
  .kv td.none { border: none; }
  .box { margin-top: 3mm; }
  .box tr.bh th { font-weight: 700; text-align: center; vertical-align: middle; height: 11mm; }
  .box tr.blank td { height: 4.3mm; }
  .box tr.tall td { height: 7mm; }
  .land { margin-top: 3mm; }
  .lbl { font-weight: 700; margin: 3mm 0 1mm; }
  .led thead th { font-weight: 700; text-align: center; vertical-align: middle; }
  .led td.r { white-space: nowrap; }
  .led tr.open td { font-style: italic; }
  .led tr.nil td { font-style: italic; }
  .nodata { margin: 6mm 0 0; font-style: italic; }
  .led tr.tot td { font-weight: 700; }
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

export type Proforma9Layout = {
  bodyMm: number
  /** Ledger column headings */
  headMm: number
  endMm: number
  /** Per loan: particulars block, each ledger row (or the nil row), the Total */
  loans: { partMm: number; rowMm: number[]; totalMm: number }[]
  /** Summary label + headings, its rows and its total (more than one loan) */
  sumHeadMm: number
  sumRowMm: number[]
  sumTotalMm: number
}

export type P9Page =
  | { kind: "loan"; loan: number; part: boolean; rows: number[]; total: boolean; end: boolean }
  | { kind: "summary"; rows: number[]; total: boolean; end: boolean }
  | { kind: "none"; end: true }

const withSummary = (d: Proforma9Data) => d.ledgers.length > 1

export function estimateProforma9Layout(d: Proforma9Data): Proforma9Layout {
  return {
    bodyMm: P9_PAGE.heightMm - P9_PAGE.marginTopMm - P9_PAGE.marginBottomMm - 36,
    headMm: 13.5,
    endMm: 16,
    loans: d.ledgers.map((l) => ({ partMm: 104, rowMm: (l.rows.length ? l.rows : [null]).map(() => 4.5), totalMm: 4.5 })),
    sumHeadMm: 12,
    sumRowMm: d.ledgers.map(() => 4.5),
    sumTotalMm: 4.5,
  }
}

export function paginateProforma9(d: Proforma9Data, layout: Proforma9Layout): P9Page[] {
  const room = Math.max(60, layout.bodyMm - SAFETY_MM)
  const pages: P9Page[] = []
  if (!d.ledgers.length) return [{ kind: "none", end: true }]
  const summary = withSummary(d)
  d.ledgers.forEach((l, li) => {
    const L = layout.loans[li] ?? { partMm: 104, rowMm: [], totalMm: 4.5 }
    const n = Math.max(1, l.rows.length)
    const lastLoan = li === d.ledgers.length - 1
    const tail = L.totalMm + (lastLoan && !summary ? layout.endMm : 0)
    let page: Extract<P9Page, { kind: "loan" }> = { kind: "loan", loan: li, part: true, rows: [], total: false, end: false }
    pages.push(page)
    let used = L.partMm + layout.headMm
    for (let i = 0; i < n; i++) {
      const h = (L.rowMm[i] ?? 4.5) + (i === n - 1 ? tail : 0)
      if (used + h > room && (page.rows.length || i > 0)) {
        page = { kind: "loan", loan: li, part: false, rows: [], total: false, end: false }
        pages.push(page)
        used = layout.headMm
      }
      page.rows.push(i)
      used += L.rowMm[i] ?? 4.5
    }
    page.total = true
    if (lastLoan && !summary) page.end = true
  })
  if (summary) {
    let page: Extract<P9Page, { kind: "summary" }> = { kind: "summary", rows: [], total: false, end: false }
    pages.push(page)
    let used = layout.sumHeadMm
    const n = d.ledgers.length
    for (let i = 0; i < n; i++) {
      const h = (layout.sumRowMm[i] ?? 4.5) + (i === n - 1 ? layout.sumTotalMm + layout.endMm : 0)
      if (used + h > room && page.rows.length) {
        page = { kind: "summary", rows: [], total: false, end: false }
        pages.push(page)
        used = layout.sumHeadMm
      }
      page.rows.push(i)
      used += layout.sumRowMm[i] ?? 4.5
    }
    page.total = true
    page.end = true
  }
  return pages
}

// ── Documents ────────────────────────────────────────────────────────────────

export function proforma9FileTitle(d: Pick<Proforma9Data, "from" | "to" | "ledgers" | "membershipNo">): string {
  const member = d.membershipNo ? `-Member-${String(d.membershipNo).replace(/[^A-Za-z0-9-]/g, "-")}` : ""
  const loan = d.ledgers.length === 1 ? `-Loan-${d.ledgers[0].loanNo}` : member
  return `Proforma-9-MT-LT-Loan-Ledger${loan}-${dmy(d.from)}-to-${dmy(d.to)}`
}

export function buildProforma9Html(d: Proforma9Data, layout: Proforma9Layout = estimateProforma9Layout(d)): string {
  const on = dateTime(d.generatedOn ?? new Date())
  const by = String(d.generatedBy ?? "").trim()
  const pages = paginateProforma9(d, layout)
  const rowsOf = d.ledgers.map(ledgerRowsHtml)
  const sumRows = summaryRowsHtml(d)
  const sheets = pages.map((p, i) => {
    let body: string
    let scheme = d.schemeName
    if (p.kind === "loan") {
      const l = d.ledgers[p.loan]
      scheme = l.schemeName
      body = `${p.part ? particularsHtml(l) : ""}${ledgerTable([...p.rows.map((k) => rowsOf[p.loan][k]), ...(p.total ? [totalHtml(l)] : [])])}`
    } else if (p.kind === "none") {
      body = `<p class="nodata">${esc(P9_NONE)}</p>`
    } else {
      body = summaryTable([...p.rows.map((k) => sumRows[k]), ...(p.total ? [summaryTotalHtml(d)] : [])])
    }
    return `<section class="sheet">
${headerHtml(d, scheme)}
<main class="pg-body">
${body}
${p.end ? endHtml(on, by) : ""}
</main>
${footerHtml(i + 1, pages.length)}
</section>`
  })
  return documentHtml(P9_TITLE, sheets.join("\n"))
}

/** Unpaginated copy used only to measure heights in the browser. */
export function buildProforma9MeasureHtml(d: Proforma9Data): string {
  const loans = d.ledgers
    .map(
      (l, i) => `<div class="m-loan" data-i="${i}">
<div class="m-part" style="display:flow-root">${particularsHtml(l)}</div>
<div class="m-rows">${ledgerTable([...ledgerRowsHtml(l), totalHtml(l)])}</div>
</div>`
    )
    .join("")
  return documentHtml(
    "Proforma 9 (measure)",
    `<section class="sheet" id="m-page">${headerHtml(d, d.schemeName)}<main class="pg-body"></main>${footerHtml(1, 1)}</section>
<div class="m-flow" style="width:${P9_CONTENT_MM}mm">
<div id="m-head" style="display:flow-root">${ledgerTable([])}</div>
${loans}
<div id="m-sum">${summaryTable([...summaryRowsHtml(d), summaryTotalHtml(d)])}</div>
<div id="m-sumhead" style="display:flow-root">${summaryTable([])}</div>
<div id="m-end" style="display:flow-root">${endHtml("00-00-0000 00:00:00", "-")}</div>
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
