/**
 * Short Term Loan Ledger (Proforma 8): the printed document, A4 landscape like the reference,
 * built as explicit pages (the same pages for preview, print and PDF).
 *
 * Reference layout, per loan:
 *   page 1  logo, society and title centred; "From Date : …" right; "Scheme :" | scheme | "To : …";
 *           the particulars (M.No. / Loan No., Name / Loan Amount sanctioned, PHOTO, Maximum
 *           Borrowing Power, Date of Sanction / Rate of Interest, Crop / Due Date for Repayment);
 *           "Deposit particulars (For Loan against Deposit):" (Type of Deposit / Amount, Due Date
 *           of Deposit / Rate of Interest, DPN No. / Date, Amount); "Signature  Principal
 *           Borrower  Surety"; "For Produce Pledge:" Date | Produce Pledged | Released* | Stocks on
 *           Hand (No. of Bags | Weight (Kg.) | Value (Rs. P.) each) | Signature of Borrower |
 *           Initials of authorised person/s, numbered 1 … 12, with Total; "For Gold Loans:" (Gold
 *           Deposited in safe on / JEWELGOLDS VERIFIED BY, Secretary (Joint Custodians) /
 *           President); Details of Gold Jewels pledged (Sl. No. | Particulars | Nos.); Gross Weight
 *           | Net Weight | Value | Amount of Loan (Rs. | % p.a.); JEWELGOLDS VERIFIED BY (Date | Name
 *           | Signature); Total Items / No. and Date of Entry in Gold Stock Register, No. of bags
 *           as per Gold Stock Register / Received back the gold in good condition, Signature of
 *           the Borrower / Signature of the borrower with date.
 *   page 2  "Particulars of Loan Disbursed (in case of crop loans):" S. No. | Name of the crop |
 *           Extent of land (Acre | Cent) | Cash | Seed | Fertiliser | Micro nutrients | Insurance |
 *           Other | Total, numbered 1 … 11, with Total; the ledger Date | Particulars | Debit |
 *           Credit | Balance | No. of days | Initials | Products | Interest (Due | Recd) | Initials,
 *           numbered 1 … 10 (the first Initials unnumbered), with Total; Generated On / By.
 *   "Page x of y" centred at the foot of every page.
 *
 * The two empty cells beside PHOTO and Maximum Borrowing Power carry Share Capital and Borrower
 * Category, which the requirement adds. Each loan starts on a new page, and its crop / ledger
 * part on a new page as on the reference; the header repeats on every page and a table carried
 * on to a new page repeats its headings ("(contd.)"); a Total never starts a page on its own.
 * With more than one loan a summary of the loans with the grand total follows the last ledger.
 */
import { escapeHtml as esc } from "./print-html"
import { reportLogoImgHtml } from "./report-logo"
import { amt, dateTime, dmy } from "./proforma-11"
import { depositTypeLabel, type P8Loan, type P8Summary } from "@/lib/reports/proforma-8"

export { amt, dateTime, dmy }

export const P8_TITLE = "Short Term Loan Ledger (Proforma 8)"

export type Proforma8Data = {
  from: string
  to: string
  /** Scheme of the run ("Short Term Loan / Jewel Loan", or a scheme) */
  schemeName: string
  /** The member whose loans were asked for (blank/null = every member) */
  membershipNo?: string | null
  societyName?: string
  generatedBy?: string
  generatedOn?: Date
  loans: P8Loan[]
  summary: P8Summary
}

export const P8_PAGE = { widthMm: 297, heightMm: 210, marginTopMm: 9, marginBottomMm: 7, marginXMm: 14 } as const
export const P8_CONTENT_MM = P8_PAGE.widthMm - 2 * P8_PAGE.marginXMm
const SAFETY_MM = 1.5
const GAP_MM = 1.5

// ── Labels and headings (shared with the Excel workbook) ─────────────────────

