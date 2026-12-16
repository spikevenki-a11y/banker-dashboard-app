/**
 * Day Book — printed format, US Legal landscape (14 × 8.5 in)
 * (Voucher No | Account Number | Particulars | Receipt Cash/Transfer/Total | Payment Cash/Transfer/Total)
 *
 * Laid out as explicit Legal pages (<section class="sheet landscape">), each with the full
 * header (logo, branch name, DAY BOOK, R.O, date, column headings) and footer (page x of n,
 * generated on / by), so the on-screen preview, the printed copy and the PDF show the same
 * pages. Follows the bank's updated Day Book format; black on white (subtotal rows in brown, the opening balance row in green), the logo keeps its colours.
 *
 * Rows are grouped Category → Scheme / Subhead → lines: each category (LOANS, SAVINGS, DEPOSITS
 * by scheme; BORROWINGS, INVESTMENTS by subhead; SUNDRY DEBTORS, SUNDRY CREDITORS by ledger;
 * OTHER TRANSACTIONS), numbered in order, has a heading, one group per scheme / subhead /
 * ledger with its own total, then the category total. Grand totals and the cash balance cover every line, as before.
 *
 * Page breaks come from a DayBookLayout: real heights measured in the browser
 * (measureDayBookLayout in print-day-book.ts), or estimates when none are given.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"

export type DayBookLine = {
  voucherNo: number | string
  accountNo?: string
  particulars: string
  /** Posted GL, shown under the particulars when a scheme group mixes heads (principal / interest) */
  head?: string
  receiptCash: number
  receiptTransfer: number
  paymentCash: number
  paymentTransfer: number
}

export type DayBookGroup = { code?: string; name: string; lines: DayBookLine[] }

/** A transaction category (Loans, Savings, Deposits, Other Transactions) and its scheme groups. */
export type DayBookSection = { key?: string; title: string; groups: DayBookGroup[] }

export type DayBookData = {
  date: string // YYYY-MM-DD
  bankName: string
  /** Branch the report is for (branch master: branchparameters.branch_name) */
  branchName?: string
  regionOffice?: string
  generatedBy?: string
  generatedOn?: Date
  /** Category → Scheme groups (what /api/reports/day-book returns) */
  sections?: DayBookSection[]
  /** Flat groups without categories (older callers); used only when sections is not given */
  groups?: DayBookGroup[]
  openingBalance: number
  closingBalance?: number // defaults to opening + cash receipts − cash payments
}

/* ───────── helpers ───────── */

const amt = (n: number) =>
  Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const dmy = (iso: string) => {
  const [y, m, d] = iso.split("-")
  return d && m && y ? `${d}-${m}-${y}` : iso
}

