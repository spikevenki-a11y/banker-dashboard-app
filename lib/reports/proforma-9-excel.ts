/**
 * MT / LT Disbursement cum Loan Ledger (Proforma 9) as an Excel workbook (SpreadsheetML 2003,
 * .xls — as the other Proforma reports), laid out like the bank's reference workbook on columns
 * A … K (widths 16, 16, 16, 16, 16, 10, 16, 14, 14, 14, 16):
 *
 *   rows 1–4: society (B:K), title (B:K), "From Date : …" (K), "Scheme :" (A), scheme (F),
 *   "To : …" (K) — repeated on every printed page;
 *   per loan: particulars (label A:B | value C:D | label E:F | value G:K), the box Loan amount
 *   sanctioned … Benefiting area (A … E), the box Disbursement Voucher No. / Resolution /
 *   D.C.C.B. Loan No., the land particulars and Remarks, "Ledger:", the ledger headings (Interest
 *   I:J over Due | Recd, numbered 1 … 10), the ledger rows and Total; a page break between loans;
 *   with more than one loan, the summary of loans and its grand total;
 *   Generated On / By (K).
 *
 * Amounts are numbers (Indian grouping, two decimals, through the cell format); dates are Excel
 * dates (dd-mm-yyyy); No. of days are whole numbers. A4 landscape, one page wide, "Page x of y".
 */
