/**
 * Proforma 10 register as an Excel workbook (SpreadsheetML 2003, .xls — opens and edits in
 * Excel, LibreOffice and Google Sheets; the same approach as the Report Bot's Excel export).
 *
 * One worksheet per category, laid out like the printed sheet: branch name and title, Category
 * and From / To, the three heading rows (merged groups, column numbers 1 … 12), the rows, a blank
 * ruled row and Generated On / By. Quantities, amounts and dates are real numbers and dates
 * (Indian grouping, two decimals), so the sheet can be totalled and edited. Set to print on A4
 * landscape, one page wide, with the heading rows repeated on every page.
 */
import type { P10Category, P10Row } from "./proforma-10"
import { PROFORMA10_TITLE, dmy, type Proforma10Data } from "@/lib/print/proforma-10"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** 1,23,45,678.90 — Indian grouping with exactly two decimals */
export const INDIAN_AMOUNT_FORMAT = "[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00"

// Column widths (points), in the proportions of the printed sheet
const WIDTHS = [64, 40, 72, 110, 82, 40, 76, 82, 40, 76, 56, 82]

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#555555"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="10"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Top"/></Style>
<Style ss:ID="branch"><Font ss:FontName="Calibri" ss:Size="13" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="qty">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="0"/></Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/></Style>
<Style ss:ID="box">${FONT}${BORDERS}</Style>
<Style ss:ID="empty">${FONT}<Alignment ss:Horizontal="Center" ss:Vertical="Center"/>${BORDERS}</Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"/>`
    : `<Cell ss:StyleID="${style}"><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? `<Cell ss:StyleID="date"><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>`
    : str(iso, "txt")

function rowXml(r: P10Row): string {
  return `<Row>${date(r.date)}${num(r.openingQty, "qty")}${num(r.openingCost, "amt")}${str(r.stockNo, "txt")}${str(r.billNo, "txt")}${num(r.purchaseQty, "qty")}${num(r.purchaseAmount, "amt")}${str(r.voucherNo, "txt")}${num(r.disposalQty, "qty")}${num(r.disposalAmount, "amt")}${num(r.closingQty, "qty")}${num(r.closingAmount, "amt")}</Row>`
}

/** Excel sheet names: max 31 characters, none of : \ / ? * [ ], unique in the workbook. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((n) => {
    const base = (n.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim() || "Register").slice(0, 31)
    let name = base
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - String(i).length - 1)} ${i}`
    used.add(name.toLowerCase())
    return name
  })
}

function sheetXml(d: Proforma10Data, s: P10Category, name: string, generatedOn: string): string {
  const headRow = 6 // first heading row (1-based)
  const rows = [
    `<Row ss:Height="20">${str(d.branchName ?? "", "branch", ' ss:MergeAcross="11"')}</Row>`,
    `<Row ss:Height="18">${str(PROFORMA10_TITLE, "title", ' ss:MergeAcross="11"')}</Row>`,
    `<Row/>`,
    `<Row>${str("Category", "lbl")}${str(s.categoryName, "Default", ' ss:MergeAcross="2"')}${str(`From Date : ${dmy(d.from)}`, "right", ' ss:Index="10" ss:MergeAcross="2"')}</Row>`,
    `<Row>${str(`To : ${dmy(d.to)}`, "right", ' ss:Index="10" ss:MergeAcross="2"')}</Row>`,
    `<Row ss:Height="18">${str("Date", "hdr", ' ss:MergeDown="1"')}${str("Opening balance", "hdr", ' ss:MergeAcross="1"')}${str("Stock No.", "hdr", ' ss:MergeDown="1"')}${str("Purchase Cost", "hdr", ' ss:MergeAcross="2"')}${str("Cost of items sold/reduced/damaged", "hdr", ' ss:MergeAcross="2"')}${str("Closing Balance (undepreciated)", "hdr", ' ss:MergeAcross="1"')}</Row>`,
    `<Row ss:Height="28">${str("Qty", "hdr", ' ss:Index="2"')}${str("Cost", "hdr")}${str("Bill No.", "hdr", ' ss:Index="5"')}${str("Qty.", "hdr")}${str("Amount", "hdr")}${str("Voucher No.", "hdr")}${str("Qty.", "hdr")}${str("Amount", "hdr")}${str("Qty. (2+6-9)", "hdr")}${str("Amount (3+7-10)", "hdr")}</Row>`,
    `<Row>${Array.from({ length: 12 }, (_, i) => `<Cell ss:StyleID="hdr"><Data ss:Type="Number">${i + 1}</Data></Cell>`).join("")}</Row>`,
    ...(s.rows.length
      ? s.rows.map(rowXml)
      : [`<Row ss:Height="24">${str("No purchases or disposals in this period", "empty", ' ss:MergeAcross="11"')}</Row>`]),
    `<Row>${Array.from({ length: 12 }, () => `<Cell ss:StyleID="box"/>`).join("")}</Row>`,
    `<Row/>`,
    `<Row>${str(`Generated On : ${generatedOn}`, "right", ' ss:Index="9" ss:MergeAcross="3"')}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", ' ss:Index="9" ss:MergeAcross="3"')}</Row>`,
  ]
  const ref = `'${name.replace(/'/g, "''")}'`
  return `<Worksheet ss:Name="${xml(name)}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="=${xml(ref)}!R${headRow}:R${headRow + 2}"/></Names>
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${w}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.45" x:Right="0.45" x:Top="0.4" x:Bottom="0.5" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
<FreezePanes/><SplitHorizontal>${headRow + 2}</SplitHorizontal><TopRowBottomPane>${headRow + 2}</TopRowBottomPane>
</WorksheetOptions>
</Worksheet>`
}

const dateTime = (dt: Date) => {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(dt.getDate())}-${p(dt.getMonth() + 1)}-${dt.getFullYear()} ${p(dt.getHours())}:${p(dt.getMinutes())}:${p(dt.getSeconds())}`
}

/** The whole workbook as an XML string. */
export function buildProforma10Workbook(d: Proforma10Data): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const sections: P10Category[] = d.categories.length
    ? d.categories
    : [{
        categoryId: null, categoryName: d.categoryLabel ?? "", rows: [],
        summary: { purchaseQty: 0, purchaseAmount: 0, disposalQty: 0, disposalAmount: 0, openingQty: 0, openingAmount: 0, closingQty: 0, closingAmount: 0 },
      }]
  const names = sheetNames(sections.map((s) => s.categoryName))
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
${sections.map((s, i) => sheetXml(d, s, names[i], generatedOn)).join("\n")}
</Workbook>`
}
