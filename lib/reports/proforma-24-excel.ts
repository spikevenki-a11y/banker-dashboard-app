/**
 * Gold Stock Register (Proforma 24) as an Excel workbook (SpreadsheetML 2003, .xls — as the
 * other Proforma reports), laid out like the bank's reference workbook on columns A … I
 * (widths 10, 12, 11, 10, 12, 11, 10, 10, 16):
 *
 *   rows 1–4: society (B:I), title (B:I), "From Date : …" (I), "Scheme :" (A), scheme (E),
 *   "To : …" (I) — repeated on every printed page with the column headings;
 *   the headings S. No. (A6:A7) | Gold bags lodged (B6:D6) | Gold bags withdrawn (E6:G6) |
 *   Total No. of bags in safe (H6:H7) | Signature of Joint Custodians (I6:I7), the sub-headings
 *   and the numbers 1 … 9; the bags brought forward, the movements and Total;
 *   Note, (a) (A:I) and (b) (A:I); Generated On / By (I).
 *
 * Bag counts and serial numbers are whole numbers; dates are Excel dates (dd-mm-yyyy); loan
 * numbers are text (leading zeros kept). A4 landscape, one page wide, "Page x of y".
 */
import { P24_HEAD, P24_NIL, P24_NOTE_A, P24_NOTE_B, P24_TITLE, P24_UNITS, dateTime, dmy, openingText, type Proforma24Data } from "@/lib/print/proforma-24"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const COUNT = `<NumberFormat ss:Format="#,##0"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="num">${FONT_B}<Alignment ss:Horizontal="Center"/>${BORDERS}</Style>
<Style ss:ID="cell">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="text">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="cnt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="open"><Font ss:FontName="Calibri" ss:Size="11" ss:Italic="1"/><Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totN">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="noteH">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/></Style>
<Style ss:ID="note">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/></Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string, extra = "") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string, style = "date") => `<Cell ss:StyleID="${style}"><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>`
const at = (col: number) => ` ss:Index="${col}"`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const blank = (k: number) => Array.from({ length: k }, () => `<Cell ss:StyleID="cell"/>`).join("")

/** The whole workbook as an XML string. */
export function buildProforma24Workbook(d: Proforma24Data): string {
  const g = d.register
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(7))}</Row>`,
    `<Row ss:Height="21.95">${str(P24_TITLE, "title", at(2) + across(7))}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", at(9))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(d.schemeName, "sch", at(5))}${str(`To : ${dmy(d.to)}`, "right", at(9))}</Row>`,
    `<Row/>`,
    `<Row ss:Height="22.5">${str(P24_HEAD.sno, "hdr", ' ss:MergeDown="1"')}${str(P24_HEAD.lodged, "hdr", across(2))}${str(P24_HEAD.withdrawn, "hdr", across(2))}${str(P24_HEAD.inSafe, "hdr", ' ss:MergeDown="1"')}${str(P24_HEAD.sign, "hdr", ' ss:MergeDown="1"')}</Row>`,
    `<Row ss:Height="22.5">${[P24_HEAD.lodgeDate, P24_HEAD.loanNo, P24_HEAD.bags, P24_HEAD.withdrawDate, P24_HEAD.loanNo, P24_HEAD.bags].map((h, i) => str(h, "hdr", i === 0 ? at(2) : "")).join("")}</Row>`,
    `<Row>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => num(i, "num")).join("")}</Row>`,
    `<Row>${str("", "cell")}${str(openingText(d.from), "open", across(5))}${num(g.opening, "cnt")}${str("", "cell")}</Row>`,
  ]
  if (!g.rows.length) rows.push(`<Row>${str("", "cell")}${str(P24_NIL, "open", across(5))}${str("", "cell")}${str("", "cell")}</Row>`)
  for (const r of g.rows) {
    const side =
      r.kind === "LODGED"
        ? `${date(r.date)}${str(r.loanNo, "text")}${num(r.bags, "cnt")}${blank(3)}`
        : `${blank(3)}${date(r.date)}${str(r.loanNo, "text")}${num(r.bags, "cnt")}`
    rows.push(`<Row>${num(r.sno, "cnt")}${side}${num(r.inSafe, "cnt")}${str("", "cell")}</Row>`)
  }
  rows.push(
    `<Row>${str("Total", "totL")}${str("", "cell")}${str("", "cell")}${num(g.lodged, "totN")}${str("", "cell")}${str("", "cell")}${num(g.withdrawn, "totN")}${num(g.closing, "totN")}${str("", "cell")}</Row>`,
    `<Row/>`,
    `<Row ss:Height="15">${str("Note", "noteH", across(8))}</Row>`,
    `<Row ss:Height="45">${str(P24_NOTE_A, "note", across(8))}</Row>`,
    `<Row ss:Height="30">${str(P24_NOTE_B, "note", across(8))}</Row>`,
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(9))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(9))}</Row>`
  )

  const name = "Proforma 24"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R8"/></Names>
<Table>
${P24_UNITS.map((w) => `<Column ss:Width="${Math.round(w * 6 + 5)}"/>`).join("")}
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
