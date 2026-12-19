/**
 * Deposit Ledger (Proforma 4) — printed format, A4 landscape (297 × 210 mm), following the
 * bank's reference sheet. The reference is laid out on seven columns (A … G, widths 12, 16,
 * 14, 16, 14, 16, 16) about 208 mm wide from the left margin; every block keeps to that grid:
 *
 *   logo top-left · society name and "Deposit Ledger (Proforma 4)" centred over B … G
 *   "From Date : …" on the right; "Scheme :" left, the scheme centred, "To : …" right
 *   particulars box: label (A) | value (B) | label (C) | value (D … G), photo row
 *   PARTICULARS OF LIEN: LOAN A/c. No. | Date of Sanction | Date of Release | Initials (A … D)
 *   nominee box: label (A … C) | value (D … G)
 *   DATE | PARTICULARS/ Instalment | AMOUNT DEPOSITED / WITHDRAWN (Rs. P.) | BALANCE Rs. P. |
 *   Initials of authorized person/s (A … F), "Total"
 *   INTEREST PAYMENT / ACCRUAL: Date of Payment | Period From / To | Product Rs. P. |
 *   Interest Rs. P. | Progressive total | Initials of authorised person/s (A … G), "Total"
 *   the totals, "(Received Deposit Receipt No.) … Signature", Generated On / By, "Page x of y"
 *
 * Laid out as explicit A4 pages so the preview, the printed copy and the PDF are the same:
 * the header repeats on every page, a table carried to the next page repeats its headings,
 * rows are never split, a Total row stays with the row above it, and the closing block stays
 * with the last row. Page breaks come from a Proforma4Layout: heights measured in the browser
 * (print-proforma-4.ts), or estimates.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { amt, dateTime, dmy } from "./proforma-11"
import { nomineeRows, particularsRows, type P4BoxValue, type P4Ledger, type P4Particulars } from "@/lib/reports/proforma-4"

export { amt, dateTime, dmy }

export const P4_TITLE = "Deposit Ledger (Proforma 4)"
export const P4_REINVESTMENT_TITLE = "Deposit Ledger (Reinvestment Deposit) (Proforma 4)"
/** The title of a ledger: the Reinvestment Deposit reference has its own. */
export const p4Title = (account: { reinvestment?: boolean }) => (account.reinvestment ? P4_REINVESTMENT_TITLE : P4_TITLE)

export type Proforma4Data = {
  from: string
  to: string
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  account: P4Particulars
  ledger: P4Ledger
}

export const P4_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 12, marginBottomMm: 8, marginLeftMm: 19 } as const
/** The reference's seven columns (A … G), in characters */
export const P4_COLS = [12, 16, 14, 16, 14, 16, 16] as const
const COL_TOTAL = P4_COLS.reduce((a, b) => a + b, 0)
/** Width of the reference's content: 104 characters of Calibri 11 ≈ 208 mm */
export const P4_CONTENT_MM = 208
const SAFETY_MM = 2
const GAP_MM = 5

/** A table on the grid's first `n` columns: its width (% of the content) and colgroup. */
function grid(n: number) {
  const cols = P4_COLS.slice(0, n)
  const sum = cols.reduce((a, b) => a + b, 0)
  return {
    width: `${((sum * 100) / COL_TOTAL).toFixed(4)}%`,
    colgroup: `<colgroup>${cols.map((w) => `<col style="width:${((w * 100) / sum).toFixed(4)}%">`).join("")}</colgroup>`,
  }
}

const a = (v: number | null | undefined) => (v === null || v === undefined ? "" : esc(amt(v)))

export const LIEN_HEADINGS = ["LOAN A/c. No.", "Date of Sanction", "Date of Release", "Initials"] as const
export const TXN_HEADINGS = ["DATE", "PARTICULARS/ Instalment", "DEPOSITED", "WITHDRAWN", "BALANCE", "Initials of authorized person/s"] as const
export const INTEREST_HEADINGS = ["Date of Payment", "From", "To", "Product", "Interest", "Progressive total", "Initials of authorised person/s"] as const
export const RECEIPT_LABEL = "(Received Deposit Receipt No.)"