const dateTime = (dt: Date) => {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(dt.getDate())}-${p(dt.getMonth() + 1)}-${dt.getFullYear()} ${p(dt.getHours())}:${p(dt.getMinutes())}:${p(dt.getSeconds())}`
}

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]

const twoDigits = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : ""))

/**
 * Indian-system amount in words, in the format used on the Day Book:
 * 47417    → "Rupees Forty-seven thousand, four hundred and seventeen Only"
 * 105680.5 → "Rupees One lakh, five thousand, six hundred and eighty and fifty paise Only"
 */
export function rupeesInWords(value: number): string {
  const neg = value < 0
  const abs = Math.abs(Math.round(value * 100)) / 100
  const rupees = Math.floor(abs)
  const paise = Math.round((abs - rupees) * 100)

  const words = (n: number): string => {
    if (n === 0) return "zero"
    const parts: string[] = []
    const crore = Math.floor(n / 10000000)
    const lakh = Math.floor((n % 10000000) / 100000)
    const thousand = Math.floor((n % 100000) / 1000)
    const hundred = Math.floor((n % 1000) / 100)
    const rest = n % 100
    if (crore) parts.push(`${crore >= 100 ? words(crore) : twoDigits(crore)} crore`)
    if (lakh) parts.push(`${twoDigits(lakh)} lakh`)
    if (thousand) parts.push(`${twoDigits(thousand)} thousand`)
    let last = ""
    if (hundred) last = `${ONES[hundred]} hundred`
    if (rest) last = last ? `${last} and ${twoDigits(rest)}` : parts.length ? `and ${twoDigits(rest)}` : twoDigits(rest)
    if (last) {
      // "one thousand and fifty" — no comma before a bare "and …"
      if (last.startsWith("and ") && parts.length) return `${parts.join(", ")} ${last}`
      parts.push(last)
    }
    return parts.join(", ")
  }

  let text = words(rupees)
  if (paise) text += ` and ${twoDigits(paise)} paise`
  text = text.charAt(0).toUpperCase() + text.slice(1)
  return `Rupees ${neg ? "Minus " : ""}${text} Only`
}


/* ───────── layout ───────── */

/** US Legal landscape and the page margins, in mm. */
export const DAY_BOOK_PAGE = { widthMm: 355.6, heightMm: 215.9, marginXMm: 10, marginYMm: 8 } as const

/** Heights (mm) that decide the page breaks. */
export type DayBookLayout = {
  /** Space for content between a page's header and footer */
  bodyMm: number
  /** Column headings (two rows) plus the table's borders */
  theadMm: number
  /** Grand totals, opening / closing balance, closing cash in words and signatures (kept together) */
  closingMm: number
  /** Height of every table row, in order (category headings, group headings, lines, subtotals,
   *  category totals; or the "no vouchers" row) */
  rowMm: number[]
}

// Room left free on every page, so rounding never pushes content into the footer
const SAFETY_MM = 2

type Item =
  | { kind: "cat"; s: number }
  | { kind: "group"; s: number; g: number }
  | { kind: "line"; s: number; g: number; i: number }
  | { kind: "sub"; s: number; g: number }
  | { kind: "catTotal"; s: number }
  | { kind: "empty" }

/** The report's sections; flat groups (no sections given) become one untitled section. */
function sectionsOf(d: DayBookData): DayBookSection[] {
  if (d.sections) return d.sections.filter((s) => s.groups.length > 0)
  return d.groups && d.groups.length ? [{ title: "", groups: d.groups }] : []
}

/**
 * Every table row in order: per category its heading, then per scheme the scheme heading,
 * its lines and its total, then the category total. An untitled section has no heading or total.
 */
function itemsOf(d: DayBookData): Item[] {
  const sections = sectionsOf(d)
  if (sections.length === 0) return [{ kind: "empty" }]
  const out: Item[] = []
  sections.forEach((sec, si) => {
    if (sec.title) out.push({ kind: "cat", s: si })
    sec.groups.forEach((g, gi) => {
      out.push({ kind: "group", s: si, g: gi })
      g.lines.forEach((_, i) => out.push({ kind: "line", s: si, g: gi, i }))
      out.push({ kind: "sub", s: si, g: gi })
    })
    if (sec.title) out.push({ kind: "catTotal", s: si })
  })
  return out
}

function lineOf(d: DayBookData, it: { s: number; g: number; i: number }): DayBookLine {
  return sectionsOf(d)[it.s].groups[it.g].lines[it.i]
}

/** Rough heights, used only when no measured layout is given (e.g. outside a browser). */
export function estimateDayBookLayout(d: DayBookData): DayBookLayout {
  return {
    bodyMm: DAY_BOOK_PAGE.heightMm - 2 * DAY_BOOK_PAGE.marginYMm - (d.branchName ? 42 : 36), // header ≈ 31mm (25mm without the branch line), footer ≈ 11mm
    theadMm: 15,
    closingMm: 45,
    rowMm: itemsOf(d).map((it) =>
      it.kind === "empty" ? 14
      : it.kind === "line" ? (lineOf(d, it).head ? 7.6 : 4.2)
      : it.kind === "cat" || it.kind === "catTotal" ? 5.8
      : 5),
  }
}

/**
 * Splits the rows into pages. A category or scheme heading never ends a page on its own (it
 * moves with the rows under it), and the closing block (totals, words, signatures) stays whole.
 */
export function paginateDayBook(d: DayBookData, layout: DayBookLayout): { items: Item[]; closing: boolean }[] {
  const items = itemsOf(d)
  const room = Math.max(20, layout.bodyMm - SAFETY_MM)
  const pages: { items: Item[]; closing: boolean }[] = []
  let page: { items: Item[]; closing: boolean } = { items: [], closing: false }
  let used = 0
  const next = () => {
    pages.push(page)
    page = { items: [], closing: false }
    used = 0
  }

  items.forEach((it, k) => {
    const h = layout.rowMm[k] ?? 4.2
    const head = page.items.length === 0 ? layout.theadMm : 0
    // A scheme heading needs room for its first line; a category heading for its first
    // scheme heading and that scheme's first line
    const follow = it.kind === "group" ? 1 : it.kind === "cat" ? 2 : 0
    let need = h + head
    for (let f = 1; f <= follow; f++) need += layout.rowMm[k + f] ?? 4.2
    if (used + need > room && page.items.length > 0) next()
    used += h + (page.items.length === 0 ? layout.theadMm : 0)
    page.items.push(it)
  })
  if (used + layout.closingMm > room && page.items.length > 0) next()
  page.closing = true
  pages.push(page)
  return pages
}

/* ───────── markup ───────── */

const COLS = `<colgroup>
    <col style="width:6.8%"><col style="width:10.4%"><col style="width:19.8%">
    <col style="width:8.8%"><col style="width:8.7%"><col style="width:8.5%">
    <col style="width:8.7%"><col style="width:8.7%"><col style="width:8.6%">
  </colgroup>`

const THEAD = `<thead>
    <tr><th rowspan="2">Voucher No.</th><th rowspan="2">Account Number</th><th rowspan="2">Particulars</th>
        <th colspan="3">Receipt</th><th colspan="3">Payment</th></tr>
    <tr><th>Cash(₹)</th><th>Transfer(₹)</th><th>Total</th><th>Cash(₹)</th><th>Transfer(₹)</th><th>Total</th></tr>
  </thead>`

type Sums = { rc: number; rt: number; pc: number; pt: number }

const ZERO: Sums = { rc: 0, rt: 0, pc: 0, pt: 0 }
const addSums = (a: Sums, b: Sums): Sums => ({ rc: a.rc + b.rc, rt: a.rt + b.rt, pc: a.pc + b.pc, pt: a.pt + b.pt })

function groupSums(g: DayBookGroup): Sums {
  return g.lines.reduce(
    (s, l) => ({ rc: s.rc + l.receiptCash, rt: s.rt + l.receiptTransfer, pc: s.pc + l.paymentCash, pt: s.pt + l.paymentTransfer }),
    ZERO
  )
}

function sectionSums(sec: DayBookSection): Sums {
  return sec.groups.map(groupSums).reduce(addSums, ZERO)
}

function amountCells(rc: number, rt: number, pc: number, pt: number): string {
  return `<td class="r">${amt(rc)}</td><td class="r">${amt(rt)}</td><td class="r">${amt(rc + rt)}</td>
  <td class="r">${amt(pc)}</td><td class="r">${amt(pt)}</td><td class="r">${amt(pc + pt)}</td>`
}

function itemHtml(d: DayBookData, it: Item): string {
  if (it.kind === "empty") return `<tr><td colspan="9" class="c" style="padding:6mm">No passed vouchers for this date</td></tr>`
  const sections = sectionsOf(d)
  const sec = sections[it.s]
  // Category headings are numbered among the categories that have lines: 1. LOANS, 2. SAVINGS…
  const no = sections.slice(0, it.s + 1).filter((x) => x.title).length
  if (it.kind === "cat") {
    return `<tr class="ch"><td></td><td></td><td class="b">${no}. ${esc(sec.title.toUpperCase())}</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`
  }
  if (it.kind === "catTotal") {
    const s = sectionSums(sec)
    return `<tr class="ctot"><td></td><td></td><td>Total ${esc(sec.title)} (₹)</td>${amountCells(s.rc, s.rt, s.pc, s.pt)}</tr>`
  }
  const g = sec.groups[it.g]
  const indent = sec.title ? " in" : ""
  if (it.kind === "group") {
    return `<tr class="gh"><td></td><td></td><td class="b${indent}">${esc(g.name)}</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`
  }
  if (it.kind === "sub") {
    const s = groupSums(g)
    const label = sec.title ? `${esc(g.name)} Total(₹)` : "Subtotal(₹)"
    return `<tr class="sub"><td></td><td></td><td class="p${indent}">${label}</td>${amountCells(s.rc, s.rt, s.pc, s.pt)}</tr>`
  }
  const l = g.lines[it.i]
  const head = l.head ? `<div class="hd">${esc(l.head)}</div>` : ""
  return `<tr>
  <td class="c">${esc(l.voucherNo)}</td><td class="r">${esc(l.accountNo ?? "")}</td><td class="p">${esc(l.particulars)}${head}</td>
  ${amountCells(l.receiptCash, l.receiptTransfer, l.paymentCash, l.paymentTransfer)}</tr>`
}

function headerHtml(d: DayBookData): string {
  return `<header class="pg-head">
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${
      d.branchName ? `<div class="branch">${esc(d.branchName)}</div>` : ""
    }<div class="rep">DAY BOOK</div></div>
    <div></div>
  </div>
  <div class="meta"><div>${d.regionOffice ? `R.O : ${esc(d.regionOffice)}` : ""}</div><div>DATE ${esc(dmy(d.date))}</div></div>
