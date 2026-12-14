/**
 * Deposit Ledger (Proforma 4) as an Excel workbook (SpreadsheetML 2003, .xls — the same approach
 * as the other Proforma reports), laid out cell for cell like the bank's reference workbook on
 * its seven columns A … G:
 *
 *   rows 1–4: society (B:G), title (B:G), "From Date : …" (G), "Scheme :" (A), scheme (D),
 *   "To : …" (G) — repeated on every printed page, as in the reference
 *   particulars: label A | value B | label C | value D:G
 *   PARTICULARS OF LIEN (A … D), the nominee box (label A:C | value D:G)
 *   DATE | PARTICULARS/ Instalment | AMOUNT DEPOSITED / WITHDRAWN | BALANCE | Initials (A … F)
 *   INTEREST PAYMENT / ACCRUAL (A … G), the totals, the receipt line, Generated On / By
 *
 * Amounts are numbers (Indian grouping, two decimals, through the cell format); dates are
 * Excel dates (dd-mm-yyyy); account and loan numbers are text. A4 landscape, one page wide,
 * "Page x of y".
 */
import {
  INTEREST_HEADINGS,
  LIEN_HEADINGS,
  P4_COLS,
  p4Title,
  RECEIPT_LABEL,
  dateTime,
  dmy,
  summaryItems,
  type Proforma4Data,
} from "@/lib/print/proforma-4"
import { nomineeRows, particularsRows, type P4BoxValue } from "./proforma-4"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const WIDTHS = P4_COLS.map((w) => Math.round(w * 5.6 + 5))
const LAST = WIDTHS.length - 1 // G

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#808080"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`
const DATE_FMT = `<NumberFormat ss:Format="dd\\-mm\\-yyyy"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}<Alignment ss:Horizontal="Left"/></Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="pl">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="pv">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="pvR">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="pvD">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}${DATE_FMT}</Style>
<Style ss:ID="pvA">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="pvRate">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="General"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}${DATE_FMT}</Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="txtR">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="cell">${FONT}${BORDERS}</Style>
<Style ss:ID="none"><Font ss:FontName="Calibri" ss:Size="11" ss:Italic="1"/><Alignment ss:Horizontal="Center"/>${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totA">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="sumL">${FONT_B}<Alignment ss:Horizontal="Left"/></Style>
<Style ss:ID="sumA">${FONT}<Alignment ss:Horizontal="Right"/>${AMOUNT}</Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string, extra = "") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string | null | undefined, style = "date", extra = "") =>
  iso ? `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : `<Cell ss:StyleID="${style}"${extra}/>`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const down = (n: number) => ` ss:MergeDown="${n}"`
const at = (col: number) => ` ss:Index="${col}"`

function boxCell(v: P4BoxValue, extra = ""): string {
  if (v.kind === "date") return date((v.value as string | null) ?? null, "pvD", extra)
  if (v.kind === "amount") return num(v.value as number | null, "pvA", extra)
  if (v.kind === "rate") return num(v.value as number | null, "pvRate", extra)
  if (v.kind === "photo") return str("", "pv", extra) // the photo travels with the printed copy only
  return str(v.text, "pv", extra)
}