/** The totals under the ledger. */
export function summaryItems(d: Pick<Proforma4Data, "from" | "to" | "ledger">): Array<[string, number]> {
  const L = d.ledger
  const items: Array<[string, number]> = [
    [`Opening Balance as on ${dmy(d.from)}`, L.opening],
    ["Total Deposited", L.totalDeposited],
    ["Total Withdrawn", L.totalWithdrawn],
    [`Closing Balance as on ${dmy(d.to)}`, L.closing],
    ["Interest for the Period", L.interest.totalInterest],
    [`Progressive Interest as on ${dmy(d.to)}`, L.interest.progressiveTotal],
  ]
  if (L.payouts.length) items.push(["Interest Paid in the Period", L.totalInterestPaid])
  return items
}

// ── Sections ─────────────────────────────────────────────────────────────────

export type P4Section = {
  key: "box" | "lien" | "nominee" | "txn" | "interest"
  /** Title above the table, repeated "(contd.)" on a new page */
  title: string
  tableClass: string
  width: string
  colgroup: string
  thead: string
  lines: string[]
  /** Line i must be printed on the same page as line i − 1 (a Total row) */
  stick: boolean[]
  /** Space above the section */
  gapBefore: boolean
}

function boxValue(v: P4BoxValue, p: P4Particulars): string {
  if (v.kind === "photo") return p.photoDataUrl ? `<img class="photo" src="${esc(p.photoDataUrl)}" alt="Photo">` : esc(v.text)
  if (v.kind === "amount") return a(v.value as number | null)
  if (v.kind === "rate") return v.value === null || v.value === undefined ? "" : esc(String(Number(Number(v.value).toFixed(2))))
  return esc(v.text)
}
const right = (v: P4BoxValue) => v.kind === "amount" || v.kind === "rate"

export function p4Sections(d: Proforma4Data): P4Section[] {
  const p = d.account
  const L = d.ledger
  const g7 = grid(7)
  const g4 = grid(4)
  const g6 = grid(6)

  const box = particularsRows(p).map(([l1, v1, l2, v2]) =>
    `<tr><th>${esc(l1)}</th><td>${boxValue(v1, p)}</td><th>${esc(l2)}</th><td colspan="4"${right(v2) ? ' class="r"' : ""}>${boxValue(v2, p)}</td></tr>`
  )

  const lien = [
    ...p.liens.map((l) =>
      `<tr><td class="r">${esc(l.loanNo)}</td><td>${esc(l.sanctionDate ? dmy(l.sanctionDate) : "")}</td><td>${esc(l.releaseDate ? dmy(l.releaseDate) : "")}</td><td>${esc(l.initials)}</td></tr>`
    ),
    `<tr class="blank"><td></td><td></td><td></td><td></td></tr>`,
  ]

  const nominee = nomineeRows(p).map(([l, v]) => `<tr><th colspan="3">${esc(l)}</th><td colspan="4">${esc(v)}</td></tr>`)

  const txn = [
    ...L.lines.map((l) =>
      `<tr class="${l.kind}"><td>${esc(dmy(l.date))}</td><td>${esc(l.particulars)}</td><td class="r">${a(l.deposited)}</td>` +
      `<td class="r">${a(l.withdrawn)}</td><td class="r">${a(l.balance)}</td><td>${esc(l.initials)}</td></tr>`
    ),
    `<tr class="tot"><td></td><td>Total</td><td class="r">${a(L.totalDeposited)}</td><td class="r">${a(L.totalWithdrawn)}</td><td></td><td></td></tr>`,
  ]

  const I = L.interest
  const interest = [
    ...(I.rows.length
      ? I.rows.map((r) =>
          `<tr><td>${esc(dmy(r.paymentDate))}</td><td>${esc(dmy(r.from))}</td><td>${esc(dmy(r.to))}</td><td class="r">${a(r.product)}</td>` +
          `<td class="r">${a(r.interest)}</td><td class="r">${a(r.progressive)}</td><td>${esc(r.initials)}</td></tr>`
        )
      : [`<tr class="none"><td colspan="7">No interest accrual is recorded for this period.</td></tr>`]),
    `<tr class="tot"><td>Total</td><td></td><td></td><td class="r">${a(I.totalProduct)}</td><td class="r">${a(I.totalInterest)}</td><td></td><td></td></tr>`,
  ]
  // The particulars and nominee boxes are kept whole; long tables keep their Total with the row above
  const stickLast = (n: number) => Array.from({ length: n }, (_, i) => i === n - 1 && n > 1)

  return [
    { key: "box", title: "", tableClass: "box", ...g7, thead: "", lines: box, stick: box.map((_, i) => i > 0), gapBefore: false },
    {
      key: "lien", title: "PARTICULARS OF LIEN", tableClass: "grid lien", ...g4,
      thead: `<thead><tr>${LIEN_HEADINGS.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>`,
      lines: lien, stick: lien.map(() => false), gapBefore: true,
    },
    { key: "nominee", title: "", tableClass: "box nom", ...g7, thead: "", lines: nominee, stick: nominee.map((_, i) => i > 0), gapBefore: true },
    {
      key: "txn", title: "", tableClass: "grid txn", ...g6,
      thead: `<thead>
<tr><th rowspan="3">DATE</th><th rowspan="3">PARTICULARS/<br>Instalment</th><th colspan="2">AMOUNT</th><th>BALANCE</th><th rowspan="3">Initials of authorized person/s</th></tr>
<tr><th>DEPOSITED</th><th>WITHDRAWN</th><th rowspan="2">Rs. P.</th></tr>
<tr><th>Rs. P.</th><th>Rs. P.</th></tr></thead>`,
      lines: txn, stick: stickLast(txn.length), gapBefore: true,
    },
    {
      key: "interest", title: "INTEREST PAYMENT / ACCRUAL", tableClass: "grid int", ...g7,
      thead: `<thead>
<tr><th rowspan="2">Date of Payment</th><th colspan="2">Period</th><th>Product</th><th>Interest</th><th rowspan="2">Progressive total</th><th rowspan="2">Initials of authorised person/s</th></tr>
<tr><th>From</th><th>To</th><th>Rs. P.</th><th>Rs. P.</th></tr></thead>`,
      lines: interest, stick: stickLast(interest.length), gapBefore: true,
    },
  ]
}

