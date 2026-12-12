/**
 * Depreciation Chart (Proforma 11) as an Excel workbook (SpreadsheetML 2003, .xls — opens and
 * edits in Excel, LibreOffice and Google Sheets; the same approach as Proforma 10).
 *
 * Laid out like the printed sheet: society name and title (merged across the table), From / To,
 * the heading row and column numbers 1 … 11, then per asset group its heading, its assets and its
 * subtotal, and the grand total. Amounts are real numbers in Indian grouping with two decimals
 * and the rate is a number (shown as "10%"), so the sheet can be totalled and edited. Set to
 * print on A4 landscape, one page wide, headings repeated, with "Page x of y" in the footer.
 */
import { P11_AMOUNT_KEYS, type P11Amounts } from "./proforma-11"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"
import { P11_HEADINGS, PROFORMA11_TITLE, dateTime, dmy, type Proforma11Data } from "@/lib/print/proforma-11"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// Column widths (points), in the proportions of the printed sheet
const WIDTHS = [150, 86, 92, 82, 86, 86, 52, 96, 86, 96, 92]
const LAST = WIDTHS.length - 1 // MergeAcross for a full-width cell

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="10"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`
const RATE = `<NumberFormat ss:Format="General&quot;%&quot;"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Top"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="13" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="grp">${FONT_B}<Interior ss:Color="#F2F2F2" ss:Pattern="Solid"/><Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1" ss:Indent="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="rate">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${RATE}</Style>
<Style ss:ID="rateTxt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="subTxt">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="subAmt">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="subRate">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${RATE}</Style>
<Style ss:ID="subRateTxt">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}</Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"/>`
    : `<Cell ss:StyleID="${style}"><Data ss:Type="Number">${v}</Data></Cell>`

/** One table line: label, columns 2–6, rate (number, text such as "10% / 15%", or empty), columns 8–11. */
function lineXml(label: string, a: P11Amounts, rate: number | string | null, bold: boolean): string {
  const amtStyle = bold ? "subAmt" : "amt"
  const [c2, c3, c4, c5, c6, c8, c9, c10, c11] = P11_AMOUNT_KEYS.map((k) => num(a[k], amtStyle))
  const rateCell =
    typeof rate === "number" ? num(rate, bold ? "subRate" : "rate") : str(rate ?? "", bold ? "subRateTxt" : "rateTxt")
  return `<Row>${str(label, bold ? "subTxt" : "txt")}${c2}${c3}${c4}${c5}${c6}${rateCell}${c8}${c9}${c10}${c11}</Row>`
}

/** The whole workbook as an XML string. */
export function buildProforma11Workbook(d: Proforma11Data): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const headRow = 6 // heading row (1-based); the column numbers follow it
  const rows: string[] = [
    `<Row ss:Height="20">${str(d.societyName ?? "", "society", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row ss:Height="18">${str(PROFORMA11_TITLE, "title", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row/>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="2"`)}</Row>`,
    `<Row>${str(`To : ${dmy(d.to)}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="2"`)}</Row>`,
    `<Row ss:Height="66">${P11_HEADINGS.map((h) => str(h, "hdr")).join("")}</Row>`,
    `<Row>${P11_HEADINGS.map((_, i) => `<Cell ss:StyleID="hdr"><Data ss:Type="Number">${i + 1}</Data></Cell>`).join("")}</Row>`,
  ]
  for (const g of d.groups) {
    rows.push(`<Row>${str(g.name, "grp", ` ss:MergeAcross="${LAST}"`)}</Row>`)
    for (const r of g.rows) rows.push(lineXml(r.label, r, r.rate, false))
    rows.push(lineXml(`Sub Total – ${g.name}`, g.subtotal, g.rate ?? g.rateLabel, true))
  }
  rows.push(lineXml("Grand Total", d.total, null, true))
  rows.push(`<Row/>`)
  rows.push(`<Row>${str(`Generated On : ${generatedOn}`, "right", ` ss:Index="${LAST - 2}" ss:MergeAcross="3"`)}</Row>`)
  rows.push(`<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", ` ss:Index="${LAST - 2}" ss:MergeAcross="3"`)}</Row>`)

  const name = "Depreciation Chart"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R${headRow}:R${headRow + 1}"/></Names>
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${w}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.25" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.45" x:Right="0.45" x:Top="0.4" x:Bottom="0.6" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
<FreezePanes/><SplitHorizontal>${headRow + 1}</SplitHorizontal><TopRowBottomPane>${headRow + 1}</TopRowBottomPane>
</WorksheetOptions>
</Worksheet>
</Workbook>`
}
