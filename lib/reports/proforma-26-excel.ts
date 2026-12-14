/**
 * Register for Acknowledgement of Debt (Proforma 26) as an Excel workbook (SpreadsheetML 2003,
 * .xls — as the other Proforma reports), laid out like the bank's reference workbook on columns
 * A … H (widths 10, 11, 24, 11, 16, 14, 16, 16):
 *
 *   rows 1–4: society (B:H), title (B:H), "From Date : …" (H), "Scheme :" (A), scheme (D, bold,
 *   centred), "To : …" (H); row 6: "As on date:" (A:D) | date (E:H); row 8: the declaration (A:H);
 *   rows 9–11: S. No. | M. No. | Name of the Borrower | Loan No. | Type of Loan | Outstanding (each
 *   over two rows) | Signature of (G:H) over Borrower | Surety, and the numbers 1 … 8; the loans,
 *   each loan type's subtotal (when there is more than one) and Total; the footnote (A:H);
 *   Generated On / By (H). Rows 1–11 repeat on every printed page.
 *
 * Amounts are numbers in the Indian format with two decimals; the As on date is an Excel date
 * (dd-mm-yyyy); membership and loan numbers are text (leading zeros kept). A4 landscape, one page
 * wide, "Page x of y".
 */
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"
import {
  P26_AS_ON,
  P26_DECLARATION,
  P26_FOOTNOTE,
  P26_HEAD,
  P26_NIL,
  P26_TITLE,
  P26_UNITS,
  dateTime,
  dmy,
  subtotalText,
  type Proforma26Data,
} from "@/lib/print/proforma-26"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#808080"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="asonL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="asonD">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="decl">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="num">${FONT_B}<Alignment ss:Horizontal="Center"/>${BORDERS}</Style>
<Style ss:ID="cell">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="text">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="sno">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="nil"><Font ss:FontName="Calibri" ss:Size="11" ss:Italic="1"/><Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totB">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="totN">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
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
const at = (col: number) => ` ss:Index="${col}"`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const down = ` ss:MergeDown="1"`
const blank = (k: number, style = "cell") => Array.from({ length: k }, () => `<Cell ss:StyleID="${style}"/>`).join("")

/** The whole workbook as an XML string. */
export function buildProforma26Workbook(d: Proforma26Data): string {
  const g = d.register
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(6))}</Row>`,
    `<Row ss:Height="21.95">${str(P26_TITLE, "title", at(2) + across(6))}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", at(8))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(d.schemeName, "sch", at(4))}${str(`To : ${dmy(d.to)}`, "right", at(8))}</Row>`,
    `<Row/>`,
    `<Row>${str(P26_AS_ON, "asonL", across(3))}<Cell ss:StyleID="asonD"${across(3)}><Data ss:Type="DateTime">${d.asOn}T00:00:00.000</Data></Cell></Row>`,
    `<Row/>`,
    `<Row ss:Height="30">${str(P26_DECLARATION, "decl", across(7))}</Row>`,
    `<Row ss:Height="18">${[P26_HEAD.sno, P26_HEAD.mno, P26_HEAD.name, P26_HEAD.loanNo, P26_HEAD.type, P26_HEAD.outstanding].map((h) => str(h, "hdr", down)).join("")}${str(P26_HEAD.sign, "hdr", across(1))}</Row>`,
    `<Row ss:Height="18">${str(P26_HEAD.borrower, "hdr", at(7))}${str(P26_HEAD.surety, "hdr")}</Row>`,
    `<Row>${[1, 2, 3, 4, 5, 6, 7, 8].map((i) => num(i, "num")).join("")}</Row>`,
  ]
  if (!g.count) rows.push(`<Row>${blank(1)}${str(P26_NIL, "nil", across(4))}${blank(3)}</Row>`)
  const sub = g.groups.length > 1
  for (const grp of g.groups) {
    for (const r of grp.rows) {
      rows.push(
        `<Row>${num(r.sno, "sno")}${str(r.membershipNo, "text")}${str(r.borrower, "cell")}${str(r.loanNo, "text")}${str(r.typeOfLoan, "cell")}${num(r.outstanding, "amt")}${blank(2)}</Row>`
      )
    }
    if (sub) rows.push(`<Row>${blank(2, "totB")}${str(subtotalText(grp.label), "totL")}${blank(2, "totL")}${num(grp.total, "totN")}${blank(2, "totL")}</Row>`)
  }
  rows.push(
    `<Row>${blank(2, "totB")}${str("Total", "totL")}${blank(2, "totL")}${num(g.total, "totN")}${blank(2, "totL")}</Row>`,
    `<Row/>`,
    `<Row ss:Height="30">${str(P26_FOOTNOTE, "note", across(7))}</Row>`,
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(8))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(8))}</Row>`
  )

  const name = "Proforma 26"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R11"/></Names>
<Table>
${P26_UNITS.map((w) => `<Column ss:Width="${Math.round(w * 6 + 5)}"/>`).join("")}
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
