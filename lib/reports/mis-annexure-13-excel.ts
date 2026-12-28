/**
 * MIS Annexure XIII as an Excel workbook (SpreadsheetML 2003, .xls — as the other reports), laid
 * out like the reference on columns A … K:
 *
 *   row 1: society (B:J); row 2: title (B:J); row 3: "For The Month Ended : …" (K);
 *   row 4: "Scheme :" (A), "Share Capital" (F), "(Amt. Rs.'000)" (K); rows 6–8: the grey headings
 *   (S.No. A6:A7, Description B6:B7, "No. of members" C6:F6, "Share Capital (Amount)" G6:J6,
 *   "% achievement to plan" K6:K7, numbered 1 … 11) — rows 1–8 repeat on every printed page;
 *   the three rows and Total in bold; the notes; Generated On / By (K).
 *
 * Counts are whole numbers and amounts the value in Rs. thousands (unrounded) with Indian grouping
 * and two decimals through the cell format; "% achievement to plan" is the text "N.A.".
 */
import { A13_AMT_NOTE, A13_NA, A13_SCHEME, A13_TITLE, a13Notes, dateTime, type A13Data } from "@/lib/print/mis-annexure-13"
import { A13_HEADINGS, a13PeriodText, a13Thousands } from "./mis-annexure-13"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"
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
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`
const RIGHT = `<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>`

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
<Style ss:ID="no">${FONT}${RIGHT}${BORDERS}${COUNT}</Style>
<Style ss:ID="noB">${FONT_B}${RIGHT}${BORDERS}${COUNT}</Style>
<Style ss:ID="amt">${FONT}${RIGHT}${BORDERS}${AMOUNT}</Style>
<Style ss:ID="amtB">${FONT_B}${RIGHT}${BORDERS}${AMOUNT}</Style>
<Style ss:ID="na">${FONT}${RIGHT}${BORDERS}</Style>
<Style ss:ID="naB">${FONT_B}${RIGHT}${BORDERS}</Style>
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

const WIDTHS = [6, 28, 10, 10, 10, 13, 12, 11, 11, 13, 11]
const LAST = WIDTHS.length // column K

/** The whole workbook as an XML string. */
export function buildA13Workbook(d: A13Data): string {
  const rows: string[] = [
    `<Row ss:Height="20">${str(d.societyName ?? "", "society", at(2) + across(LAST - 3))}</Row>`,
    `<Row ss:Height="18">${str(A13_TITLE, "title", at(2) + across(LAST - 3))}</Row>`,
    `<Row>${str(a13PeriodText(d.to), "right", at(LAST))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(A13_SCHEME, "sch", at(6))}${str(A13_AMT_NOTE, "right", at(LAST))}</Row>`,
    `<Row/>`,
    `<Row>${str("S.No.", "hdr", down(1))}${str("Description", "hdr", down(1))}${str(A13_HEADINGS.members, "hdr", across(3))}${str(A13_HEADINGS.capital, "hdr", across(3))}${str(A13_HEADINGS.cols[8], "hdr", down(1))}</Row>`,
    `<Row ss:Height="60">${A13_HEADINGS.cols.slice(0, 8).map((h, i) => str(h, "hdr", i === 0 ? at(3) : "")).join("")}</Row>`,
    `<Row>${WIDTHS.map((_, i) => num(i + 1, "hnum")).join("")}</Row>`,
  ]
  for (const l of d.report.lines) {
    const b = l.key === "total"
    const m = l.members
    const c = l.capital
    rows.push(
      `<Row>${l.no === null ? str("", b ? "txtB" : "txt") : num(l.no, "txt")}${str(l.label, b ? "txtB" : "txt")}` +
        [m.previous, m.addition, m.reduction, m.total].map((v) => num(v, b ? "noB" : "no")).join("") +
        [c.previous, c.addition, c.reduction, c.total].map((v) => num(a13Thousands(v), b ? "amtB" : "amt")).join("") +
        (l.planPercent === null ? str(A13_NA, b ? "naB" : "na") : num(l.planPercent, b ? "amtB" : "amt")) +
        `</Row>`
    )
  }
  rows.push(`<Row/>`)
  for (const n of a13Notes(d.report)) rows.push(`<Row ss:Height="15">${str(n, "note", across(LAST - 1))}</Row>`)
  rows.push(
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(LAST))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(LAST))}</Row>`,
  )

  const name = "MIS Annexure XIII"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R8"/></Names>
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
