/**
 * Accounts Opened and Closed Register (Proforma 23) as an Excel workbook (SpreadsheetML 2003,
 * .xls — opens and edits in Excel, LibreOffice and Google Sheets; the same approach as the other
 * Proforma reports).
 *
 * One worksheet per folio (account type), laid out like the printed register: society name and
 * title, From / To, "Scheme :" and the scheme, the headings and column numbers 1 … 8 (repeated
 * on every printed page), the lines, the type's subtotals and the folio note. A final Summary
 * sheet has every type's counts with the grand total and the accounts left out because their
 * dates are not recorded. Dates are Excel dates (dd-mm-yyyy); S. No. and the counts are numbers;
 * account numbers are text so leading zeros stay. A4 landscape, one page wide, "Page x of y".
 */
import {
  EXCEPTION_HEADINGS,
  FOLIO_NOTE,
  REGISTER_HEADINGS,
  REGISTER_TITLE,
  allTypesLabel,
  dateTime,
  dmy,
  summaryHeadings,
  type AccountsRegisterData,
} from "@/lib/print/accounts-register"
import { REGISTER_MODULES, dayBefore, foliosWithLines, type RegisterCounts, type RegisterFolio } from "./accounts-register"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// Column widths (points), in the printed register's proportions
const WIDTHS = [46, 92, 156, 72, 72, 72, 110, 100]
const LAST = WIDTHS.length - 1