export const P8_LABELS = {
  mNo: "M.No.:",
  loanNo: "Loan No.:",
  name: "Name:",
  sanctioned: "Loan Amount sanctioned:",
  photo: "PHOTO",
  share: "Share Capital:",
  maxBorrowing: "Maximum Borrowing Power on date of sanction:",
  category: "Borrower Category:",
  sanctionDate: "Date of Sanction:",
  rate: "Rate of Interest (%):",
  crop: "Crop (in case of crop loan):",
  dueDate: "Due Date for Repayment:",
  depositTitle: "Deposit particulars (For Loan against Deposit):",
  depType: "Type of Deposit:",
  depAmount: "Amount:",
  depDue: "Due Date of Deposit:",
  dpnNo: "DPN No.:",
  dpnDate: "Date:",
  dpnAmount: "Amount:",
  produceTitle: "For Produce Pledge:",
  goldTitle: "For Gold Loans:",
  goldSafe: "Gold Deposited in safe on",
  goldVerified: "JEWELGOLDS VERIFIED BY",
  secretary: "Secretary (Joint Custodians)",
  president: "President",
  itemsTitle: "Details of Gold Jewels pledged",
  verifiedTitle: "JEWELGOLDS VERIFIED BY",
  totalItems: "Total Items",
  gsrEntry: "No. and Date of Entry in Gold Stock Register",
  gsrBags: "No. of bags as per Gold Stock Register",
  receivedBack: "Received back the gold in good condition",
  signIssue: "Signature of the Borrower (To be obtained at the time of issue of loan)",
  signDate: "Signature of the borrower with date",
  cropTitle: "Particulars of Loan Disbursed (in case of crop loans):",
} as const
export const P8_SIGNATURE_LINE = ["Signature", "Principal Borrower", "Surety"] as const
export const P8_PRODUCE_GROUPS = ["Produce Pledged", "Released*", "Stocks on Hand"] as const
export const P8_PRODUCE_SUB = ["No. of Bags", "Weight (Kg.)", "Value (Rs. P.)"] as const
export const P8_CROP_HEADS = ["Cash", "Seed", "Fertiliser", "Micro nutrients", "Insurance", "Other", "Total"] as const
export const P8_LEDGER_NUMBERS = ["1", "2", "3", "4", "5", "6", "", "7", "8", "9", "10"] as const
export const P8_NIL = "No transaction in this period."
export const P8_NONE = "No Short Term or Jewel loan has a balance, a transaction or interest due in this period."
export const P8_SUMMARY_TITLE = "Summary of loans"

// ── Formatting ───────────────────────────────────────────────────────────────

const a = (v: number | null | undefined) => (v === null || v === undefined ? "" : esc(amt(v)))
const t = (v: unknown) => esc(String(v ?? ""))
const d = (iso: string | null | undefined) => (iso ? esc(dmy(iso)) : "")
/** Weights: grams / kg with up to three decimals, as recorded ("42.5"). */
export const wt = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? "" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 })
/** Rate of interest: two decimals ("9.75"). */
export const rate = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "" : Number(v).toFixed(2))

const cols = (w: readonly number[]) => `<colgroup>${w.map((x) => `<col style="width:${x}%">`).join("")}</colgroup>`
const KV = [26, 24, 22, 28]
const PRODUCE = [7, 11, 8, 8.5, 7.5, 7.5, 8.5, 7.5, 7.5, 8.5, 9, 9.5]
const ITEMS = [24, 54, 22]
const WEIGHTS = [19, 21, 22, 22, 16]
const VERIFIED = [27, 46, 27]
const CROP = [6, 19, 7, 7, 8.5, 8.5, 8.5, 9, 8.5, 8.5, 9.5]
const LEDGER_UNITS = [16, 16, 16, 16, 16, 10, 16, 14, 14, 14, 16]
const LEDGER = LEDGER_UNITS.map((u) => (u * 100) / LEDGER_UNITS.reduce((x, y) => x + y, 0))
const SUMMARY = [8, 15, 12, 9.5, 9, 9, 9.5, 8, 8, 4, 4, 4]

// ── Sections of a loan ───────────────────────────────────────────────────────

/** A block is never split; a table splits between rows and repeats its title and headings. */
export type P8Section =
  | { kind: "block"; label: string; newPage: boolean; html: string; estMm: number }
  | { kind: "table"; label: string; newPage: boolean; title: string; open: string; rows: string[]; keepWithPrevious: number[]; estHeadMm: number }