</header>`
}

function closingHtml(d: DayBookData): string {
  const tot = sectionsOf(d).map(sectionSums).reduce(addSums, ZERO)
  const closing = d.closingBalance ?? d.openingBalance + tot.rc - tot.pc
  const receiptSide = d.openingBalance + tot.rc
  const paymentSide = closing + tot.pc
  return `<div class="closing keep">
<table class="totals">${COLS}
  <tr><td></td><td></td><td class="r">Grand Total (₹)</td>${amountCells(tot.rc, tot.rt, tot.pc, tot.pt)}</tr>
  <tr class="opening"><td></td><td></td><td class="r">Opening Balance(₹)</td><td class="r">${amt(d.openingBalance)}</td><td></td>
      <td class="r">Closing Balance (₹)</td><td class="r">${amt(closing)}</td><td></td><td></td></tr>
  <tr><td></td><td></td><td class="r">Grand Total (₹)</td><td class="r">${amt(receiptSide)}</td><td></td>
      <td class="r">Grand Total (₹)</td><td class="r">${amt(paymentSide)}</td><td></td><td></td></tr>
</table>
<table class="words">${COLS}
  <tr><td colspan="2">Closing Cash In Words :</td><td colspan="7">${esc(rupeesInWords(closing))}</td></tr>