/** The whole workbook as an XML string. */
export function buildProforma4Workbook(d: Proforma4Data): string {
  const p = d.account
  const L = d.ledger
  const I = L.interest
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(LAST - 1))}</Row>`,
    `<Row ss:Height="22">${str(p4Title(d.account), "title", at(2) + across(LAST - 1))}</Row>`,
    `<Row>${str(`A/c No. : ${p.accountNo}`, "lbl", across(2))}${str(`From Date : ${dmy(d.from)}`, "right", at(LAST + 1))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(p.schemeName, "sch", at(4))}${str(`To : ${dmy(d.to)}`, "right", at(LAST + 1))}</Row>`,
    `<Row/>`,
  ]

  // Particulars: label A | value B | label C | value D:G
  particularsRows(p).forEach(([l1, v1, l2, v2], i) => {
    const tall = i === 2 ? 75 : 30
    rows.push(`<Row ss:Height="${tall}">${str(l1, "pl")}${boxCell(v1)}${str(l2, "pl")}${boxCell(v2, across(3))}</Row>`)
  })

  // Particulars of lien (A … D)
  rows.push(`<Row/>`, `<Row>${str("PARTICULARS OF LIEN", "lbl")}</Row>`)
  rows.push(`<Row ss:Height="30">${LIEN_HEADINGS.map((h) => str(h, "hdr")).join("")}</Row>`)
  for (const l of p.liens) rows.push(`<Row>${str(l.loanNo, "txtR")}${date(l.sanctionDate)}${date(l.releaseDate)}${str(l.initials, "txt")}</Row>`)
  rows.push(`<Row>${str("", "cell").repeat(4)}</Row>`)

  // Nominee: label A:C | value D:G
  rows.push(`<Row/>`)
  for (const [l, v] of nomineeRows(p)) rows.push(`<Row>${str(l, "pl", across(2))}${str(v, "pv", across(3))}</Row>`)

  // Transactions (A … F)
  rows.push(`<Row/>`)
  rows.push(
    `<Row ss:Height="18">${str("DATE", "hdr", down(2))}${str("PARTICULARS/ Instalment", "hdr", down(2))}${str("AMOUNT", "hdr", across(1))}` +
      `${str("BALANCE", "hdr")}${str("Initials of authorized person/s", "hdr", down(2))}</Row>`,
    `<Row ss:Height="18">${str("DEPOSITED", "hdr", at(3))}${str("WITHDRAWN", "hdr")}${str("Rs. P.", "hdr", down(1))}</Row>`,
    `<Row ss:Height="18">${str("Rs. P.", "hdr", at(3))}${str("Rs. P.", "hdr")}</Row>`,
  )
  for (const l of L.lines) {
    rows.push(`<Row>${date(l.date)}${str(l.particulars, "txt")}${num(l.deposited, "amt")}${num(l.withdrawn, "amt")}${num(l.balance, "amt")}${str(l.initials, "txt")}</Row>`)
  }
  rows.push(`<Row>${str("", "cell")}${str("Total", "totL")}${num(L.totalDeposited, "totA")}${num(L.totalWithdrawn, "totA")}${str("", "cell")}${str("", "cell")}</Row>`)

  // Interest payment / accrual (A … G)
  rows.push(`<Row/>`, `<Row>${str("INTEREST PAYMENT / ACCRUAL", "lbl")}</Row>`)
  const h = INTEREST_HEADINGS
  rows.push(
    `<Row ss:Height="22.5">${str(h[0], "hdr", down(1))}${str("Period", "hdr", across(1))}${str(h[3], "hdr")}${str(h[4], "hdr")}${str(h[5], "hdr", down(1))}${str(h[6], "hdr", down(1))}</Row>`,
    `<Row ss:Height="22.5">${str(h[1], "hdr", at(2))}${str(h[2], "hdr")}${str("Rs. P.", "hdr")}${str("Rs. P.", "hdr")}</Row>`,
  )
  if (!I.rows.length) rows.push(`<Row>${str("No interest accrual is recorded for this period.", "none", across(LAST))}</Row>`)
  for (const r of I.rows) {
    rows.push(`<Row>${date(r.paymentDate)}${date(r.from)}${date(r.to)}${num(r.product, "amt")}${num(r.interest, "amt")}${num(r.progressive, "amt")}${str(r.initials, "txt")}</Row>`)
  }
  rows.push(`<Row>${str("Total", "totL")}${str("", "cell")}${str("", "cell")}${num(I.totalProduct, "totA")}${num(I.totalInterest, "totA")}${str("", "cell")}${str("", "cell")}</Row>`)

  // Totals, receipt line, Generated On / By
  rows.push(`<Row/>`)
  for (const [label, v] of summaryItems(d)) rows.push(`<Row>${str(label, "sumL", across(2))}${num(v, "sumA")}</Row>`)
  rows.push(`<Row/>`, `<Row>${str(`${RECEIPT_LABEL}  ${p.receiptNo || "        "}          Signature`, "Default", across(LAST))}</Row>`)
  rows.push(
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(LAST + 1))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(LAST + 1))}</Row>`,
  )

  const name = "Proforma 4"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R4"/></Names>
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${w}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Header x:Margin="0.5" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.5" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.75" x:Right="0.75" x:Top="1" x:Bottom="1" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
</WorksheetOptions>
</Worksheet>
</Workbook>`
}