const kvRow = (l1: string, v1: string, l2: string, v2: string, r1 = false, r2 = false) =>
  `<tr><th>${esc(l1)}</th><td${r1 ? ' class="r"' : ""}>${v1}</td><th>${esc(l2)}</th><td${r2 ? ' class="r"' : ""}>${v2}</td></tr>`

function particularsHtml(l: P8Loan): string {
  const p = l.particulars
  const L = P8_LABELS
  const photo = p.photoDataUrl ? `<img class="photo" src="${esc(p.photoDataUrl)}" alt="Photo">` : "(Affix Photo)"
  return `<table class="kv">${cols(KV)}<tbody>
${kvRow(L.mNo, t(p.membershipNo), L.loanNo, t(p.loanNo), true, true)}
${kvRow(L.name, t(p.name), L.sanctioned, a(p.sanctionedAmount), false, true)}
${kvRow(L.photo, photo, L.share, a(p.shareCapital), false, true)}
${kvRow(L.maxBorrowing, a(p.maxBorrowingPower), L.category, t(p.borrowerCategory), true)}
${kvRow(L.sanctionDate, d(p.sanctionDate), L.rate, rate(p.interestRate), false, true)}
${kvRow(L.crop, t(p.crop), L.dueDate, d(p.dueDate))}
</tbody></table>`
}

function depositHtml(l: P8Loan): string {
  const L = P8_LABELS
  const deps = l.deposits.length ? l.deposits : [null]
  const rows = deps.flatMap((x) => [
    kvRow(L.depType, x ? t([depositTypeLabel(x.type), x.accountNo ? `(${x.accountNo})` : ""].filter(Boolean).join(" ")) : "", L.depAmount, x ? a(x.amount) : "", false, true),
    kvRow(L.depDue, x ? d(x.maturityDate) : "", L.rate, x ? rate(x.interestRate) : "", false, true),
  ])
  // DPN is not recorded by the application: printed empty, as on the reference
  rows.push(kvRow(L.dpnNo, "", L.dpnDate, ""), `<tr><th>${esc(L.dpnAmount)}</th><td></td><td class="nb"></td><td class="nb"></td></tr>`)
  return `<div class="lbl">${esc(L.depositTitle)}</div><table class="kv">${cols(KV)}<tbody>${rows.join("")}</tbody></table>`
}

const signatureHtml = `<div class="sig">${P8_SIGNATURE_LINE.map((s) => `<span>${esc(s)}</span>`).join("")}</div>`

const PRODUCE_OPEN = `<table class="grid">${cols(PRODUCE)}<thead>
<tr><th rowspan="2">Date</th>${P8_PRODUCE_GROUPS.map((g) => `<th colspan="3">${esc(g)}</th>`).join("")}<th rowspan="2">Signature of Borrower</th><th rowspan="2">Initials of authorised person/s</th></tr>
<tr>${[0, 1, 2].map(() => P8_PRODUCE_SUB.map((s) => `<th>${esc(s)}</th>`).join("")).join("")}</tr>
<tr class="num">${PRODUCE.map((_, i) => `<th>${i + 1}</th>`).join("")}</tr>
</thead><tbody>`
const blankRow = (n: number) => `<tr class="blank">${"<td></td>".repeat(n)}</tr>`
// Produce pledges are not recorded: the totals are zero (bags | weight | value, kept apart)
const PRODUCE_TOTAL = `<tr class="tot"><td>Total</td>${[0, 1, 2].map(() => `<td class="r">0</td><td class="r">0</td><td class="r">0.00</td>`).join("")}<td></td><td></td></tr>`

function goldBoxHtml(l: P8Loan): string {
  const L = P8_LABELS
  const g = l.gold
  const appraisers = g ? [...new Set(g.verifiedBy.map((v) => v.name))] : []
  return `<div class="lbl">${esc(L.goldTitle)}</div><table class="kv">${cols(KV)}<tbody>
${kvRow(L.goldSafe, d(g?.lodged), L.goldVerified, appraisers.length ? t(`Appraiser - ${appraisers.join(", ")}`) : "")}
${kvRow(L.secretary, "", L.president, "")}
</tbody></table>`
}

