/**
 * Membership Register (Proforma 2) as an Excel workbook (SpreadsheetML 2003, .xls — opens and
 * edits in Excel, LibreOffice and Google Sheets; the same approach as the other Proforma reports).
 *
 * Laid out like the printed register on its six-column grid: society name and title (merged),
 * From / To, then per member (each starting on a new printed page) the particulars, House(s)
 * owned by Member, Details of farm machinery owned and Particulars of Share Capital, Borrowings,
 * etc. Dates are Excel dates (dd-mm-yyyy), amounts are numbers in Indian grouping with two
 * decimals, and membership / account / telephone numbers are text so leading zeros stay.
 * Set to print on A4 portrait, one page wide, with "Page x of y" in the footer.
 */
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"
import type { P2Member } from "./proforma-2"
import { HISTORY_HEADINGS, MACHINERY_ITEMS, PROFORMA2_TITLE, cardRows, dateTime, dmy, type Proforma2Data } from "@/lib/print/proforma-2"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// The reference's six-column grid (points)
const WIDTHS = [96, 128, 97, 96, 96, 97]
const LAST = WIDTHS.length - 1

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#777777"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="10"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Top"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="13" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="sect">${FONT_B}</Style>
<Style ss:ID="lbl">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="val">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="valR">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="cell">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="cellB">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/></Style>
<Style ss:ID="note"><Font ss:FontName="Calibri" ss:Size="10" ss:Italic="1"/><Alignment ss:Horizontal="Center"/></Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"/>`
    : `<Cell ss:StyleID="${style}"><Data ss:Type="Number">${v}</Data></Cell>`
/** A date cell (YYYY-MM-DD) as an Excel date. */
const date = (iso: string | null | undefined, style = "date", extra = "") =>
  iso ? `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : `<Cell ss:StyleID="${style}"${extra}/>`

// Particulars whose values are dates (row index in cardRows → which side)
const DATE_VALUES: Record<string, keyof P2Member> = {
  "Date of Birth:": "dateOfBirth",
  "Date of Birth of Nominee if minor:": "nomineeDobIfMinor",
  "Date of nomination:": "nominationDate",
}

function memberRows(m: P2Member): string[] {
  const rows: string[] = []
  cardRows(m).forEach(([l1, v1, l2, v2], i) => {
    const left = DATE_VALUES[l1] ? date(m[DATE_VALUES[l1]] as string | null) : str(v1, i === 0 ? "valR" : "val")
    const rightValue =
      i === 0 ? str(m.photoId ? "Photo on file" : "(Affix Photo)", "val", ` ss:MergeAcross="2"`)
      : DATE_VALUES[l2] ? date(m[DATE_VALUES[l2]] as string | null, "date", ` ss:MergeAcross="2"`)
      : str(v2, i === 5 ? "valR" : "val", ` ss:MergeAcross="2"`)
    rows.push(`<Row>${str(l1, "lbl")}${left}${str(l2, "lbl")}${rightValue}</Row>`)
  })
  rows.push(`<Row ss:Height="36">${str("Land owned / cultivated by Member:", "lbl")}${str("", "val")}</Row>`)

  rows.push(`<Row/>`, `<Row>${str("House(s) owned by Member", "sect")}</Row>`)
  rows.push(`<Row>${["No.", "Address", "Built up area", "Value"].map((h) => str(h, "hdr")).join("")}</Row>`)
  for (let k = 0; k < 2; k++) rows.push(`<Row>${str("", "cell").repeat(4)}</Row>`)

  rows.push(`<Row/>`, `<Row>${str("Details of farm machinery owned", "sect")}</Row>`)
  rows.push(`<Row>${["Item", "No.", "Value"].map((h) => str(h, "hdr")).join("")}</Row>`)
  for (const x of MACHINERY_ITEMS) rows.push(`<Row>${str(x.item, x.heading ? "cellB" : "cell")}${str("", "cell")}${str("", "cell")}</Row>`)

  rows.push(`<Row/>`, `<Row>${str("Particulars of Share Capital, Borrowings, etc", "sect")}</Row>`)
  rows.push(`<Row ss:Height="30">${HISTORY_HEADINGS.map((h) => str(h, "hdr")).join("")}</Row>`)
  if (m.history.length) {
    for (const r of m.history) {
      rows.push(`<Row>${date(r.date)}${num(r.shareCapital, "amt")}${num(r.borrowed, "amt")}${num(r.deposits, "amt")}${str(r.remarks, "cell")}${str(r.initials, "cell")}</Row>`)
    }
  } else {
    for (let k = 0; k < 2; k++) rows.push(`<Row>${str("", "cell").repeat(6)}</Row>`)
  }
  return rows
}

/** The whole workbook as an XML string. */
export function buildProforma2Workbook(d: Proforma2Data): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const rows: string[] = [
    `<Row ss:Height="20">${str(d.societyName ?? "", "society", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row ss:Height="18">${str(PROFORMA2_TITLE, "title", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="1"`)}</Row>`,
    `<Row>${str(`To : ${dmy(d.to)}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="1"`)}</Row>`,
    `<Row/>`,
  ]
  const breaks: number[] = []
  d.members.forEach((m, i) => {
    if (i > 0) {
      rows.push(`<Row/>`)
      breaks.push(rows.length) // 0-based index of the member's first row: a new printed page
    }
    rows.push(...memberRows(m))
  })
  if (!d.members.length) rows.push(`<Row>${str("No memberships were registered in this period.", "note", ` ss:MergeAcross="${LAST}"`)}</Row>`)
  rows.push(`<Row/>`)
  rows.push(`<Row>${str(`Generated On : ${generatedOn}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="1"`)}</Row>`)
  rows.push(`<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="1"`)}</Row>`)

  const name = "Membership Register"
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
${WIDTHS.map((w) => `<Column ss:Width="${w}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Portrait" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.25" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.45" x:Right="0.45" x:Top="0.4" x:Bottom="0.6" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
</WorksheetOptions>
${pageBreaks}
</Worksheet>
</Workbook>`
}