// ── Page parts ───────────────────────────────────────────────────────────────

const COL_A_MM = (P4_COLS[0] * P4_CONTENT_MM) / COL_TOTAL

function headerHtml(d: Proforma4Data): string {
  return `<header class="pg-head">
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${d.societyName ? `<div class="society">${esc(d.societyName)}</div>` : ""}<div class="rep">${esc(p4Title(d.account))}</div></div>
  </div>
  <div class="meta1"><div class="acc">A/c No. : ${esc(d.account.accountNo)}</div><div>From Date : ${esc(dmy(d.from))}</div></div>
  <div class="meta2"><div class="tl">Scheme :</div><div class="tn">${esc(d.account.schemeName)}</div><div class="to">To : ${esc(dmy(d.to))}</div></div>
</header>`
}

/** Totals, the receipt line and Generated On / By: the closing block, kept with the last row. */
function endHtml(d: Proforma4Data, generatedOn: string, generatedBy: string): string {
  const summary = `<div class="summ">${summaryItems(d).map(([l, v]) => `<span><b>${esc(l)} :</b> ${a(v)}</span>`).join("")}</div>`
  const receipt = `<div class="receipt">${esc(RECEIPT_LABEL)}<span class="rno">${esc(d.account.receiptNo)}</span><span class="sig">Signature</span></div>`
  const gen = `<div class="gen"><div>Generated On : ${esc(generatedOn)}</div><div>Generated By : ${esc(generatedBy || "-")}</div></div>`
  return `<div class="end">${summary}${receipt}${gen}</div>`
}