const ITEMS_OPEN = `<table class="grid narrow" style="width:30%">${cols(ITEMS)}<thead><tr><th>Sl. No.</th><th>Particulars</th><th>Nos.</th></tr></thead><tbody>`
function itemRows(l: P8Loan): string[] {
  const lines = l.gold?.lines ?? []
  if (!lines.length) return [blankRow(3), blankRow(3)]
  return lines.map((x) => `<tr><td class="r">${x.sno}</td><td>${t(x.particulars)}</td><td class="r">${x.nos}</td></tr>`)
}

function weightsHtml(l: P8Loan): string {
  const g = l.gold
  const row = g
    ? `<tr><td class="r">${wt(g.gross)}</td><td class="r">${wt(g.net)}</td><td class="r">${a(g.value)}</td><td class="r">${a(g.loanAmount)}</td><td class="r">${rate(g.rate)}</td></tr>`
    : blankRow(5)
  return `<table class="grid narrow" style="width:34%">${cols(WEIGHTS)}<thead>
<tr><th rowspan="2">Gross Weight gms</th><th rowspan="2">Net Weight gms</th><th rowspan="2">Value Rs.</th><th colspan="2">Amount of Loan</th></tr>
<tr><th>Rs.</th><th>% p.a.</th></tr></thead><tbody>${row}</tbody></table>`
}

const VERIFIED_OPEN = `<table class="grid narrow" style="width:30%">${cols(VERIFIED)}<thead><tr><th>Date</th><th>Name</th><th>Signature</th></tr></thead><tbody>`
function verifiedRows(l: P8Loan): string[] {
  const v = l.gold?.verifiedBy ?? []
  if (!v.length) return [blankRow(3)]
  return v.map((x) => `<tr><td>${d(x.date)}</td><td>${t(`${x.name} (Appraiser)`)}</td><td></td></tr>`)
}

/** "000318 1/2, 000318 2/2 (Packet P12, P13) / 12-11-2026" */
export function gsrEntryText(l: P8Loan): string {
  const g = l.gold
  if (!g) return ""
  const packets = g.packets.filter(Boolean)
  return `${g.marks.join(", ")}${packets.length ? ` (Packet ${packets.join(", ")})` : ""}${g.lodged ? ` / ${dmy(g.lodged)}` : ""}`
}

function gsrHtml(l: P8Loan): string {
  const L = P8_LABELS
  const g = l.gold
  return `<table class="kv">${cols(KV)}<tbody>
${kvRow(L.totalItems, g ? String(g.totalItems) : "", L.gsrEntry, t(gsrEntryText(l)))}
${kvRow(L.gsrBags, g ? String(g.bags) : "", L.receivedBack, g?.released ? t(`Released on ${dmy(g.released)}`) : "")}
${kvRow(L.signIssue, "", L.signDate, "")}
</tbody></table>`
}

const CROP_OPEN = `<table class="grid">${cols(CROP)}<thead>
<tr><th rowspan="2">S. No.</th><th rowspan="2">Name of the crop</th><th colspan="2">Extent of land</th>${P8_CROP_HEADS.map((h) => `<th rowspan="2">${esc(h)}</th>`).join("")}</tr>
<tr><th>Acre</th><th>Cent</th></tr>
<tr class="num">${CROP.map((_, i) => `<th>${i + 1}</th>`).join("")}</tr>
</thead><tbody>`
// The crop disbursement split is not recorded: the totals are zero
const CROP_TOTAL = `<tr class="tot"><td class="r">Total</td><td></td><td></td><td></td>${P8_CROP_HEADS.map(() => `<td class="r">0.00</td>`).join("")}</tr>`

const LEDGER_OPEN = `<table class="grid">${cols(LEDGER)}<thead>
<tr><th rowspan="2">Date</th><th rowspan="2">Particulars</th><th rowspan="2">Debit</th><th rowspan="2">Credit</th><th rowspan="2">Balance</th><th rowspan="2">No. of days</th><th rowspan="2">Initials</th><th rowspan="2">Products</th><th colspan="2">Interest</th><th rowspan="2">Initials</th></tr>
<tr><th>Due</th><th>Recd</th></tr>
<tr class="num">${P8_LEDGER_NUMBERS.map((n) => `<th>${n}</th>`).join("")}</tr>
</thead><tbody>`

