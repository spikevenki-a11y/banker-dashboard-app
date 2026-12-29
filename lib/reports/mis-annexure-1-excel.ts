/**
 * MIS Annexure I as an Excel workbook (SpreadsheetML 2003, .xls — as the other reports), laid out
 * like the reference on columns A … J:
 *
 *   row 1: society (B:I); row 2: title (B:I); rows 3–4: "From Date : …" / "To : …" (J);
 *   row 5: "Scheme :" (A), "All Members" (E); rows 7–9: the grey column headings (Sr. A7:A8,
 *   Particulars B7:B8, SF / MF, Others, Total, "Of the Total" F7:J7 over SC / ST … SHGs, numbered
 *   1 … 10) — rows 1–9 repeat on every printed page; the nine rows, row 5 in bold; the notes;
 *   Generated On / By (J).
 *
 * Counts are numbers with Indian grouping; categories that are not recorded are the text "N.A.".
 * A4 landscape, one page wide.
 */
import { A1_NA, a1Notes, a1SchemeText, a1PeriodLines, dateTime, type A1Data } from "@/lib/print/mis-annexure-1"
import { A1_CELLS, annexure1Title } from "./mis-annexure-1"
import { INDIAN_COUNT_FORMAT } from "./proforma-1-excel"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#000000"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const GREY = `<Interior ss:Color="#D9D9D9" ss:Pattern="Solid"/>`
const COUNT = `<NumberFormat ss:Format="${xml(INDIAN_COUNT_FORMAT)}"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}${GREY}</Style>
<Style ss:ID="hnum">${FONT_B}<Alignment ss:Horizontal="Center"/>${BORDERS}${GREY}</Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="txtB">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="no">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="noB">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="na">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}</Style>
<Style ss:ID="naB">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}</Style>
<Style ss:ID="note">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/></Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number, style: string, extra = "") => `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const down = (n: number) => ` ss:MergeDown="${n}"`
const at = (col: number) => ` ss:Index="${col}"`

const WIDTHS = [6, 46, 10, 10, 12, 10, 11, 10, 15, 10]
const LAST = WIDTHS.length // column J

/** The whole workbook as an XML string. */
export function buildA1Workbook(d: A1Data): string {
  const rows: string[] = [
    `<Row ss:Height="20">${str(d.societyName ?? "", "society", at(2) + across(LAST - 3))}</Row>`,
    `<Row ss:Height="18">${str(annexure1Title(d.from, d.to), "title", at(2) + across(LAST - 3))}</Row>`,
    ...a1PeriodLines(d).map((l) => `<Row>${str(l, "right", at(LAST))}</Row>`),
    `<Row>${str("Scheme :", "lbl")}${str(a1SchemeText(d), "sch", at(5))}</Row>`,
    `<Row/>`,
    `<Row>${str("Sr.", "hdr", down(1))}${str("Particulars", "hdr", down(1))}${A1_CELLS.slice(0, 3).map((c) => str(c.label, "hdr", down(1))).join("")}${str("Of the Total", "hdr", across(4))}</Row>`,
    `<Row ss:Height="45">${A1_CELLS.slice(3).map((c, i) => str(c.label, "hdr", i === 0 ? at(6) : "")).join("")}</Row>`,
    `<Row>${WIDTHS.map((_, i) => num(i + 1, "hnum")).join("")}</Row>`,
  ]
  for (const l of d.report.lines) {
    const b = l.bold
    const tall = l.label.length > 46 ? ` ss:Height="30"` : ""
    rows.push(
      `<Row${tall}>${num(l.no, b ? "txtB" : "txt")}${str(l.label, b ? "txtB" : "txt")}${A1_CELLS.map((c) => {
        const v = l.cells[c.key]
        return v === null ? str(A1_NA, b ? "naB" : "na") : num(v, b ? "noB" : "no")
      }).join("")}</Row>`
    )
  }
  rows.push(`<Row/>`)
  for (const n of a1Notes(d.report)) rows.push(`<Row ss:Height="15">${str(n, "note", across(LAST - 1))}</Row>`)
  rows.push(
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(LAST))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(LAST))}</Row>`,
  )

  const name = "MIS Annexure I"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R9"/></Names>
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${Math.round(w * 6 + 5)}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Header x:Margin="0.5" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.5" x:Data="&amp;LPage :&amp;C&amp;B&amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.75" x:Right="0.75" x:Top="1" x:Bottom="1" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
</WorksheetOptions>
</Worksheet>
</Workbook>`
}