</table>
<table class="sigs">${COLS}
  <tr><td></td><td></td><td class="ceo">C.E.O.</td><td></td><td class="c">PRESIDENT</td><td></td><td></td><td></td><td>AUDITOR</td></tr>
</table>
</div>`
}

function footerHtml(page: number, pages: number, generatedOn: string, generatedBy: string): string {
  return `<footer class="pg-foot">
  <div class="pg-no"><span>Page :</span><b>${page} of ${pages}</b></div>
  <div class="gen"><div>Generated On : ${esc(generatedOn)}</div><div>Generated By : ${esc(generatedBy || "-")}</div></div>
</footer>`
}

const STYLE = `<style>
  @page { size: legal landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  /* One Legal landscape page */
  .sheet { width: ${DAY_BOOK_PAGE.widthMm}mm; height: ${DAY_BOOK_PAGE.heightMm}mm;
           padding: ${DAY_BOOK_PAGE.marginYMm}mm ${DAY_BOOK_PAGE.marginXMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head { flex: none; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; display: flex; justify-content: space-between; align-items: flex-end; margin-top: 3mm;
             font-size: 8pt; line-height: 1.4; }
  .pg-no { display: flex; gap: 12mm; align-items: baseline; }
  .pg-no b { font-size: 10pt; }
  .gen { width: 25%; white-space: nowrap; }

  /* Preview on screen: pages on a grey desk, exactly as they print */
  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  /* Header: logo at the left, branch name and title centred on the page */
  .band { display: grid; grid-template-columns: 30mm 1fr 30mm; align-items: center; }
  .logo-cell { display: flex; justify-content: flex-start; }
  .logo-cell img { width: auto !important; height: 20mm !important; filter: none !important; }
  .titles { text-align: center; }
  .branch { font-size: 14pt; font-weight: 700; overflow-wrap: anywhere; }
  .rep  { font-size: 11pt; font-weight: 700; margin-top: 4mm; }
  .meta { display: flex; justify-content: space-between; padding: 0 3mm 0.5mm 25mm; }

  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th { border: 1px solid #000; font-weight: 700; padding: 1.3mm 1mm; font-size: 9.5pt; }
  td { padding: 0.3mm 1mm; white-space: nowrap; overflow: hidden; }
  .book { border: 1px solid #000; }
  .book td { border-left: 1px solid #000; border-right: 1px solid #000; }
  .book td.p { white-space: normal; overflow: visible; }
  .gh td { border-top: 1px solid #000; }
  .sub td { font-weight: 700; color: #8b4513; border-top: 1px solid #000; border-bottom: 1.5px solid #000; } /* subtotal rows in brown */
  .ch td { border-top: 1.5px solid #000; padding-top: 1mm; font-size: 10pt; text-decoration: underline; }
  .ctot td { font-weight: 700; border-top: 1.5px solid #000; border-bottom: 3px double #000; padding: 0.8mm 1mm; }
  .in { padding-left: 4mm; }
  .hd { font-size: 7.5pt; color: #444; }
  .b { font-weight: 700; }
  .c { text-align: center; }
  .r { text-align: right; }

  .keep { break-inside: avoid; page-break-inside: avoid; }
  .totals td { padding: 0.6mm 1mm; font-weight: 700; overflow: visible; }
  .totals tr.opening td { color: #15803d; } /* opening (and closing) balance row in green */
  .words { margin-top: 9mm; }
  .words td { white-space: normal; }
  .sigs { margin-top: 9mm; }
  .sigs td { overflow: visible; }
  .sigs td.ceo { padding-left: 9mm; }
</style>`

function documentHtml(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${STYLE}</head><body>
${body}
</body></html>`
}

/* ───────── documents ───────── */

/** The Day Book as Legal landscape pages, each with the full header and footer. */
export function buildDayBookHtml(d: DayBookData, layout: DayBookLayout = estimateDayBookLayout(d)): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const generatedBy = String(d.generatedBy ?? "").trim()
  const pages = paginateDayBook(d, layout)

  const sheets = pages.map(
    (p, i) => `<section class="sheet landscape">
${headerHtml(d)}
<main class="pg-body">
${p.items.length ? `<table class="book">${COLS}${THEAD}<tbody>${p.items.map((it) => itemHtml(d, it)).join("")}</tbody></table>` : ""}
${p.closing ? closingHtml(d) : ""}
</main>
${footerHtml(i + 1, pages.length, generatedOn, generatedBy)}
</section>`
  )
  return documentHtml(`Day Book ${dmy(d.date)}`, sheets.join("\n"))
}

/**
 * Unpaginated copy used only to measure heights in the browser: one empty page (to read
 * the space between header and footer), then the whole table and closing block at page width.
 */
export function buildDayBookMeasureHtml(d: DayBookData): string {
  const width = DAY_BOOK_PAGE.widthMm - 2 * DAY_BOOK_PAGE.marginXMm
  return documentHtml(
    "Day Book (measure)",
    `<section class="sheet landscape" id="m-page">${headerHtml(d)}<main class="pg-body"></main>${footerHtml(1, 1, "00-00-0000 00:00:00", "-")}</section>
<div class="m-flow" style="width:${width}mm">
<table class="book">${COLS}${THEAD}<tbody>${itemsOf(d).map((it) => itemHtml(d, it)).join("")}</tbody></table>
${closingHtml(d)}
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
