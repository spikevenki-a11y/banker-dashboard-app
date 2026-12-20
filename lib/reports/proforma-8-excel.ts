/**
 * Short Term Loan Ledger (Proforma 8) as an Excel workbook (SpreadsheetML 2003, .xls — as the
 * other Proforma reports), laid out like the printed sheet on columns A … L:
 *
 *   rows 1–4: society (B:L), title (B:L), "From Date : …" (L), "Scheme :" (A), scheme (F),
 *   "To : …" (L) — repeated on every printed page;
 *   per loan: the particulars (label A:C | value D:F | label G:I | value J:L), the deposit
 *   particulars and DPN, the signature line, the produce pledge table (A … L, numbered 1 … 12,
 *   with Total), the gold box, Details of Gold Jewels pledged (Sl. No. A | Particulars B:C |
 *   Nos. D), the weights (A … E), JEWELGOLDS VERIFIED BY (Date A | Name B:C | Signature D), the
 *   Gold Stock Register box, the crop disbursement table (A … K, numbered 1 … 11, with Total) and
 *   the ledger (A … K, Interest I:J over Due | Recd, numbered 1 … 10, with Total);
 *   with more than one loan, the summary of loans and its grand total; Generated On / By (L).
 *
 * Amounts are numbers (Indian grouping, two decimals, through the cell format); weights are
 * numbers with three decimals, counts whole numbers, dates Excel dates (dd-mm-yyyy) — quantity,
 * weight and money are separate cells and never added together. A4 landscape, one page wide,
 * "Page x of y".
 */
import {
  P8_CROP_HEADS,
  P8_LABELS,
  P8_LEDGER_NUMBERS,
  P8_NIL,
  P8_NONE,
  P8_PRODUCE_GROUPS,
  P8_PRODUCE_SUB,
  P8_SIGNATURE_LINE,
  P8_SUMMARY_TITLE,
  P8_TITLE,
  dateTime,
  dmy,
  gsrEntryText,
  type Proforma8Data,
} from "@/lib/print/proforma-8"
import { depositTypeLabel, type P8Loan } from "./proforma-8"
import { INDIAN_AMOUNT_FORMAT } from "./proforma-10-excel"

const xml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const BORDERS = `<Borders>${["Top", "Bottom", "Left", "Right"]
  .map((p) => `<Border ss:Position="${p}" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#808080"/>`)
  .join("")}</Borders>`
const FONT = `<Font ss:FontName="Calibri" ss:Size="10"/>`
const FONT_B = `<Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>`
const AMOUNT = `<NumberFormat ss:Format="${xml(INDIAN_AMOUNT_FORMAT)}"/>`
const TOP = `<Alignment ss:Horizontal="Left" ss:Vertical="Top" ss:WrapText="1"/>`
const RIGHT = `<Alignment ss:Horizontal="Right" ss:Vertical="Top"/>`

const STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal">${FONT}<Alignment ss:Vertical="Bottom"/></Style>
<Style ss:ID="society"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="title"><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="right">${FONT}<Alignment ss:Horizontal="Right"/></Style>
<Style ss:ID="lbl">${FONT_B}</Style>
<Style ss:ID="sch">${FONT_B}<Alignment ss:Horizontal="Center"/></Style>
<Style ss:ID="kL">${FONT_B}${TOP}${BORDERS}</Style>
<Style ss:ID="kV">${FONT}${TOP}${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="kR">${FONT}${RIGHT}${BORDERS}<NumberFormat ss:Format="@"/></Style>
<Style ss:ID="kA">${FONT}${RIGHT}${BORDERS}${AMOUNT}</Style>
<Style ss:ID="kD">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="kN">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="0"/></Style>
<Style ss:ID="kP">${FONT}${RIGHT}${BORDERS}<NumberFormat ss:Format="0.00"/></Style>
<Style ss:ID="hdr">${FONT_B}<Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>${BORDERS}</Style>
<Style ss:ID="cell">${FONT}${TOP}${BORDERS}</Style>
<Style ss:ID="date">${FONT}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}<NumberFormat ss:Format="dd\\-mm\\-yyyy"/></Style>
<Style ss:ID="amt">${FONT}${RIGHT}${BORDERS}${AMOUNT}</Style>
<Style ss:ID="cnt">${FONT}${RIGHT}${BORDERS}<NumberFormat ss:Format="0"/></Style>
<Style ss:ID="wt">${FONT}${RIGHT}${BORDERS}<NumberFormat ss:Format="0.000"/></Style>
<Style ss:ID="pct">${FONT}${RIGHT}${BORDERS}<NumberFormat ss:Format="0.00"/></Style>
<Style ss:ID="nil"><Font ss:FontName="Calibri" ss:Size="10" ss:Italic="1"/><Alignment ss:Horizontal="Left"/>${BORDERS}</Style>
<Style ss:ID="totL">${FONT_B}<Alignment ss:Horizontal="Left" ss:Vertical="Top"/>${BORDERS}</Style>
<Style ss:ID="totA">${FONT_B}${RIGHT}${BORDERS}${AMOUNT}</Style>
<Style ss:ID="totN">${FONT_B}${RIGHT}${BORDERS}<NumberFormat ss:Format="0"/></Style>
<Style ss:ID="totW">${FONT_B}${RIGHT}${BORDERS}<NumberFormat ss:Format="0.000"/></Style>
</Styles>`

