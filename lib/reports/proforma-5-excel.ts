/**
 * Borrowings Ledger (Proforma 5) as an Excel workbook (SpreadsheetML 2003, .xls — as the other
 * Proforma reports), laid out like the bank's reference workbook on columns A … K (widths 16 × 9,
 * 14, 16):
 *
 *   rows 1–4: society (B:K), title (B:K), "From Date : …" (K), "Scheme :" (A), scheme (F, bold,
 *   centred), "To : …" (K) — repeated on every printed page;
 *   for each borrowing type: "Borrowings from:" (A:B) | lender (C:D) | "DCCB / (Other)" (E:F) |
 *   head and types (G:K); the PURPOSE table (A … I); the ledger headings (Interest over Due | Paid,
 *   the others over two rows), the numbers 1 … 11, the rows and Total;
 *   with more than one type the subtotal of each and the Grand Total; Generated On / By (K).
 *
 * Amounts are numbers in the Indian format with two decimals, rates are percentages, dates are
 * Excel dates (dd-mm-yyyy). A4 landscape, one page wide, "Page x of y".
 */
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"
import {
  LOANS_PER_TABLE,
  P5_FROM,
  P5_HEAD,
  P5_NIL,
  P5_OTHER,
  P5_PURPOSE,
  P5_TITLE,
  P5_UNITS,
  dateTime,
  dmy,
  headTotalText,
  type Proforma5Data,
} from "@/lib/print/proforma-5"
import type { P5Ledger, P5Totals } from "./proforma-5"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#808080"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="11"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`
const TOP_L = `<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>`
const TOP_R = `<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="boxB">${FONT_B}${TOP_L}${BORDERS}</Style>
<Style ss:ID="box">${FONT}${TOP_L}${BORDERS}</Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="num">${FONT_B}<Alignment ss:Horizontal="Center"/>${BORDERS}</Style>
<Style ss:ID="cell">${FONT}${TOP_L}${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="pdate">${FONT}${TOP_L}${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="pamt">${FONT}${TOP_L}${BORDERS}${AMOUNT}</Style>
<Style ss:ID="prate">${FONT}${TOP_L}${BORDERS}<NumberFormat ss:Format="0.00%"/></Style>
<Style ss:ID="amt">${FONT}${TOP_R}${BORDERS}${AMOUNT}</Style>
<Style ss:ID="int">${FONT}${TOP_R}${BORDERS}</Style>
<Style ss:ID="nil"><Font ss:FontName="Calibri" ss:Size="11" ss:Italic="1"/><Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}${TOP_L}${BORDERS}</Style>
<Style ss:ID="totN">${FONT_B}${TOP_R}${BORDERS}${AMOUNT}</Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string, extra = "") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string | null, style = "date") =>
  iso ? `<Cell ss:StyleID="${style}"><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : str("-", style === "date" ? "cell" : "cell")
const at = (col: number) => ` ss:Index="${col}"`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const down = ` ss:MergeDown="1"`

const totalRow = (label: string, t: P5Totals) =>
  `<Row>${str("", "totL")}${str(label, "totL")}${num(t.debit, "totN")}${num(t.credit, "totN")}${str("", "totL")}${str("", "totL")}${str("", "totL")}${num(t.products, "totN")}${num(t.interestDue, "totN")}${num(t.interestPaid, "totN")}${str("", "totL")}</Row>`