export function ledgerRowsHtml(l: P8Loan): string[] {
  const L = l.ledger
  const rows = L.rows.length
    ? L.rows.map(
        (r) =>
          `<tr${r.kind === "OPENING" ? ' class="open"' : ""}><td>${d(r.date)}</td><td>${t(r.particulars)}</td><td class="r">${a(r.debit)}</td><td class="r">${a(r.credit)}</td><td class="r">${a(r.balance)}</td><td class="r">${r.days ?? ""}</td><td>${t(r.initials)}</td><td class="r">${a(r.products)}</td><td class="r">${a(r.interestDue)}</td><td class="r">${a(r.interestRecd)}</td><td>${t(r.interestInitials)}</td></tr>`
      )
    : [`<tr class="nil"><td></td><td colspan="10">${esc(P8_NIL)}</td></tr>`]
  const T = L.totals
  rows.push(
    `<tr class="tot"><td></td><td>Total</td><td class="r">${a(T.debit)}</td><td class="r">${a(T.credit)}</td><td></td><td></td><td></td><td class="r">${a(T.products)}</td><td class="r">${a(T.interestDue)}</td><td class="r">${a(T.interestRecd)}</td><td></td></tr>`
  )
  return rows
}

const SUMMARY_OPEN = `<table class="grid">${cols(SUMMARY)}<thead><tr><th>Loan No.</th><th>Name of Borrower</th><th>Scheme</th><th>Opening Balance</th><th>Debit</th><th>Credit</th><th>Closing Balance</th><th>Interest Due</th><th>Interest Recd</th><th>Gold Bags</th><th>Gold Items</th><th>Net Weight gms</th></tr></thead><tbody>`
export function summaryRowsHtml(dd: Proforma8Data): string[] {
  const rows = dd.loans.map(
    (l) =>
      `<tr><td>${t(l.loanNo)}</td><td>${t(l.particulars.name)}</td><td>${t(l.schemeName)}</td><td class="r">${a(l.ledger.opening)}</td><td class="r">${a(l.ledger.totals.debit)}</td><td class="r">${a(l.ledger.totals.credit)}</td><td class="r">${a(l.ledger.closing)}</td><td class="r">${a(l.ledger.totals.interestDue)}</td><td class="r">${a(l.ledger.totals.interestRecd)}</td><td class="r">${l.gold ? l.gold.bags : ""}</td><td class="r">${l.gold ? l.gold.totalItems : ""}</td><td class="r">${l.gold ? wt(l.gold.net) : ""}</td></tr>`
  )
  const s = dd.summary
  rows.push(
    `<tr class="tot"><td colspan="3">Grand Total (${s.loans} loans)</td><td class="r">${a(s.opening)}</td><td class="r">${a(s.debit)}</td><td class="r">${a(s.credit)}</td><td class="r">${a(s.closing)}</td><td class="r">${a(s.interestDue)}</td><td class="r">${a(s.interestRecd)}</td><td class="r">${s.goldBags}</td><td class="r">${s.goldItems}</td><td class="r">${wt(s.goldNet)}</td></tr>`
  )
  return rows
}