/** Counts as plain whole numbers, as on the printed register ("1288") */
const COUNT_FORMAT = "0"

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#808080"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="10"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>`
const COUNT = `<NumberFormat ss:Format="${COUNT_FORMAT}"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Center"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}<Alignment ss:Horizontal="Left"/></Style>
<Style ss:ID="typ">${FONT_B}<Alignment ss:Horizontal="Center" ss:WrapText="1"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="num">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Center"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="numB">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Center"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="acct">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Center"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="txtB">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Center"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="cell">${FONT}${BORDERS}</Style>
<Style ss:ID="none"><Font ss:FontName="Calibri" ss:Size="10" ss:Italic="1"/><Alignment ss:Horizontal="Center"/>${BORDERS}</Style>
<Style ss:ID="totLbl">${FONT_B}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="totNum">${FONT_B}<Alignment ss:Horizontal="Right"/>${COUNT}</Style>
<Style ss:ID="sect">${FONT_B}</Style>
<Style ss:ID="sumNum">${FONT}<Alignment ss:Horizontal="Center" ss:Vertical="Center"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="sumNumB">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="sumTxt">${FONT}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="sumTxtB">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="sumNone"><Font ss:FontName="Calibri" ss:Size="10" ss:Italic="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number, style: string, extra = "") => `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string | null) =>
  iso ? `<Cell ss:StyleID="date"><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : `<Cell ss:StyleID="date"/>`

/** Society name, title, From / To and "<Type> : <name>" — the header of every sheet. */
function headRows(d: AccountsRegisterData, label: string): string[] {
  return [
    `<Row ss:Height="22">${str(d.societyName ?? "", "society", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row ss:Height="18">${str(REGISTER_TITLE, "title", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", ` ss:Index="${LAST}" ss:MergeAcross="1"`)}</Row>`,
    `<Row>${str(`${REGISTER_MODULES[d.module].typeLabel} :`, "lbl", ` ss:MergeAcross="1"`)}${str(label, "typ", ` ss:MergeAcross="3"`)}${str(`To : ${dmy(d.to)}`, "right", ` ss:MergeAcross="1"`)}</Row>`,
  ]
}

/** The reference's heading rows: "Date of" over Opening / Closure, then column numbers 1 … 8. */
function registerHeadingRows(): string[] {
  const h = REGISTER_HEADINGS
  const down = ` ss:MergeDown="1"`
  return [
    `<Row ss:Height="16">${str(h[0], "hdr", down)}${str(h[1], "hdr", down)}${str(h[2], "hdr", down)}${str("Date of", "hdr", ` ss:MergeAcross="1"`)}` +
      `${str(h[5], "hdr", down)}${str(h[6], "hdr", down)}${str(h[7], "hdr", down)}</Row>`,
    `<Row ss:Height="30">${str(h[3], "hdr", ` ss:Index="4"`)}${str(h[4], "hdr")}</Row>`,
    `<Row>${h.map((_, i) => num(i + 1, "hdr")).join("")}</Row>`,
  ]
}

function folioRows(d: AccountsRegisterData, f: RegisterFolio): string[] {
  const rows = f.lines.map(
    (l) =>
      `<Row>${num(l.sNo, "num")}${str(l.accountNo, "acct")}${str(l.holderName, "txt")}${date(l.openDate)}${date(l.closeDate)}` +
      `${num(l.subsisting, "num")}${str(l.remarks, "txt")}${str(l.initials, "txt")}</Row>`
  )
  rows.push(`<Row>${str("", "cell").repeat(8)}</Row>`)
  rows.push(`<Row/>`, `<Row>${str(`Total – ${f.typeName}`, "sect", ` ss:MergeAcross="${LAST}"`)}</Row>`)
  const item = (label: string, v: number) => `<Row>${str(label, "totLbl", ` ss:MergeAcross="4"`)}${num(v, "totNum")}</Row>`
  rows.push(
    item(`Accounts subsisting as on ${dmy(dayBefore(d.from))}`, f.broughtForward),
    item("Accounts opened", f.opened),
    item("Accounts closed", f.closed),
    item(`Accounts subsisting as on ${dmy(d.to)}`, f.subsisting),
  )
  rows.push(`<Row/>`, `<Row>${str(FOLIO_NOTE, "Default", ` ss:MergeAcross="${LAST}"`)}</Row>`)
  return rows
}

function summaryRows(d: AccountsRegisterData): string[] {
  const sh = summaryHeadings(d)
  const counts = (c: RegisterCounts, style: string) =>
    `${num(c.broughtForward, style)}${num(c.opened, style)}${num(c.closed, style)}${num(c.subsisting, style, ` ss:MergeAcross="1"`)}`
  const info = REGISTER_MODULES[d.module]
  const rows = [
    `<Row>${str(`Summary of Accounts Opened and Closed – ${info.name}`, "sect", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row ss:Height="30">${str(sh[0], "hdr")}${str(sh[1], "hdr", ` ss:MergeAcross="1"`)}${str(sh[2], "hdr")}${str(sh[3], "hdr")}${str(sh[4], "hdr")}${str(sh[5], "hdr", ` ss:MergeAcross="1"`)}</Row>`,
  ]
  // Every summary cell centred horizontally and vertically (same as the PDF / print)
  if (!d.folios.length) rows.push(`<Row>${str(`No ${info.name.toLowerCase()} accounts are recorded up to the To Date.`, "sumNone", ` ss:MergeAcross="${LAST}"`)}</Row>`)
  d.folios.forEach((f, i) => rows.push(`<Row>${num(i + 1, "sumNum")}${str(f.typeName, "sumTxt", ` ss:MergeAcross="1"`)}${counts(f, "sumNum")}</Row>`))
  rows.push(`<Row>${str("", "sumTxt")}${str("Grand Total", "sumTxtB", ` ss:MergeAcross="1"`)}${counts(d.total, "sumNumB")}</Row>`)

  if (d.exceptions.length) {
    rows.push(`<Row/>`, `<Row>${str("Accounts not included above – opening or closure date not recorded", "sect", ` ss:MergeAcross="${LAST}"`)}</Row>`)
    const eh = EXCEPTION_HEADINGS
    rows.push(`<Row>${str(eh[0], "hdr")}${str(eh[1], "hdr")}${str(eh[2], "hdr")}${str(eh[3], "hdr", ` ss:MergeAcross="1"`)}${str(eh[4], "hdr", ` ss:MergeAcross="2"`)}</Row>`)
    d.exceptions.forEach((x, i) =>
      rows.push(`<Row>${num(i + 1, "num")}${str(x.accountNo, "acct")}${str(x.holderName, "txt")}${str(x.typeName, "txt", ` ss:MergeAcross="1"`)}${str(x.reason, "txt", ` ss:MergeAcross="2"`)}</Row>`)
    )
  }
  return rows
}

/** A worksheet name Excel accepts: at most 31 characters, none of []:*?/\, unique in the workbook. */
export function sheetName(raw: string, used: Set<string>): string {
  const base = (raw.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim() || "Sheet").slice(0, 31)
  let name = base
  for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base.slice(0, 31 - String(k).length - 1)} ${k}`
  used.add(name.toLowerCase())
  return name
}

function worksheet(name: string, rows: string[], titleRows: [number, number] | null): string {
  const n = xml(name).replace(/'/g, "''")
  return `<Worksheet ss:Name="${xml(name)}">
${titleRows ? `<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${n}'!R${titleRows[0]}:R${titleRows[1]}"/></Names>` : ""}
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${w}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.25" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.5" x:Right="0.5" x:Top="0.4" x:Bottom="0.6" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
${titleRows ? `<FreezePanes/><FrozenNoSplit/><SplitHorizontal>${titleRows[1]}</SplitHorizontal><TopRowBottomPane>${titleRows[1]}</TopRowBottomPane><ActivePane>2</ActivePane>` : ""}
</WorksheetOptions>
</Worksheet>`
}

/** The whole workbook as an XML string. */
export function buildRegisterWorkbook(d: AccountsRegisterData): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const gen = [
    `<Row/>`,
    `<Row>${str(`Generated On : ${generatedOn}`, "right", ` ss:Index="${LAST - 2}" ss:MergeAcross="3"`)}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", ` ss:Index="${LAST - 2}" ss:MergeAcross="3"`)}</Row>`,
  ]
  const used = new Set<string>(["summary"])
  const sheets: string[] = []
  const folios = foliosWithLines(d)
  // Header rows 1–4, a blank row, then the three heading rows (6–8) repeated on every printed page
  const titles: [number, number] = [6, 8]
  for (const f of folios) {
    sheets.push(worksheet(sheetName(f.typeName, used), [...headRows(d, f.typeName), `<Row/>`, ...registerHeadingRows(), ...folioRows(d, f)], titles))
  }
  if (!folios.length) {
    const info = REGISTER_MODULES[d.module]
    sheets.push(
      worksheet(sheetName("Register", used), [
        ...headRows(d, allTypesLabel(d.module)),
        `<Row/>`,
        ...registerHeadingRows(),
        `<Row>${str(`No ${info.name.toLowerCase()} accounts were opened or closed in this period.`, "none", ` ss:MergeAcross="${LAST}"`)}</Row>`,
        `<Row/>`,
        `<Row>${str(FOLIO_NOTE, "Default", ` ss:MergeAcross="${LAST}"`)}</Row>`,
      ], titles)
    )
  }
  sheets.push(worksheet("Summary", [...headRows(d, allTypesLabel(d.module)), `<Row/>`, ...summaryRows(d), ...gen], null))

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
${sheets.join("\n")}
</Workbook>`
}