function ledgerRows(l: P5Ledger | null): string[] {
  const out: string[] = [
    `<Row>${str(P5_FROM, "boxB", across(1))}${str(l?.headName ?? "", "box", across(1))}${str(P5_OTHER, "boxB", across(1))}${str(l ? `${l.head}${l.types ? ` - ${l.types}` : ""}` : "", "box", across(4))}</Row>`,
    `<Row/>`,
  ]
  const loans = l?.loans ?? []
  for (let k = 0; k < Math.max(1, loans.length); k += LOANS_PER_TABLE) {
    const c = loans.slice(k, k + LOANS_PER_TABLE)
    const line = (label: string, f: (x: (typeof c)[number]) => string, h?: number) =>
      `<Row${h ? ` ss:Height="${h}"` : ""}>${str(label, "cell")}${Array.from({ length: LOANS_PER_TABLE }, (_, i) => (c[i] ? f(c[i]) : str("", "cell"))).join("")}</Row>`
    out.push(
      `<Row ss:Height="18">${str(P5_PURPOSE.head, "hdr")}${Array.from({ length: LOANS_PER_TABLE }, (_, i) => num(k + i + 1, "hdr")).join("")}</Row>`,
      line(P5_PURPOSE.loanNo, (x) => str(x.loanNo, "cell")),
      line(P5_PURPOSE.date, (x) => date(x.date, "pdate")),
      line(P5_PURPOSE.amount, (x) => num(x.amount, "pamt")),
      line(P5_PURPOSE.dueDates, (x) => str(x.dueDates, "cell")),
      line(P5_PURPOSE.rate, (x) => {
        const r = Number(String(x.rate).replace("%", ""))
        return Number.isFinite(r) ? num(Math.round(r * 100) / 10000, "prate") : str(x.rate, "cell")
      }),
      line(P5_PURPOSE.crop, (x) => str(x.crop, "cell"), 30),
      `<Row/>`
    )
  }
  out.push(
    `<Row ss:Height="18">${[P5_HEAD.date, P5_HEAD.particulars, P5_HEAD.debit, P5_HEAD.credit, P5_HEAD.balance, P5_HEAD.initials, P5_HEAD.days, P5_HEAD.products].map((h) => str(h, "hdr", down)).join("")}${str(P5_HEAD.interest, "hdr", across(1))}${str(P5_HEAD.remarks, "hdr", down)}</Row>`,
    `<Row ss:Height="18">${str(P5_HEAD.due, "hdr", at(9))}${str(P5_HEAD.paid, "hdr")}</Row>`,
    `<Row>${Array.from({ length: 11 }, (_, i) => num(i + 1, "num")).join("")}</Row>`
  )
  if (!l) out.push(`<Row>${str("", "cell")}${str(P5_NIL, "nil", across(9))}</Row>`)
  for (const r of l?.rows ?? []) {
    out.push(
      `<Row>${date(r.date)}${str(r.particulars, "cell")}${num(r.debit, "amt")}${num(r.credit, "amt")}${num(r.balance, "amt")}${str(r.initials, "cell")}${num(r.days, "int")}${num(r.products, "amt")}${num(r.interestDue, "amt")}${num(r.interestPaid, "amt")}${str(r.remarks, "cell")}</Row>`
    )
  }
  out.push(totalRow("Total", l ? l.totals : { debit: 0, credit: 0, products: 0, interestDue: 0, interestPaid: 0, otherCharges: 0 }), `<Row/>`)
  return out
}

/** The whole workbook as an XML string. */
export function buildProforma5Workbook(d: Proforma5Data): string {
  const rep = d.report
  const rows: string[] = [
    `<Row ss:Height="30">${str(d.societyName ?? "", "society", at(2) + across(9))}</Row>`,
    `<Row ss:Height="21.95">${str(P5_TITLE, "title", at(2) + across(9))}</Row>`,
    `<Row>${str(`From Date : ${dmy(d.from)}`, "right", at(11))}</Row>`,
    `<Row>${str("Scheme :", "lbl")}${str(d.schemeName, "sch", at(6))}${str(`To : ${dmy(d.to)}`, "right", at(11))}</Row>`,
    `<Row/>`,
  ]
  for (const l of rep.ledgers.length ? rep.ledgers : [null]) rows.push(...ledgerRows(l))
  if (rep.ledgers.length > 1) {
    for (const l of rep.ledgers) rows.push(totalRow(headTotalText(l.headName), l.totals))
    rows.push(totalRow("Grand Total", rep.grand), `<Row/>`)
  }
  rows.push(
    `<Row/>`,
    `<Row>${str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(11))}</Row>`,
    `<Row>${str(`Generated By : ${d.generatedBy || "-"}`, "right", at(11))}</Row>`
  )

  const name = "Proforma 5"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R4"/></Names>
<Table>
${P5_UNITS.map((w) => `<Column ss:Width="${Math.round(w * 6 + 5)}"/>`).join("")}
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