/** Every section of the document, in order. */
export function proforma8Sections(dd: Proforma8Data): P8Section[] {
  const out: P8Section[] = []
  for (const l of dd.loans) {
    const label = l.schemeName
    const block = (html: string, estMm: number, newPage = false): P8Section => ({ kind: "block", label, newPage, html, estMm })
    const table = (title: string, open: string, rows: string[], estHeadMm: number, keepLast: boolean, newPage = false): P8Section => ({
      kind: "table", label, newPage, title, open, rows, keepWithPrevious: keepLast ? [rows.length - 1] : [], estHeadMm,
    })
    out.push(
      block(particularsHtml(l), 26 + (l.particulars.photoDataUrl ? 15 : 0), true),
      block(depositHtml(l), 22 + 8.5 * Math.max(0, l.deposits.length - 1)),
      block(signatureHtml, 3.5),
      table(P8_LABELS.produceTitle, PRODUCE_OPEN, [blankRow(12), blankRow(12), PRODUCE_TOTAL], 13.5, true),
      block(goldBoxHtml(l), 13),
      table(P8_LABELS.itemsTitle, ITEMS_OPEN, itemRows(l), 5, false),
      block(weightsHtml(l), 13),
      table(P8_LABELS.verifiedTitle, VERIFIED_OPEN, verifiedRows(l), 5, false),
      block(gsrHtml(l), 15),
      table(P8_LABELS.cropTitle, CROP_OPEN, [blankRow(11), blankRow(11), CROP_TOTAL], 13.5, true, true),
      table("", LEDGER_OPEN, ledgerRowsHtml(l), 13.5, true),
    )
  }
  if (!dd.loans.length) out.push({ kind: "block", label: dd.schemeName, newPage: true, html: `<p class="nodata">${esc(P8_NONE)}</p>`, estMm: 8 })
  if (dd.loans.length > 1) {
    const rows = summaryRowsHtml(dd)
    out.push({ kind: "table", label: dd.schemeName, newPage: true, title: `${P8_SUMMARY_TITLE}:`, open: SUMMARY_OPEN, rows, keepWithPrevious: [rows.length - 1], estHeadMm: 14 })
  }
  return out
}

// ── Page parts ───────────────────────────────────────────────────────────────

function headerHtml(dd: Proforma8Data, schemeName: string): string {
  return `<header class="pg-head">
  <div class="band">
    <div class="logo-cell">${reportLogoImgHtml()}</div>
    <div class="titles">${dd.societyName ? `<div class="society">${esc(dd.societyName)}</div>` : ""}<div class="rep">${esc(P8_TITLE)}</div></div>
    <div></div>
  </div>
  <div class="meta1">From Date : ${esc(dmy(dd.from))}</div>
  <div class="meta2"><div class="tl">Scheme :</div><div class="tn">${esc(schemeName)}</div><div class="to">To : ${esc(dmy(dd.to))}</div></div>
</header>`
}
const endHtml = (on: string, by: string) => `<div class="gen"><div>Generated On : ${esc(on)}</div><div>Generated By : ${esc(by || "-")}</div></div>`
const footerHtml = (page: number, pages: number) => `<footer class="pg-foot">Page ${page} of ${pages}</footer>`
const titleHtml = (title: string, contd: boolean) => (title ? `<div class="st">${esc(title)}${contd ? ` <i>(contd.)</i>` : ""}</div>` : "")

const STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: Calibri, Carlito, Arial, Helvetica, sans-serif; font-size: 8pt; color: #000; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: ${P8_PAGE.widthMm}mm; height: ${P8_PAGE.heightMm}mm;
           padding: ${P8_PAGE.marginTopMm}mm ${P8_PAGE.marginXMm}mm ${P8_PAGE.marginBottomMm}mm;
           display: flex; flex-direction: column; overflow: hidden; background: #fff;
           break-after: page; page-break-after: always; break-inside: avoid; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .pg-head { flex: none; margin-bottom: 1.5mm; }
  .pg-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
  .pg-foot { flex: none; padding-top: 1.5mm; text-align: center; font-size: 8.5pt; }
  @media screen {
    body { background: #e5e7eb; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
  }
  @media print { body { background: #fff; padding: 0; } .sheet { margin: 0; box-shadow: none; } }

  .band { display: grid; grid-template-columns: 22mm minmax(0, 1fr) 22mm; align-items: start; }
  .logo-cell { display: flex; justify-content: flex-start; }
  .logo-cell img { filter: none !important; max-height: 11mm; width: auto !important; }
  .titles { text-align: center; padding-top: 2mm; }
  .society { font-size: 11.5pt; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
  .rep { font-size: 9.5pt; font-weight: 700; margin-top: 2mm; }
  .meta1 { text-align: right; margin-top: 1mm; font-size: 8.5pt; }
  .meta2 { display: grid; grid-template-columns: 1fr auto 1fr; align-items: baseline; font-size: 8.5pt; }
  .meta2 .tl, .meta2 .tn { font-weight: 700; }
  .meta2 .tn { text-align: center; }
  .meta2 .to { text-align: right; }

  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  tr { break-inside: avoid; }
  th, td { border: 0.75pt solid #808080; padding: 0.25mm 0.8mm; line-height: 1.2; vertical-align: top; overflow-wrap: anywhere; text-align: left; font-weight: 400; }
  td.r { text-align: right; }
  td.nb { border: none; }
  .kv th { font-weight: 700; }
  .kv .photo { display: block; max-height: 18mm; max-width: 16mm; object-fit: contain; }
  .grid thead th { font-weight: 700; text-align: center; vertical-align: middle; }
  .grid td.r { white-space: nowrap; }
  .grid tr.blank td { height: 3.8mm; }
  .grid tr.tot td { font-weight: 700; }
  .grid tr.open td, .grid tr.nil td { font-style: italic; }
  .lbl, .st { font-weight: 700; margin: 0 0 0.8mm; }
  .st i { font-weight: 400; }
  .sig { display: flex; gap: 0; }
  .sig span { width: 16%; }
  .gap { height: ${GAP_MM}mm; }
  .nodata { margin: 6mm 0 0; font-style: italic; }
  .gen { text-align: right; margin-top: 5mm; line-height: 1.35; font-size: 8.5pt; }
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

/** Heights (mm) that decide the page breaks. */
export type Proforma8Layout = {
  bodyMm: number
  endMm: number
  /** Per section: a block's height, or a table's title, headings (with borders) and rows */
  sections: Array<{ mm: number; titleMm: number; headMm: number; rowMm: number[] }>
}

export type P8Segment = { section: number; rows: number[]; contd: boolean }
export type P8Page = { label: string; segments: P8Segment[]; end: boolean }

const PT_MM = 25.4 / 72

/** Rough heights, used only when no measured layout is given (e.g. outside a browser). */
export function estimateProforma8Layout(dd: Proforma8Data): Proforma8Layout {
  const line = 8 * PT_MM * 1.2 + 0.6
  return {
    bodyMm: P8_PAGE.heightMm - P8_PAGE.marginTopMm - P8_PAGE.marginBottomMm - (dd.societyName ? 23 : 18) - 5,
    endMm: 13,
    sections: proforma8Sections(dd).map((s) =>
      s.kind === "block"
        ? { mm: s.estMm, titleMm: 0, headMm: 0, rowMm: [] }
        : { mm: 0, titleMm: s.title ? 4.3 : 0, headMm: s.estHeadMm, rowMm: s.rows.map((r) => (r.includes('class="blank"') ? 3.8 : line + 0.2)) }
    ),
  }
}

/**
 * Splits the sections into pages. A section marked newPage starts a page; any other follows on
 * the page when it fits (a table: its title, headings and first row). Table rows carried to a
 * new page get the title "(contd.)" and the headings again. A row in keepWithPrevious (a Total)
 * never starts a page: the row before it goes along. Generated On / By follows the last section,
 * or goes on a page of its own.
 */
export function paginateProforma8(sections: P8Section[], layout: Proforma8Layout): P8Page[] {
  const room = Math.max(50, layout.bodyMm - SAFETY_MM)
  const pages: P8Page[] = []
  let used = 0
  const page = () => pages[pages.length - 1]
  const open = (label: string) => {
    pages.push({ label, segments: [], end: false })
    used = 0
  }
  sections.forEach((s, si) => {
    const L = layout.sections[si] ?? { mm: 10, titleMm: 4, headMm: 10, rowMm: [] }
    const gap = () => (page()?.segments.length ? GAP_MM : 0)
    if (s.kind === "block") {
      if (!page() || s.newPage || used + gap() + L.mm > room) open(s.label)
      used += gap() + L.mm
      page().segments.push({ section: si, rows: [], contd: false })
      return
    }
    const h = (i: number) => L.rowMm[i] ?? 4.6
    const keep = new Set(s.keepWithPrevious)
    const head = L.titleMm + L.headMm
    const first = head + (s.rows.length ? h(0) : 0) + (s.rows.length > 1 && keep.has(1) ? h(1) : 0)
    if (!page() || s.newPage || used + gap() + first > room) open(s.label)
    used += gap() + head
    let seg: P8Segment = { section: si, rows: [], contd: false }
    page().segments.push(seg)
    s.rows.forEach((_, i) => {
      if (used + h(i) > room && seg.rows.length) {
        let carry: number[] = []
        let contd = true
        if (keep.has(i)) {
          if (seg.rows.length > 1) carry = [seg.rows.pop()!]
          else if (page().segments.length > 1) {
            // the table's only row so far goes along: the whole table starts on the new page
            carry = [seg.rows.pop()!]
            page().segments.pop()
            contd = seg.contd
          }
        }
        open(s.label)
        seg = { section: si, rows: carry, contd }
        page().segments.push(seg)
        used = head + carry.reduce((x, k) => x + h(k), 0)
      }
      seg.rows.push(i)
      used += h(i)
    })
  })
  if (!pages.length || used + layout.endMm > room) open(page()?.label ?? "")
  page().end = true
  return pages
}

function segmentHtml(s: P8Section, seg: P8Segment): string {
  if (s.kind === "block") return s.html
  return `${titleHtml(s.title, seg.contd)}${s.open}${seg.rows.map((i) => s.rows[i]).join("")}</tbody></table>`
}

// ── Documents ────────────────────────────────────────────────────────────────

export function proforma8FileTitle(dd: Pick<Proforma8Data, "from" | "to" | "loans" | "membershipNo">): string {
  const member = dd.membershipNo ? `-Member-${String(dd.membershipNo).replace(/[^A-Za-z0-9-]/g, "-")}` : ""
  const loan = dd.loans.length === 1 ? `-Loan-${dd.loans[0].loanNo}` : member
  return `Proforma-8-Short-Term-Loan-Ledger${loan}-${dmy(dd.from)}-to-${dmy(dd.to)}`
}

export function buildProforma8Html(dd: Proforma8Data, layout: Proforma8Layout = estimateProforma8Layout(dd)): string {
  const on = dateTime(dd.generatedOn ?? new Date())
  const by = String(dd.generatedBy ?? "").trim()
  const sections = proforma8Sections(dd)
  const pages = paginateProforma8(sections, layout)
  const sheets = pages.map((p, i) => {
    const body = p.segments.map((seg, k) => (k ? `<div class="gap"></div>` : "") + segmentHtml(sections[seg.section], seg)).join("\n")
    return `<section class="sheet">
${headerHtml(dd, p.label)}
<main class="pg-body">
${body}
${p.end ? endHtml(on, by) : ""}
</main>
${footerHtml(i + 1, pages.length)}
</section>`
  })
  return documentHtml(P8_TITLE, sheets.join("\n"))
}

/** Unpaginated copy used only to measure heights in the browser (sections marked data-s). */
export function buildProforma8MeasureHtml(dd: Proforma8Data): string {
  const sections = proforma8Sections(dd)
  const longest = sections.reduce((x, s) => (s.label.length > x.length ? s.label : x), dd.schemeName)
  const body = sections
    .map((s, si) =>
      s.kind === "block"
        ? `<div class="m-s" data-s="${si}" style="display:flow-root">${s.html}</div>`
        : `<div class="m-s" data-s="${si}" style="display:flow-root"><div class="m-t" style="display:flow-root">${titleHtml(s.title, true)}</div>${s.open}${s.rows.join("")}</tbody></table></div>`
    )
    .join("\n")
  return documentHtml(
    "Proforma 8 (measure)",
    `<section class="sheet" id="m-page">${headerHtml(dd, longest)}<main class="pg-body"></main>${footerHtml(1, 1)}</section>
<div class="m-flow" style="width:${P8_CONTENT_MM}mm">
${body}
<div id="m-end" style="display:flow-root">${endHtml("00-00-0000 00:00:00", "-")}</div>
</div>`
  ).replace("<body>", '<body style="padding:0;background:#fff">')
}
