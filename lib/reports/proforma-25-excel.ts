/**
 * Maturity Register for Term, Recurring and Reinvestment Deposits (Proforma 25) as an Excel
 * workbook (SpreadsheetML 2003, .xls — as the other Proforma reports), laid out like the bank's
 * reference workbook on six equal columns A … F:
 *
 *   rows 1–4: society (B:F), title (B:F), "From Date : …" (F), "Scheme :" (A), scheme (C),
 *   "To : …" (F); row 6: "Deposits maturing in" (A:C) | period (D:F); rows 8–9: the column
 *   headings numbered 1 … 6 — rows 1–9 repeat on every printed page
 *   per deposit type: heading (A:F), one row per deposit, subtotal (label A:C); then Total;
 *   the two foot notes (A:F) and Generated On / By (F)
 *
 * Amounts are numbers (Indian grouping, two decimals, through the cell format); dates are Excel
 * dates (dd-mm-yyyy); deposit numbers are text. A4 portrait, one page wide, "Page x of y".
 */
import { P25_FOOTNOTES, P25_HEADINGS, P25_MATURING_LABEL, P25_NIL, P25_TITLE, dateTime, dmy, type Proforma25Data } from "@/lib/print/proforma-25"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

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
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}<Alignment ss:Horizontal="Left"/></Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="matL">${FONT_B}<Alignment ss:Horizontal="Left"/>${BORDERS}</Style>
<Style ss:ID="matV">${FONT}<Alignment ss:Horizontal="Left"/>${BORDERS}</Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="grp">${FONT_B}<Alignment ss:Horizontal="Left"/>${BORDERS}<Interior ss:Color="#F2F2F2" ss:Pattern="Solid"/></Style>
<Style ss:ID="nil"><Font ss:FontName="Calibri" ss:Size="11" ss:Italic="1"/><Alignment ss:Horizontal="Left"/>${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}${DATE_FMT}</Style>
<Style ss:ID="noR">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="cell">${FONT}${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totA">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="note">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/></Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string, extra = "") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string | null | undefined, style = "date") =>
  iso ? `<Cell ss:StyleID="${style}"><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : `<Cell ss:StyleID="${style}"/>`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const at = (col: number) => ` ss:Index="${col}"`

/** The whole workbook as an XML string. */
export function buildProforma25Workbook(d: Proforma25Data): string {
  const R = d.register
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(4))}</Row>`,
    `<Row ss:Height="30">${str(P25_TITLE, "title", at(2) + across(4))}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", at(6))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(d.schemeName, "sch", at(3))}${str(`To : ${dmy(d.to)}`, "right", at(6))}</Row>`,
    `<Row/>`,
    `<Row>${str(P25_MATURING_LABEL, "matL", across(2))}${str(d.periodLabel, "matV", across(2))}</Row>`,
    `<Row/>`,
    `<Row ss:Height="45">${P25_HEADINGS.map((h) => str(h, "hdr")).join("")}</Row>`,
    `<Row>${P25_HEADINGS.map((_, i) => str(String(i + 1), "hdr")).join("")}</Row>`,
  ]

  for (const g of R.groups) {
    rows.push(`<Row>${str(g.label, "grp", across(5))}</Row>`)
    if (!g.rows.length) rows.push(`<Row>${str(P25_NIL, "nil", across(5))}</Row>`)
    for (const r of g.rows) {
      rows.push(`<Row>${date(r.depositDate)}${str(r.accountNo, "noR")}${date(r.maturityDate)}${num(r.payable, "amt")}${num(r.paid, "amt")}${num(r.balance, "amt")}</Row>`)
    }
    rows.push(`<Row>${str(`Subtotal – ${g.label}`, "totL", across(2))}${num(g.subtotal.payable, "totA")}${num(g.subtotal.paid, "totA")}${num(g.subtotal.balance, "totA")}</Row>`)
  }
  rows.push(`<Row>${str("Total", "totL")}${str("", "cell")}${str("", "cell")}${num(R.total.payable, "totA")}${num(R.total.paid, "totA")}${num(R.total.balance, "totA")}</Row>`)

  rows.push(`<Row/>`, `<Row ss:Height="30">${str(P25_FOOTNOTES[0], "note", across(5))}</Row>`, `<Row>${str(P25_FOOTNOTES[1], "note", across(5))}</Row>`)
  rows.push(
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(6))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(6))}</Row>`,
  )

  const name = "Proforma 25"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R9"/></Names>
<Table>
${Array.from({ length: 6 }, () => `<Column ss:Width="99"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Portrait" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Header x:Margin="0.5" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.5" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.75" x:Right="0.75" x:Top="1" x:Bottom="1" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
</WorksheetOptions>
</Worksheet>
</Workbook>`
}
