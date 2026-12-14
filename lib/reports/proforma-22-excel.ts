/**
 * Monthly Interest Payment Register – Fixed Deposits (Proforma 22) as an Excel workbook
 * (SpreadsheetML 2003, .xls — as the other Proforma reports), laid out like the bank's
 * reference workbook on six equal columns A … F:
 *
 *   rows 1–4: society (B:F), title (B:F), "From Date : …" (F), "Scheme :" (A), scheme (C),
 *   "To : …" (F) — repeated on every printed page, as in the reference
 *   per deposit: label A | value B | label C | value D:F (three rows), "Record of Interest
 *   paid:", Date | Interest paid (Rs.) | Initials (A … C) numbered 1 2 3, payments, Total
 *   then Total Interest Paid, the notation line (A:F) and Generated On / By (F)
 *
 * Amounts are numbers (Indian grouping, two decimals, through the cell format); dates are
 * Excel dates (dd-mm-yyyy); account numbers are text. A4 portrait, one page wide, "Page x of y".
 */
import { P22_NOTATION, P22_TITLE, P22_TOTAL_LABEL, dateTime, dmy, schemeHeadings, type Proforma22Data } from "@/lib/print/proforma-22"
import { boxRows, type P22BoxValue } from "./proforma-22"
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
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}<Alignment ss:Horizontal="Left"/></Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="pl">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="pv">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="pvR">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="pvD">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}${DATE_FMT}</Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}${DATE_FMT}</Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="cell">${FONT}${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totA">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="note">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="none"><Font ss:FontName="Calibri" ss:Size="11" ss:Italic="1"/></Style>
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
const at = (col: number) => ` ss:Index="${col}"`

function boxCell(v: P22BoxValue, extra = ""): string {
  if (v.kind === "date") {
    const iso = v.text ? v.text.split("-").reverse().join("-") : ""
    return date(iso || null, "pvD", extra)
  }
  return str(v.text, v.kind === "number-text" ? "pvR" : "pv", extra)
}

/** The whole workbook as an XML string. */
export function buildProforma22Workbook(d: Proforma22Data): string {
  const R = d.register
  const heads = schemeHeadings(d)
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(4))}</Row>`,
    `<Row ss:Height="22">${str(P22_TITLE, "title", at(2) + across(4))}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", at(6))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(d.schemeName, "sch", at(3))}${str(`To : ${dmy(d.to)}`, "right", at(6))}</Row>`,
  ]

  R.accounts.forEach((acc, i) => {
    rows.push(`<Row/>`)
    if (heads[i]) rows.push(`<Row>${str(`Scheme : ${acc.schemeName}`, "lbl", across(2))}</Row>`)
    boxRows(acc).forEach(([l1, v1, l2, v2], k) => {
      rows.push(`<Row ss:Height="${k === 0 ? 30 : 22}">${str(l1, "pl")}${boxCell(v1)}${str(l2, "pl")}${boxCell(v2, across(2))}</Row>`)
    })
    rows.push(`<Row/>`, `<Row>${str("Record of Interest paid:", "lbl", across(1))}</Row>`)
    rows.push(`<Row ss:Height="30">${str("Date", "hdr")}${str("Interest paid (Rs.)", "hdr")}${str("Initials", "hdr")}</Row>`)
    rows.push(`<Row>${str("1", "hdr")}${str("2", "hdr")}${str("3", "hdr")}</Row>`)
    for (const p of acc.payments) rows.push(`<Row>${date(p.date)}${num(p.amount, "amt")}${str(p.initials, "txt")}</Row>`)
    rows.push(`<Row>${str("Total", "totL")}${num(acc.total, "totA")}${str("", "cell")}</Row>`)
  })

  rows.push(`<Row/>`)
  if (!R.accounts.length) rows.push(`<Row>${str("No monthly interest payment on fixed deposits was passed in this period.", "none", across(5))}</Row>`, `<Row/>`)
  rows.push(`<Row>${str(P22_TOTAL_LABEL, "totL")}${num(R.totalInterestPaid, "totA")}${str("", "cell")}</Row>`)
  rows.push(`<Row/>`, `<Row ss:Height="30">${str(P22_NOTATION, "note", across(5))}</Row>`)
  rows.push(
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(6))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(6))}</Row>`,
  )

  const name = "Proforma 22"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R4"/></Names>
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