import { P9_HEADINGS, P9_LABELS, P9_NIL, P9_NONE, P9_NUMBERS, P9_SUMMARY_TITLE, P9_TITLE, dateTime, dmy, type Proforma9Data } from "@/lib/print/proforma-9"
import type { P9Ledger } from "./proforma-9"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#808080"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="kL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="kV">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="kR">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="kA">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="num">${FONT_B}<Alignment ss:Horizontal="Center"/>${BORDERS}</Style>
<Style ss:ID="cell">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="days">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="0"/></Style>
<Style ss:ID="nil"><Font ss:FontName="Calibri" ss:Size="11" ss:Italic="1"/><Alignment ss:Horizontal="Left"/>${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totA">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string, extra = "") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string | null | undefined) =>
  iso ? `<Cell ss:StyleID="date"><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : `<Cell ss:StyleID="date"/>`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const down = (n: number) => ` ss:MergeDown="${n}"`
const at = (col: number) => ` ss:Index="${col}"`
const blanks = (n: number, style = "cell") => Array.from({ length: n }, () => str("", style)).join("")

const WIDTHS = [16, 16, 16, 16, 16, 10, 16, 14, 14, 14, 16]

function loanRows(l: P9Ledger, schemeRow: boolean): string[] {
  const p = l.particulars
  const L = P9_LABELS
  const pair = (l1: string, v1: string, l2: string, v2: string, s1 = "kV", s2 = "kV") =>
    `<Row>${str(l1, "kL", across(1))}${v1.startsWith("<Cell") ? v1 : str(v1, s1, across(1))}${str(l2, "kL", across(1))}${v2.startsWith("<Cell") ? v2 : str(v2, s2, across(4))}</Row>`
  const rows: string[] = []
  if (schemeRow) rows.push(`<Row>${str("Scheme :", "lbl")}${str(l.schemeName, "sch", at(6))}</Row>`)
  rows.push(
    pair(L.loanNo, p.loanNo, L.membershipNo, p.membershipNo, "kR", "kR"),
    pair(L.name, p.borrowerName, L.address, p.address),
    pair(L.village, p.village, L.maxBorrowing, num(p.maxBorrowingPower, "kA", across(4))),
    `<Row/>`,
    `<Row ss:Height="45">${L.box1.map((h) => str(h, "hdr")).join("")}</Row>`,
    `<Row>${num(p.sanctionedAmount, "amt")}${str(p.purpose, "cell")}${num(p.costOfInvestment, "amt")}${num(p.loanAmount, "amt")}${str(p.benefitingArea, "cell")}</Row>`,
    `<Row>${blanks(5)}</Row>`,
    `<Row/>`,
    `<Row ss:Height="18">${blanks(5)}</Row>`,
    `<Row ss:Height="30">${str(L.voucher, "cell")}${str(p.disbursementVoucherNo, "cell")}${blanks(3)}</Row>`,
    `<Row ss:Height="30">${str(L.resolution, "cell")}${str(p.resolution, "cell")}${blanks(3)}</Row>`,
    `<Row ss:Height="30">${str(L.dccb, "cell")}${str(p.dccbLoanNo, "cell")}${blanks(3)}</Row>`,
    `<Row/>`,
    pair(L.landVillage, p.landVillage, L.holding, p.totalHolding),
    pair(L.wet, p.wet, L.dry, p.dry),
    pair(L.value, num(p.propertyValue, "kA", across(1)), L.assignee, p.assignee),
    pair(L.deed, p.mortgageDeed, L.extent, p.extentMortgaged),
    `<Row>${str(L.remarks, "kL", across(1))}${str(p.remarks, "kV", across(1))}</Row>`,
    `<Row/>`,
    `<Row>${str(L.ledger, "lbl")}</Row>`,
    `<Row ss:Height="18">${P9_HEADINGS.slice(0, 8).map((h) => str(h, "hdr", down(1))).join("")}${str("Interest", "hdr", across(1))}${str("Initials", "hdr", down(1))}</Row>`,
    `<Row ss:Height="18">${str(P9_HEADINGS[8], "hdr", at(9))}${str(P9_HEADINGS[9], "hdr")}</Row>`,
    `<Row>${P9_NUMBERS.map((n) => (n ? num(Number(n), "num") : str("", "num"))).join("")}</Row>`
  )
  if (!l.rows.length) rows.push(`<Row>${str("", "cell")}${str(P9_NIL, "nil", across(9))}</Row>`)
  for (const r of l.rows) {
    rows.push(
      `<Row>${date(r.date)}${str(r.particulars, "cell")}${num(r.debit, "amt")}${num(r.credit, "amt")}${num(r.balance, "amt")}${num(r.days, "days")}${str(r.initials, "cell")}${num(r.products, "amt")}${num(r.interestDue, "amt")}${num(r.interestRecd, "amt")}${str(r.interestInitials, "cell")}</Row>`
    )
  }
  const T = l.totals
  rows.push(
    `<Row>${str("", "cell")}${str("Total", "totL")}${num(T.debit, "totA")}${num(T.credit, "totA")}${blanks(3)}${num(T.products, "totA")}${num(T.interestDue, "totA")}${num(T.interestRecd, "totA")}${str("", "cell")}</Row>`
  )
  return rows
}

/** The whole workbook as an XML string. */
export function buildProforma9Workbook(d: Proforma9Data): string {
  const single = d.ledgers.length === 1
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(9))}</Row>`,
    `<Row ss:Height="22">${str(P9_TITLE, "title", at(2) + across(9))}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", at(11))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(single ? d.ledgers[0].schemeName : d.schemeName, "sch", at(6))}${str(`To : ${dmy(d.to)}`, "right", at(11))}</Row>`,
  ]
  const breaks: number[] = []
  if (!d.ledgers.length) rows.push(`<Row/>`, `<Row>${str(P9_NONE, "cell", across(10))}</Row>`)
  d.ledgers.forEach((l, i) => {
    if (i > 0) breaks.push(rows.length)
    rows.push(`<Row/>`, ...loanRows(l, !single))
  })
  if (d.ledgers.length > 1) {
    breaks.push(rows.length)
    const s = d.summary
    const open = d.ledgers.reduce((x, l) => x + Math.round(l.opening * 100), 0) / 100
    const close = d.ledgers.reduce((x, l) => x + Math.round(l.closing * 100), 0) / 100
    rows.push(
      `<Row/>`,
      `<Row>${str(`${P9_SUMMARY_TITLE}:`, "lbl")}</Row>`,
      `<Row ss:Height="30">${["Loan No.", "Name of Borrower", "Scheme", "Opening Balance", "Debit", "Credit", "Closing Balance", "Interest Due", "Interest Recd"].map((h) => str(h, "hdr")).join("")}</Row>`,
      ...d.ledgers.map(
        (l) =>
          `<Row>${str(l.loanNo, "kR")}${str(l.particulars.borrowerName, "cell")}${str(l.schemeName, "cell")}${num(l.opening, "amt")}${num(l.totals.debit, "amt")}${num(l.totals.credit, "amt")}${num(l.closing, "amt")}${num(l.totals.interestDue, "amt")}${num(l.totals.interestRecd, "amt")}</Row>`
      ),
      `<Row>${str(`Grand Total (${s.loans} loans)`, "totL", across(2))}${num(open, "totA")}${num(s.debit, "totA")}${num(s.credit, "totA")}${num(close, "totA")}${num(s.interestDue, "totA")}${num(s.interestRecd, "totA")}</Row>`
    )
  }
  rows.push(
    `<Row/>`,
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(11))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(11))}</Row>`
  )

  const name = "Proforma 9"
  const pageBreaks = breaks.length
    ? `<PageBreaks xmlns="urn:schemas-microsoft-com:office:excel"><RowBreaks>${breaks.map((r) => `<RowBreak><Row>${r}</Row></RowBreak>`).join("")}</RowBreaks></PageBreaks>`
    : ""
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R4"/></Names>
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${Math.round(w * 6 + 5)}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Header x:Margin="0.5" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.5" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.75" x:Right="0.75" x:Top="1" x:Bottom="1" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
${pageBreaks}
</WorksheetOptions>
</Worksheet>
</Workbook>`
}
