/**
 * Savings Account Ledger (Proforma 3) as an Excel workbook (SpreadsheetML 2003, .xls — opens
 * and edits in Excel, LibreOffice and Google Sheets; the same approach as the other Proforma
 * reports), laid out cell for cell like the bank's reference workbook:
 *
 *   row 1 society (B:I) · row 2 title (B:I) · row 3 "From Date : …" (I) · row 4 "Scheme :" (A),
 *   the scheme (E), "To : …" (I) — rows 1–4 repeat on every printed page, as in the reference
 *   rows 6–15 the particulars: label A:B | value C:D | label E:F | value G:I
 *   the headings and column numbers 1 … 9, the ledger lines, "Total"
 *   then the opening balance, totals and closing balance, and Generated On / By
 *
 * Amounts are numbers (Indian grouping, two decimals, via the cell format — never text),
 * dates are Excel dates (dd-mm-yyyy), account and membership numbers are text so leading zeros
 * stay. A4 landscape, one page wide, "Page x of y".
 */
import { P3_HEADINGS, P3_TITLE, dateTime, dmy, summaryItems, type Proforma3Data } from "@/lib/print/proforma-3"
import { particularsRows } from "./proforma-3"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// The reference's column widths (characters) A … I, in points
const WIDTHS = [12, 16, 14, 14, 14, 16, 14, 14, 16].map((w) => Math.round(w * 5.6 + 5))
const LAST = WIDTHS.length - 1

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#808080"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}<Alignment ss:Horizontal="Left"/></Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="pl">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="pv">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="pvR">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Center"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="pvD">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Center"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="cell">${FONT}${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totA">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="sumL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Center"/>${BORDERS}</Style>
<Style ss:ID="sumA">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Center"/>${BORDERS}${AMOUNT}</Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null, style: string, extra = "") =>
  v === null || !Number.isFinite(v) ? `<Cell ss:StyleID="${style}"${extra}/>` : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string | null, style = "date", extra = "") =>
  iso ? `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : `<Cell ss:StyleID="${style}"${extra}/>`

/** The whole workbook as an XML string. */
export function buildProforma3Workbook(d: Proforma3Data): string {
  const p = d.account
  const L = d.ledger
  const across = (n: number) => ` ss:MergeAcross="${n}"`
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", ` ss:Index="2"${across(LAST - 1)}`)}</Row>`,
    `<Row ss:Height="22">${str(P3_TITLE, "title", ` ss:Index="2"${across(LAST - 1)}`)}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", ` ss:Index="${LAST + 1}"`)}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(p.schemeName, "sch", ` ss:Index="5"`)}${str(`To : ${dmy(d.to)}`, "right", ` ss:Index="${LAST + 1}"`)}</Row>`,
    `<Row/>`,
  ]

  particularsRows(p).forEach(([l1, v1, l2, v2], i) => {
    const v1Cell = str(v1, i <= 1 ? "pvR" : "pv", across(1))
    // Last day of Operation is a date; the photo cannot be placed in this format
    const v2Cell =
      i === 0 ? str("(Affix Photo)", "pv", across(2)) : i === 9 ? date(p.lastOperation, "pvD", across(2)) : str(v2, "pv", across(2))
    rows.push(`<Row ss:Height="${i === 6 || i === 7 ? 30 : 15}">${str(l1, "pl", across(1))}${v1Cell}${str(l2, "pl", across(1))}${v2Cell}</Row>`)
  })

  rows.push(`<Row/>`)
  rows.push(`<Row ss:Height="45">${P3_HEADINGS.map((h) => str(h, "hdr")).join("")}</Row>`)
  rows.push(`<Row>${P3_HEADINGS.map((_, i) => num(i + 1, "hdr")).join("")}</Row>`)
  for (const l of L.lines) {
    rows.push(
      `<Row>${date(l.date)}${str(l.particulars, "txt")}${num(l.withdrawn, "amt")}${num(l.deposited, "amt")}${num(l.balance, "amt")}` +
        `${str(l.initials, "txt")}${num(l.monthlyMin, "amt")}${num(l.interest, "amt")}${str(l.remarks, "txt")}</Row>`
    )
  }
  rows.push(
    `<Row>${str("", "cell")}${str("Total", "totL")}${num(L.totalWithdrawn, "totA")}${num(L.totalDeposited, "totA")}` +
      `${str("", "cell")}${str("", "cell")}${str("", "cell")}${num(L.totalInterest, "totA")}${str("", "cell")}</Row>`
  )

  rows.push(`<Row/>`)
  for (const [label, v] of summaryItems(d)) rows.push(`<Row>${str(label, "sumL", across(3))}${num(v, "sumA")}</Row>`)

  rows.push(
    `<Row/>`,
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", ` ss:Index="${LAST + 1}"`)}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", ` ss:Index="${LAST + 1}"`)}</Row>`,
  )

  const name = "Proforma 3"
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
