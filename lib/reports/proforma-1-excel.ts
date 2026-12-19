/**
 * Share Capital Ledger (Proforma 1) as an Excel workbook (SpreadsheetML 2003, .xls — opens and
 * edits in Excel, LibreOffice and Google Sheets; the same approach as Proforma 10 and 11).
 *
 * Laid out like the printed ledger: society name and title (merged across the table), From / To,
 * the two heading rows (Shares Allotted / Redeemed / Balance Shares over No. and Value, the other
 * headings merged down) and column numbers 1 … 19; per member the "Membership No. … Name: …"
 * band, the transactions and the Total line; then Grand Total – All Members. Share counts and
 * days are whole numbers, values and products are amounts in Indian grouping with two decimals,
 * all stored as numbers so the sheet can be totalled and edited. Set to print on A4 landscape,
 * one page wide, headings repeated, with "Page x of y" in the footer.
 */
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"
import type { P1Ledger, P1Qty, P1Row } from "./proforma-1"
import { PROFORMA1_TITLE, dateTime, dmy, type Proforma1Data } from "@/lib/print/proforma-1"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** Indian grouping for whole share counts: 1,23,45,678 */
export const INDIAN_COUNT_FORMAT = "[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0"

// Column widths (points), in the proportions of the printed ledger
const WIDTHS = [62, 72, 80, 52, 46, 74, 56, 66, 46, 74, 56, 66, 46, 74, 56, 66, 40, 86, 44]
const LAST = WIDTHS.length - 1 // MergeAcross for a full-width cell

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#444444"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="10"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`
const COUNT = `<NumberFormat ss:Format="${xml(INDIAN_COUNT_FORMAT)}"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Top"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="13" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="memLbl">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="memNo">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="memName">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="txt">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="cnt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="amt">${FONT}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="totTxt">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totCnt">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${COUNT}</Style>
<Style ss:ID="totAmt">${FONT_B}<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>${BORDERS}${AMOUNT}</Style>
<Style ss:ID="gtTitle">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Center"/>${BORDERS}</Style>
<Style ss:ID="note"><Font ss:FontName="Calibri" ss:Size="9" ss:Italic="1"/></Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string, extra = "") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const empty = (style: string, n = 1) => `<Cell ss:StyleID="${style}"/>`.repeat(n)

/** No. and Value of a share quantity (empty cells when there is none). */
const qty = (q: P1Qty | null, bold: boolean) =>
  q ? num(q.count, bold ? "totCnt" : "cnt") + num(q.value, bold ? "totAmt" : "amt") : empty("txt", 2)

function rowXml(r: P1Row): string {
  return `<Row>${str(dmy(r.date), "txt")}${str(r.particulars, "txt")}${str(r.boardResolution, "txt")}${str(r.dayBookFolio, "txt")}` +
    `${qty(r.allotted, false)}${empty("txt", 2)}${qty(r.redeemed, false)}${empty("txt", 2)}${qty(r.balance, false)}${empty("txt", 2)}` +
    `${num(r.days, "cnt")}${num(r.products, "amt")}${str(r.initials, "txt")}</Row>`
}

function totalXml(m: Pick<P1Ledger, "allotted" | "redeemed" | "balance" | "products">): string {
  return `<Row>${empty("totTxt")}${str("Total", "totTxt")}${empty("totTxt", 2)}` +
    `${qty(m.allotted, true)}${empty("totTxt", 2)}${qty(m.redeemed, true)}${empty("totTxt", 2)}${qty(m.balance, true)}${empty("totTxt", 2)}` +
    `${empty("totTxt")}${num(m.products, "totAmt")}${empty("totTxt")}</Row>`
}

/** The whole workbook as an XML string. */
export function buildProforma1Workbook(d: Proforma1Data): string {
  const generatedOn = dateTime(d.generatedOn ?? new Date())
  const headRow = 6 // first heading row (1-based); the second and the column numbers follow it
  const down = (h: string) => str(h, "hdr", ` ss:MergeDown="1"`)
  const across = (h: string) => str(h, "hdr", ` ss:MergeAcross="1"`)
  const rows: string[] = [
    `<Row ss:Height="20">${str(d.societyName ?? "", "society", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row ss:Height="18">${str(PROFORMA1_TITLE, "title", ` ss:MergeAcross="${LAST}"`)}</Row>`,
    `<Row/>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="2"`)}</Row>`,
    `<Row>${str(`To : ${dmy(d.to)}`, "right", ` ss:Index="${LAST - 1}" ss:MergeAcross="2"`)}</Row>`,
    `<Row ss:Height="30">${down("Date")}${down("Particulars")}${down("No. & Date of Board Resolution")}${down("Day Book Folio No.")}` +
      `${across("Shares Allotted")}${down("Share Certificate Nos.")}${down("Distinctive Nos. of Shares Allotted")}` +
      `${across("Shares Redeemed")}${down("Share Certificate Nos.")}${down("Distinctive Nos. of Shares Redeemed")}` +
      `${across("Balance Shares")}${down("Share Certificate Nos.")}${down("Distinctive Nos. of Shares")}` +
      `${down("No. of Days")}${down("Products")}${down("Initials")}</Row>`,
    // Second heading row: only No. / Value under the three groups (other cells are merged from above)
    `<Row ss:Height="16">${[5, 9, 13].map((c) => str("No.", "hdr", ` ss:Index="${c}"`) + str("Value", "hdr")).join("")}</Row>`,
    `<Row>${WIDTHS.map((_, i) => `<Cell ss:StyleID="hdr"><Data ss:Type="Number">${i + 1}</Data></Cell>`).join("")}</Row>`,
  ]
  for (const m of d.members) {
    rows.push(
      `<Row>${str("Membership No.", "memLbl", ` ss:MergeAcross="3"`)}${str(m.membershipNo, "memNo", ` ss:MergeAcross="5"`)}` +
        `${str("Name:", "memLbl", ` ss:MergeAcross="1"`)}${str(m.name || "—", "memName", ` ss:MergeAcross="6"`)}</Row>`
    )
    for (const r of m.rows) rows.push(rowXml(r))
    rows.push(totalXml(m))
  }
  if (!d.members.length) rows.push(`<Row>${str("No share capital transactions for this period.", "txt", ` ss:MergeAcross="${LAST}"`)}</Row>`)

  // Grand Total – All Members: Particulars (columns 1–4), Share Count (5), Share Value (6)
  const t = d.total
  const gtRow = (label: string, q: P1Qty, bold: boolean) =>
    `<Row>${str(label, bold ? "totTxt" : "txt", ` ss:MergeAcross="3"`)}${num(q.count, bold ? "totCnt" : "cnt")}${num(q.value, bold ? "totAmt" : "amt")}</Row>`
  rows.push(`<Row/>`)
  rows.push(`<Row>${str(`Grand Total – All Members (${t.members} ${t.members === 1 ? "member" : "members"})`, "gtTitle", ` ss:MergeAcross="5"`)}</Row>`)
  rows.push(`<Row>${str("Particulars", "hdr", ` ss:MergeAcross="3"`)}${str("Share Count", "hdr")}${str("Share Value", "hdr")}</Row>`)
  rows.push(gtRow("Total Shares Allotted", t.allotted, false))
  rows.push(gtRow("Total Shares Redeemed", t.redeemed, false))
  rows.push(gtRow("Total Share Balance", t.balance, true))
  if (!d.faceValue) {
    rows.push(`<Row>${str("Share counts are not shown: the share face value is not configured for this branch (Settings › Configurations › Shares).", "note", ` ss:MergeAcross="${LAST}"`)}</Row>`)
  }
  rows.push(`<Row/>`)
  rows.push(`<Row>${str(`Generated On : ${generatedOn}`, "right", ` ss:Index="${LAST - 3}" ss:MergeAcross="3"`)}</Row>`)
  rows.push(`<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", ` ss:Index="${LAST - 3}" ss:MergeAcross="3"`)}</Row>`)

  const name = "Share Capital Ledger"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R${headRow}:R${headRow + 2}"/></Names>
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${w}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.25" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.35" x:Right="0.35" x:Top="0.4" x:Bottom="0.6" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
<FreezePanes/><SplitHorizontal>${headRow + 2}</SplitHorizontal><TopRowBottomPane>${headRow + 2}</TopRowBottomPane>
</WorksheetOptions>
</Worksheet>
</Workbook>`
}
