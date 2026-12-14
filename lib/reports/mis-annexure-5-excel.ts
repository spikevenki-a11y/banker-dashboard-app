/**
 * MIS Annexure V as an Excel workbook (SpreadsheetML 2003, .xls — as the other reports), laid
 * out like the bank's reference workbook on columns A … R:
 *
 *   row 1: society (B:Q); row 2: title (B:Q); row 3: "For The Month Ended : …" (R);
 *   row 4: "Scheme :" (A), scheme (I), "(Amt. Rs.'000)" (R);
 *   rows 6–9: the grey column headings (S.No A6:A8, Purpose B6:B8, SF/MF C6:D7, Others E6:F7,
 *   Total G6:H7, "Of the Total" I6:R6 over SC/ST … SHGs, No. / Amt., numbered 1 … 18) —
 *   rows 1–9 repeat on every printed page;
 *   sections I … IV, totals in bold; the note (A:R); Generated On / By (R).
 *
 * Counts and amounts are numbers: No. as whole numbers, Amt. as the amount in Rs. thousands
 * (rupees ÷ 1000, unrounded) with Indian grouping and two decimals through the cell format.
 * Categories that are not recorded are the text "N.A.". A4 landscape, one page wide.
 */
import { A5_AMT_NOTE, A5_NA, A5_NOTE, A5_TITLE, dateTime, extraNotes, type A5Data } from "@/lib/print/mis-annexure-5"
import { A5_CELLS, thousands, type A5Cell } from "./mis-annexure-5"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#000000"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const GREY = `<Interior ss:Color="#D9D9D9" ss:Pattern="Solid"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`
const COUNT = `<NumberFormat ss:Format="#,##0"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}${GREY}</Style>
<Style ss:ID="hnum">${FONT_B}<Alignment ss:Horizontal="Center"/>${BORDERS}${GREY}</Style>
<Style ss:ID="sec">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="no">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="noB">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="amtB">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="na">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}</Style>
<Style ss:ID="naB">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Bottom"/>${BORDERS}</Style>
<Style ss:ID="cell">${FONT}${BORDERS}</Style>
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

const pair = (c: A5Cell | null, bold: boolean) =>
  c === null
    ? str(A5_NA, bold ? "naB" : "na") + str(A5_NA, bold ? "naB" : "na")
    : num(c.no, bold ? "noB" : "no") + num(thousands(c.paise), bold ? "amtB" : "amt")

// Reference widths (characters): A 5, B 34, then No. 7 / Amt. 10 for the eight pairs
const WIDTHS = [5, 34, ...Array.from({ length: 8 }, () => [7, 10]).flat()]

/** The whole workbook as an XML string. */
export function buildA5Workbook(d: A5Data): string {
  const R = d.report
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(15))}</Row>`,
    `<Row ss:Height="30">${str(A5_TITLE, "title", at(2) + across(15))}</Row>`,
    `<Row>${str(d.periodText, "right", at(18))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(d.schemeName, "sch", at(9))}${str(A5_AMT_NOTE, "right", at(18))}</Row>`,
    `<Row/>`,
    `<Row>${str("S.No", "hdr", down(2))}${str("Purpose", "hdr", down(2))}${str("SF/MF", "hdr", across(1) + down(1))}${str("Others", "hdr", across(1) + down(1))}${str("Total", "hdr", across(1) + down(1))}${str("Of the Total", "hdr", across(9))}</Row>`,
    `<Row ss:Height="45">${A5_CELLS.slice(3).map((c, i) => str(c.label, "hdr", (i === 0 ? at(9) : "") + across(1))).join("")}</Row>`,
    `<Row>${A5_CELLS.map((_, i) => str("No.", "hdr", i === 0 ? at(3) : "") + str("Amt.", "hdr")).join("")}</Row>`,
    `<Row>${WIDTHS.map((_, i) => num(i + 1, "hnum")).join("")}</Row>`,
  ]

  for (const l of R.lines) {
    const tall = l.label.length > 40 ? ` ss:Height="30"` : ""
    if (l.kind === "section") {
      rows.push(`<Row>${str(l.no, "sec")}${str(l.label, "sec")}${Array.from({ length: 16 }, () => str("", "cell")).join("")}</Row>`)
    } else {
      const bold = l.kind === "total"
      rows.push(`<Row${tall}>${str(l.no, bold ? "sec" : "txt")}${str(l.label, bold ? "sec" : "txt")}${A5_CELLS.map((c) => pair(l.cells[c.key], bold)).join("")}</Row>`)
    }
  }

  rows.push(`<Row/>`, `<Row ss:Height="15">${str(A5_NOTE, "note", across(17))}</Row>`)
  for (const n of extraNotes(R)) rows.push(`<Row ss:Height="15">${str(n, "note", across(17))}</Row>`)
  rows.push(
    `<Row/>`,
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(18))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(18))}</Row>`,
  )

  const name = "MIS Annexure V"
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