const str = (v: unknown, style: string, extra = "") =>
  v === null || v === undefined || v === ""
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="String">${xml(v)}</Data></Cell>`
const num = (v: number | null | undefined, style: string, extra = "") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? `<Cell ss:StyleID="${style}"${extra}/>`
    : `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="Number">${v}</Data></Cell>`
const date = (iso: string | null | undefined, style = "date", extra = "") =>
  iso ? `<Cell ss:StyleID="${style}"${extra}><Data ss:Type="DateTime">${iso}T00:00:00.000</Data></Cell>` : `<Cell ss:StyleID="${style}"${extra}/>`
const across = (n: number) => ` ss:MergeAcross="${n}"`
const down = (n: number) => ` ss:MergeDown="${n}"`
const at = (col: number) => ` ss:Index="${col}"`
const blanks = (n: number, style = "cell") => Array.from({ length: n }, () => str("", style)).join("")
const row = (cells: string, height?: number) => `<Row${height ? ` ss:Height="${height}"` : ""}>${cells}</Row>`

// Characters per column A … L
const WIDTHS = [11, 15, 11, 11.5, 10.5, 10.5, 11.5, 10.5, 10.5, 11.5, 12.5, 14]
const LAST = WIDTHS.length

/** A particulars row: label A:C | value D:F | label G:I | value J:L (values given as ready cells). */
const kv = (l1: string, v1: string, l2: string, v2: string, height?: number) =>
  row(`${str(l1, "kL", across(2))}${v1}${l2 || v2 ? str(l2, "kL", across(2)) : `<Cell ss:Index="7"/>`}${v2}`, height)
const V = (v: string, s = "kV") => str(v, s, across(2))
const A = (v: number | null) => num(v, "kA", across(2))
const D = (iso: string | null) => date(iso, "kD", across(2))

function loanRows(l: P8Loan, schemeRow: boolean): string[] {
  const p = l.particulars
  const L = P8_LABELS
  const g = l.gold
  const out: string[] = []
  if (schemeRow) out.push(row(`${str("Scheme :", "lbl")}${str(l.schemeName, "sch", at(6))}`))

  // Particulars (Share Capital and Borrower Category in the reference's empty cells)
  out.push(
    kv(L.mNo, V(p.membershipNo, "kR"), L.loanNo, V(p.loanNo, "kR")),
    kv(L.name, V(p.name), L.sanctioned, A(p.sanctionedAmount)),
    kv(L.photo, V("(Affix Photo)"), L.share, A(p.shareCapital)),
    kv(L.maxBorrowing, A(p.maxBorrowingPower), L.category, V(p.borrowerCategory), 27),
    kv(L.sanctionDate, D(p.sanctionDate), L.rate, num(p.interestRate, "kP", across(2))),
    kv(L.crop, V(p.crop), L.dueDate, D(p.dueDate)),
    row(""),
    row(str(L.depositTitle, "lbl")),
  )
  for (const x of l.deposits.length ? l.deposits : [null]) {
    out.push(
      kv(L.depType, V(x ? [depositTypeLabel(x.type), x.accountNo ? `(${x.accountNo})` : ""].filter(Boolean).join(" ") : ""), L.depAmount, A(x ? x.amount : null)),
      kv(L.depDue, D(x ? x.maturityDate : null), L.rate, num(x ? x.interestRate : null, "kP", across(2))),
    )
  }
  out.push(
    kv(L.dpnNo, V(""), L.dpnDate, V("")),
    row(`${str(L.dpnAmount, "kL", across(2))}${V("")}`),
    row(""),
    row(`${str(P8_SIGNATURE_LINE[0], "Default")}${str(P8_SIGNATURE_LINE[1], "Default", at(3))}${str(P8_SIGNATURE_LINE[2], "Default", at(5))}`),
  )

  // Produce pledge (not recorded: empty rows, totals 0 — bags | weight | value kept apart)
  out.push(
    row(str(L.produceTitle, "lbl")),
    row(`${str("Date", "hdr", down(1))}${P8_PRODUCE_GROUPS.map((x) => str(x, "hdr", across(2))).join("")}${str("Signature of Borrower", "hdr", down(1))}${str("Initials of authorised person/s", "hdr", down(1))}`, 15),
    row(`${[0, 1, 2].map((k) => P8_PRODUCE_SUB.map((s, j) => str(s, "hdr", k === 0 && j === 0 ? at(2) : "")).join("")).join("")}`, 27),
    row(Array.from({ length: 12 }, (_, i) => num(i + 1, "hdr")).join("")),
    row(blanks(12)),
    row(blanks(12)),
    row(`${str("Total", "totL")}${[0, 1, 2].map(() => `${num(0, "totN")}${num(0, "totW")}${num(0, "totA")}`).join("")}${blanks(2)}`),
    row(""),
  )

  // Gold
  const appraisers = g ? [...new Set(g.verifiedBy.map((v) => v.name))] : []
  out.push(
    row(str(L.goldTitle, "lbl")),
    kv(L.goldSafe, D(g?.lodged ?? null), L.goldVerified, V(appraisers.length ? `Appraiser - ${appraisers.join(", ")}` : "")),
    kv(L.secretary, V(""), L.president, V("")),
    row(""),
    row(str(L.itemsTitle, "lbl")),
    row(`${str("Sl. No.", "hdr")}${str("Particulars", "hdr", across(1))}${str("Nos.", "hdr")}`),
  )
  const lines = g?.lines ?? []
  if (lines.length) for (const x of lines) out.push(row(`${num(x.sno, "cnt")}${str(x.particulars, "cell", across(1))}${num(x.nos, "cnt")}`))
  else out.push(row(`${blanks(1)}${str("", "cell", across(1))}${blanks(1)}`), row(`${blanks(1)}${str("", "cell", across(1))}${blanks(1)}`))
  out.push(
    row(""),
    row(`${str("Gross Weight gms", "hdr", down(1))}${str("Net Weight gms", "hdr", down(1))}${str("Value Rs.", "hdr", down(1))}${str("Amount of Loan", "hdr", across(1))}`, 15),
    row(`${str("Rs.", "hdr", at(4))}${str("% p.a.", "hdr")}`),
    g
      ? row(`${num(g.gross, "wt")}${num(g.net, "wt")}${num(g.value, "amt")}${num(g.loanAmount, "amt")}${num(g.rate, "pct")}`)
      : row(blanks(5)),
    row(""),
    row(str(L.verifiedTitle, "lbl")),
    row(`${str("Date", "hdr")}${str("Name", "hdr", across(1))}${str("Signature", "hdr")}`),
  )
  const verified = g?.verifiedBy ?? []
  if (verified.length) for (const v of verified) out.push(row(`${date(v.date)}${str(`${v.name} (Appraiser)`, "cell", across(1))}${blanks(1)}`))
  else out.push(row(`${blanks(1)}${str("", "cell", across(1))}${blanks(1)}`))
  out.push(
    row(""),
    kv(L.totalItems, g ? num(g.totalItems, "kN", across(2)) : V(""), L.gsrEntry, V(gsrEntryText(l))),
    kv(L.gsrBags, g ? num(g.bags, "kN", across(2)) : V(""), L.receivedBack, V(g?.released ? `Released on ${dmy(g.released)}` : "")),
    kv(L.signIssue, V(""), L.signDate, V(""), 27),
    row(""),
  )

  // Crop disbursement (not recorded: empty rows, totals 0)
  out.push(
    row(str(L.cropTitle, "lbl")),
    row(`${str("S. No.", "hdr", down(1))}${str("Name of the crop", "hdr", down(1))}${str("Extent of land", "hdr", across(1))}${P8_CROP_HEADS.map((h) => str(h, "hdr", down(1))).join("")}`, 15),
    row(`${str("Acre", "hdr", at(3))}${str("Cent", "hdr")}`),
    row(Array.from({ length: 11 }, (_, i) => num(i + 1, "hdr")).join("")),
    row(blanks(11)),
    row(blanks(11)),
    row(`${str("Total", "totL")}${blanks(3)}${P8_CROP_HEADS.map(() => num(0, "totA")).join("")}`),
    row(""),
  )

  // Ledger
  const heads = ["Date", "Particulars", "Debit", "Credit", "Balance", "No. of days", "Initials", "Products"]
  out.push(
    row(`${heads.map((h) => str(h, "hdr", down(1))).join("")}${str("Interest", "hdr", across(1))}${str("Initials", "hdr", down(1))}`, 15),
    row(`${str("Due", "hdr", at(9))}${str("Recd", "hdr")}`),
    row(P8_LEDGER_NUMBERS.map((n) => (n ? num(Number(n), "hdr") : str("", "hdr"))).join("")),
  )
  const R = l.ledger.rows
  if (!R.length) out.push(row(`${blanks(1)}${str(P8_NIL, "nil", across(9))}`))
  for (const r of R) {
    out.push(
      row(
        `${date(r.date)}${str(r.particulars, "cell")}${num(r.debit, "amt")}${num(r.credit, "amt")}${num(r.balance, "amt")}${num(r.days, "cnt")}` +
          `${str(r.initials, "cell")}${num(r.products, "amt")}${num(r.interestDue, "amt")}${num(r.interestRecd, "amt")}${str(r.interestInitials, "cell")}`
      )
    )
  }
  const T = l.ledger.totals
  out.push(
    row(`${blanks(1)}${str("Total", "totL")}${num(T.debit, "totA")}${num(T.credit, "totA")}${blanks(3)}${num(T.products, "totA")}${num(T.interestDue, "totA")}${num(T.interestRecd, "totA")}${blanks(1)}`),
  )
  return out
}

/** The whole workbook as an XML string. */
export function buildProforma8Workbook(d: Proforma8Data): string {
  const many = d.loans.length > 1
  const rows: string[] = [
    row(str(d.societyName ?? "", "society", `${at(2)}${across(LAST - 2)}`), 30),
    row(str(P8_TITLE, "title", `${at(2)}${across(LAST - 2)}`), 20),
    row(str(`From Date : ${dmy(d.from)}`, "right", at(LAST))),
    row(`${str("Scheme :", "lbl")}${str(many ? d.schemeName : d.loans[0]?.schemeName ?? d.schemeName, "sch", at(6))}${str(`To : ${dmy(d.to)}`, "right", at(LAST))}`),
    row(""),
  ]
  if (!d.loans.length) rows.push(row(str(P8_NONE, "nil", across(LAST - 1))))
  d.loans.forEach((l, i) => {
    if (i) rows.push(row(""), row(""))
    rows.push(...loanRows(l, many))
  })
  if (many) {
    const s = d.summary
    rows.push(
      row(""),
      row(str(`${P8_SUMMARY_TITLE}:`, "lbl")),
      row(["Loan No.", "Name of Borrower", "Scheme", "Opening Balance", "Debit", "Credit", "Closing Balance", "Interest Due", "Interest Recd", "Gold Bags", "Gold Items", "Net Weight gms"].map((h) => str(h, "hdr")).join(""), 27),
      ...d.loans.map((l) =>
        row(
          `${str(l.loanNo, "kR")}${str(l.particulars.name, "cell")}${str(l.schemeName, "cell")}${num(l.ledger.opening, "amt")}${num(l.ledger.totals.debit, "amt")}${num(l.ledger.totals.credit, "amt")}` +
            `${num(l.ledger.closing, "amt")}${num(l.ledger.totals.interestDue, "amt")}${num(l.ledger.totals.interestRecd, "amt")}${num(l.gold?.bags ?? null, "cnt")}${num(l.gold?.totalItems ?? null, "cnt")}${num(l.gold?.net ?? null, "wt")}`
        )
      ),
      row(
        `${str(`Grand Total (${s.loans} loans)`, "totL", across(2))}${num(s.opening, "totA")}${num(s.debit, "totA")}${num(s.credit, "totA")}${num(s.closing, "totA")}` +
          `${num(s.interestDue, "totA")}${num(s.interestRecd, "totA")}${num(s.goldBags, "totN")}${num(s.goldItems, "totN")}${num(s.goldNet, "totW")}`
      ),
    )
  }
  rows.push(
    row(""),
    row(""),
    row(str(`Generated On : ${dateTime(d.generatedOn ?? new Date())}`, "right", at(LAST))),
    row(str(`Generated By : ${d.generatedBy || "-"}`, "right", at(LAST))),
  )

  const name = "Proforma 8"
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${STYLES}
<Worksheet ss:Name="${name}">
<Names><NamedRange ss:Name="Print_Titles" ss:RefersTo="='${name}'!R1:R4"/></Names>
<Table>
${WIDTHS.map((w) => `<Column ss:Width="${Math.round(w * 5.6 + 5)}"/>`).join("")}
${rows.join("\n")}
</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
<PageSetup><Layout x:Orientation="Landscape" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Header x:Margin="0.3" xmlns:x="urn:schemas-microsoft-com:office:excel"/><Footer x:Margin="0.3" x:Data="&amp;CPage &amp;P of &amp;N" xmlns:x="urn:schemas-microsoft-com:office:excel"/><PageMargins x:Left="0.5" x:Right="0.5" x:Top="0.6" x:Bottom="0.6" xmlns:x="urn:schemas-microsoft-com:office:excel"/></PageSetup>
<FitToPage/>
<Print><FitWidth>1</FitWidth><FitHeight>0</FitHeight><PaperSizeIndex>9</PaperSizeIndex><ValidPrinterInfo/></Print>
</WorksheetOptions>
</Worksheet>
</Workbook>`
}