const footerHtml = (page: number, pages: number) => `<footer class="pg-foot">Page ${page} of ${pages}</footer>`

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 10.5pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  .sheet { width: ${P4_PAGE.widthMm}mm; height: ${P4_PAGE.heightMm}mm;
           padding: ${P4_PAGE.marginTopMm}mm ${P4_PAGE.widthMm - P4_PAGE.marginLeftMm - P4_CONTENT_MM}mm ${P4_PAGE.marginBottomMm}mm ${P4_PAGE.marginLeftMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head { flex: none; margin-bottom: 4mm; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  /* Page number centred on the page, as on the reference */
  .pg-foot { flex: none; font-size: 10.5pt; padding-top: 2mm; text-align: center;
             margin-right: -${P4_PAGE.widthMm - P4_PAGE.marginLeftMm - P4_CONTENT_MM - P4_PAGE.marginLeftMm}mm; }

  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  /* Logo in column A; society and title centred over columns B … G */
  .band { display: grid; grid-template-columns: ${COL_A_MM.toFixed(2)}mm minmax(0, 1fr); align-items: start; }
  .logo-cell { display: flex; justify-content: flex-start; }
  .logo-cell img { filter: none !important; }
  .titles { text-align: center; padding-top: 3mm; }
  .society { font-size: 14pt; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
  .rep { font-size: 11pt; font-weight: 700; margin-top: 3mm; }
  /* The reference leaves this line's left blank; the account number goes there so each page is identified */
  .meta1 { display: flex; justify-content: space-between; align-items: baseline; margin-top: 2mm; }
  .meta1 .acc { font-weight: 700; }
  .meta2 { display: grid; grid-template-columns: 45mm minmax(0, 1fr) 45mm; align-items: baseline; margin-top: 0.5mm; }
  .meta2 .tl { font-weight: 700; }
  .meta2 .tn { text-align: center; font-weight: 700; overflow-wrap: anywhere; }
  .meta2 .to { text-align: right; }

  table { border-collapse: collapse; table-layout: fixed; border: 1.5px solid #808080; }
  tr { break-inside: avoid; }
  th, td { border: 1px solid #808080; padding: 0.4mm 1mm; line-height: 1.15; overflow-wrap: anywhere; vertical-align: top; }
  .box th { font-weight: 700; text-align: left; }
  .box td, .box th { height: 5.2mm; }
  .box .photo { display: block; max-width: 24mm; max-height: 26mm; object-fit: contain; margin: 0.5mm 0; }
  .grid thead th { font-weight: 700; text-align: center; vertical-align: middle; }
  .grid td { height: 5.2mm; }
  .grid td.r { white-space: nowrap; }
  .grid tr.tot td { font-weight: 700; border-top: 1.5px solid #808080; }
  .grid tr.none td { text-align: center; font-style: italic; }
  .r { text-align: right; }
  .st { font-weight: 700; margin-bottom: 0.8mm; }
  .st .contd { font-weight: 400; font-style: italic; }
  .gap { height: ${GAP_MM}mm; }

  .summ { display: flex; flex-wrap: wrap; gap: 0.6mm 6mm; margin-top: 3mm; line-height: 1.25; }
  .summ span { white-space: nowrap; }
  .receipt { margin-top: 4mm; }
  .receipt .rno { display: inline-block; min-width: 18mm; margin-left: 2mm; }
  .receipt .sig { margin-left: 8mm; }
  .gen { text-align: right; margin-top: 5mm; line-height: 1.4; }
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

export type Proforma4Layout = {
  bodyMm: number
  /** Closing block (totals, receipt line, Generated On / By) */
  endMm: number
  /** Per section: title + headings + borders, and each row */
  sections: Array<{ headMm: number; lineMm: number[] }>
}

export type P4Segment = { section: number; lines: number[]; contd: boolean }
export type P4Page = { segments: P4Segment[]; end: boolean }

const PT_MM = 25.4 / 72

/** Rough heights, used only when no measured layout is given. */
export function estimateProforma4Layout(d: Proforma4Data): Proforma4Layout {
  const lineMm = 10.5 * PT_MM * 1.15
  const mmPerChar = 10.5 * PT_MM * 0.5
  const colMm = (cols: number) => (cols * P4_CONTENT_MM) / COL_TOTAL
  // cells: [text, width in column units] (a typical column is ~13–16 units, ~26–32mm)
  const rowMm = (cells: Array<[string, number]>) =>
    Math.max(5.6, Math.max(...cells.map(([t, cols]) => Math.ceil(Math.max(1, t.length) / Math.max(4, Math.floor((colMm(cols) - 2) / mmPerChar))))) * lineMm + 1)
  const cellTexts = (html: string) => [...html.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""))
  return {
    bodyMm: P4_PAGE.heightMm - P4_PAGE.marginTopMm - P4_PAGE.marginBottomMm - (d.societyName ? 40 : 34),
    // Measured in Chrome: 36.7mm, 42mm with the Interest Paid line
    endMm: d.ledger.payouts.length ? 44 : 39,
    sections: p4Sections(d).map((s) => ({
      headMm: (s.title ? 5.5 : 0) + (s.key === "txn" ? 17 : s.key === "interest" ? 12 : s.key === "lien" ? 11 : 1) + (s.gapBefore ? GAP_MM : 0),
      lineMm: s.lines.map((html) => (html.includes('class="photo"') ? 28 : rowMm(cellTexts(html).map((t) => [t, 13] as [string, number])))),
    })),
  }
}

/**
 * Splits the sections into pages. A section starts on the current page when its headings and
 * first rows fit; rows carried over get the title and headings again. Rows tied together (a
 * Total row and the row above it) move together, and the closing block goes with the last rows.
 */
export function paginateProforma4(sections: P4Section[], layout: Proforma4Layout): P4Page[] {
  const room = Math.max(40, layout.bodyMm - SAFETY_MM)
  const pages: P4Page[] = [{ segments: [], end: false }]
  let used = 0
  const page = () => pages[pages.length - 1]
  const open = () => {
    pages.push({ segments: [], end: false })
    used = 0
  }

  sections.forEach((s, si) => {
    const L = layout.sections[si] ?? { headMm: 10, lineMm: [] }
    const h = (i: number) => L.lineMm[i] ?? 5.6
    const last = si === sections.length - 1
    // Units: runs of rows that must stay together
    const units: number[][] = []
    s.lines.forEach((_, i) => (s.stick[i] && units.length ? units[units.length - 1].push(i) : units.push([i])))
    // The last unit of the report also carries the closing block; the one before a Total goes with it
    const unitMm = (u: number[], k: number) => u.reduce((t, i) => t + h(i), 0) + (last && k === units.length - 1 ? layout.endMm : 0)

    // Headings without a gap at the top of a page
    const head = (atTop: boolean) => L.headMm - (s.gapBefore && atTop ? GAP_MM : 0)
    const firstNeed = units.length ? unitMm(units[0], 0) : 0
    if (used > 0 && used + head(false) + firstNeed > room) open()
    used += head(used === 0)
    let seg: P4Segment = { section: si, lines: [], contd: false }
    page().segments.push(seg)

    units.forEach((u, k) => {
      const need = unitMm(u, k)
      if (used + need > room && seg.lines.length) {
        open()
        seg = { section: si, lines: [], contd: true }
        page().segments.push(seg)
        used = head(true)
      }
      seg.lines.push(...u)
      used += u.reduce((t, i) => t + h(i), 0)
    })
  })
  // Closing block after the last section (its height was reserved with the last unit)
  page().end = true
  return pages
}

function segmentHtml(s: P4Section, seg: P4Segment, first: boolean): string {
  const title = s.title ? `<div class="st">${esc(s.title)}${seg.contd ? ` <span class="contd">(contd.)</span>` : ""}</div>` : ""
  return `${first || !s.gapBefore ? "" : `<div class="gap"></div>`}${title}<table class="${s.tableClass}" style="width:${s.width}">${s.colgroup}${s.thead}<tbody>${seg.lines.map((i) => s.lines[i]).join("")}</tbody></table>`
}

// ── Documents ────────────────────────────────────────────────────────────────

export function proforma4FileTitle(d: Pick<Proforma4Data, "from" | "to" | "account">): string {
  return `Proforma-4-${d.account.reinvestment ? "Reinvestment-" : ""}Deposit-Ledger-${d.account.accountNo}-${dmy(d.from)}-to-${dmy(d.to)}`
}

export function buildProforma4Html(d: Proforma4Data, layout: Proforma4Layout = estimateProforma4Layout(d)): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const generatedBy = String(d.generatedBy ?? "").trim()
  const sections = p4Sections(d)
  const pages = paginateProforma4(sections, layout)
  const sheets = pages.map((p, i) => {
    const body = p.segments.map((seg, k) => segmentHtml(sections[seg.section], seg, k === 0)).join("\n")
    return `<section class="sheet">
${headerHtml(d)}
<main class="pg-body">
${body}
${p.end ? endHtml(d, generatedOn, generatedBy) : ""}
</main>
${footerHtml(i + 1, pages.length)}
</section>`
  })
  return documentHtml(`${p4Title(d.account)} – ${d.account.accountNo}`, sheets.join("\n"))
}

/** Unpaginated copy used only to measure heights in the browser. */
export function buildProforma4MeasureHtml(d: Proforma4Data): string {
  const sections = p4Sections(d)
  const body = sections
    .map((s, si) => `<div data-s="${si}" style="display:flow-root">${segmentHtml(s, { section: si, lines: s.lines.map((_, i) => i), contd: true }, false)}</div>`)
    .join("\n")
  return documentHtml(
    "Proforma 4 (measure)",
    `<section class="sheet" id="m-page">${headerHtml(d)}<main class="pg-body"></main>${footerHtml(1, 1)}</section>
<div class="m-flow" style="width:${P4_CONTENT_MM}mm">
${body}
<div id="m-end" style="display:flow-root">${endHtml(d, "00-00-0000 00:00:00", "-")}</div>
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
