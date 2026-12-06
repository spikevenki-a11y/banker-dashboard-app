/**
 * Loan Demand Notice — printed format, A4 portrait, Tamil, reproducing the society's
 * three notice forms ("Demand Notice Final.pdf"):
 *
 *   FIRST   முன் அறிவிப்பு நோட்டீஸ்   (pre-notice: the due date is approaching)
 *   SECOND  இரண்டாவது அறிவிப்பு      (second notice: pay within N days)
 *   AUCTION ஏல அறிவிப்பு             (arbitration notice, with the surety's name)
 *
 * One notice per member, one row per selected loan. Wording, labels and columns are
 * the reference's own; amounts are passed in (worked out by the Loan Collection dues
 * calculation as on the notice date) and only added up here for the Total column.
 * Anything missing prints blank, for hand-filling, as on the printed form.
 *
 * The same document is used for the on-screen preview, print (printHtml) and the PDF
 * (downloadHtmlAsPdf), which captures the `<section class="sheet">`.
 */
import { escapeHtml as esc } from "./print-html"

export type DemandNoticeType = "FIRST" | "SECOND" | "AUCTION"

export const DEMAND_NOTICE_TYPES: { value: DemandNoticeType; label: string; titleTa: string }[] = [
  { value: "FIRST", label: "First Notice (Pre-notice)", titleTa: "முன் அறிவிப்பு நோட்டீஸ்" },
  { value: "SECOND", label: "Second Notice", titleTa: "இரண்டாவது அறிவிப்பு" },
  { value: "AUCTION", label: "Auction Notice", titleTa: "ஏல அறிவிப்பு" },
]

export type DemandNoticeLoan = {
  loanNo: string
  /** YYYY-MM-DD */
  loanDate?: string | null
  /** YYYY-MM-DD */
  dueDate?: string | null
  principal: number
  interest: number
  penalInterest: number
  /** Other expenses (e.g. notice charges) entered for this notice; not stored */
  otherExpenses?: number
  sureties?: string[]
}

export type DemandNoticeData = {
  type: DemandNoticeType
  /** Society name for the first notice's heading (branch master) */
  societyName?: string
  /** Notice date, YYYY-MM-DD */
  noticeDate: string
  membershipNo: string
  memberName: string
  ledgerFolioNo?: string
  loans: DemandNoticeLoan[]
  /** Second notice: "pay within ___ days" (blank line when not given) */
  payWithinDays?: number | null
}

const amt = (n: number | undefined | null) =>
  Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const dmy = (iso?: string | null) => {
  if (!iso) return ""
  const [y, m, d] = iso.slice(0, 10).split("-")
  return d && m && y ? `${d}-${m}-${y}` : iso
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** Total column of each notice — only the amounts that notice's columns show. */
export function demandNoticeTotal(type: DemandNoticeType, l: DemandNoticeLoan): number {
  const other = Number(l.otherExpenses) || 0
  if (type === "FIRST") return r2(l.principal + l.interest)
  if (type === "SECOND") return r2(l.principal + l.interest + other)
  return r2(l.principal + l.interest + other + l.penalInterest)
}

// ── Pieces ───────────────────────────────────────────────────────────────────

/** Header label (Tamil, then English lines) */
const th = (...lines: string[]) => `<th>${lines.join("<br>")}</th>`

function headRows(d: DemandNoticeData): string {
  const nameRow = (label: string, name?: string) =>
    `<tr><td class="lbl">${label}</td><td class="sep">:</td><td>திரு/திருமதி. <span class="v">${esc(name ?? "")}</span></td></tr>`
  const noLabel = d.type === "AUCTION" ? "உறுப்பினர் எண் ()" : "உறுப்பினர் எண்"
  const sureties = Array.from(new Set(d.loans.flatMap((l) => l.sureties ?? [])))
  return `
  <div class="date">நாள்&nbsp;&nbsp;:&nbsp;&nbsp;<span class="v">${esc(dmy(d.noticeDate))}</span></div>
  <table class="who ${d.type === "AUCTION" ? "tight" : ""}">
    <tr><td class="lbl">${noLabel}</td><td class="sep">:</td><td><span class="v">${esc(d.membershipNo)}</span></td></tr>
    ${nameRow("உறுப்பினர் பெயர்", d.memberName)}
    ${d.type === "AUCTION" ? nameRow("பிணையதாரர் பெயர்", sureties.join(", ")) : ""}
  </table>`
}

function firstNotice(d: DemandNoticeData): string {
  const rows = d.loans
    .map(
      (l) => `<tr><td class="c">${esc(l.loanNo)}</td><td class="c">${esc(dmy(l.loanDate))}</td>
      <td class="r">${amt(l.principal)}</td><td class="r">${amt(l.interest)}</td>
      <td class="r">${amt(demandNoticeTotal("FIRST", l))}</td><td class="c">${esc(dmy(l.dueDate))}</td></tr>`
    )
    .join("")
  return `
  <div class="society">${esc(d.societyName ?? "")}</div>
  <div class="title-wrap"><div class="title-box first">முன் அறிவிப்பு நோட்டீஸ்</div></div>
  ${headRows(d)}
  <p class="para">தாங்கள் இச்சங்கத்தில் பெற்ற நகைக் / பிணையக் கடன்களுக்கான தவணை தேதி முடிவடைகிறது. அதன் விவரம் பின்வருமாறு</p>
  <table class="dues first">
    <colgroup><col style="width:15%"><col style="width:17%"><col style="width:17%"><col style="width:15%"><col style="width:17%"><col style="width:19%"></colgroup>
    <thead><tr>${th("கடன் எண்", "(Loan No.)")}${th("கடன் தேதி", "(Loan Date)")}${th("அசல்", "(Principal)")}${th("வட்டி", "(Interest)")}${th("மொத்தம்", "(Total)")}${th("தவணை தேதி", "(Due Date)")}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <p class="para">மேற்படி தாங்கள் பெற்ற கடன் தொகையை அசல் மற்றும் வட்டியுடன் தவணைத் தேதிக்கு முன்பாக முழுமையாக திருப்பி செலுத்துமாறு கேட்டுக்கொள்கிறோம்.</p>
  <div class="secretary">செயலாளர்</div>`
}

function secondNotice(d: DemandNoticeData): string {
  const rows = d.loans
    .map(
      (l) => `<tr><td class="c">${esc(d.ledgerFolioNo ?? "")}</td><td class="c">${esc(l.loanNo)}</td><td class="c">${esc(dmy(l.loanDate))}</td>
      <td class="r">${amt(l.principal)}</td><td class="r">${amt(l.interest)}</td><td class="r">${amt(l.otherExpenses)}</td>
      <td class="r">${amt(demandNoticeTotal("SECOND", l))}</td></tr>`
    )
    .join("")
  const days =
    d.payWithinDays && d.payWithinDays > 0
      ? `<span class="fill">${esc(d.payWithinDays)}</span>`
      : `<span class="fill"></span>`
  return `
  <div class="title-wrap"><div class="title-box second">இரண்டாவது அறிவிப்பு</div></div>
  ${headRows(d)}
  <p class="para">தாங்கள் இச்சங்கத்தில் பெற்ற நகைக் கடன்/பிணையக் கடன்களுக்கான தவணை தேதி முடிவடைந்துள்ளது. அதன் விவரம் பின்வருமாறு</p>
  <table class="dues">
    <colgroup><col style="width:10%"><col style="width:16%"><col style="width:15%"><col style="width:13%"><col style="width:12.5%"><col style="width:20.5%"><col style="width:13%"></colgroup>
    <thead><tr>${th("L.F.No.")}${th("கடன் எண்", "(Loan No.)")}${th("கடன்", "தேதி", "(Loan Date)")}${th("அசல்", "ரூ.", "(Principal)")}${th("வட்டி", "ரூ.", "(Interest)")}${th("இதர", "செலவுகள் ரூ.", "(Other", "Expenses)")}${th("மொத்தம்", "ரூ.", "(Total)")}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <p class="para">மேற்படி கடன் தொகை முழுவதையும் இந்த நோட்டீஸ் கண்ட ${days}. நாட்களுக்குள் திருப்பி செலுத்த வேண்டும். அவ்வாறு செலுத்தத் தவறினால் தங்கள் மீது சட்டப்பூர்வமான ஏல / வசூல் நடவடிக்கையை தொடங்க நேரிடும் என்பதை இதன் மூலம் தெரிவித்துக்கொள்கிறோம்.</p>
  <div class="secretary tall">செயலாளர்</div>
  <div class="note-rule"></div>
  <div class="note">குறிப்பு : இந்த அறிவிப்புக்கான செலவு தங்களைச் சேர்ந்ததாகும்.</div>`
}

function auctionNotice(d: DemandNoticeData): string {
  const rows = d.loans
    .map(
      (l) => `<tr><td class="c">${esc(d.ledgerFolioNo ?? "")}</td><td class="c">${esc(l.loanNo)}</td><td class="c">${esc(dmy(l.loanDate))}</td>
      <td class="c">${esc(dmy(l.dueDate))}</td><td class="r">${amt(l.principal)}</td><td class="r">${amt(l.interest)}</td>
      <td class="r">${amt(l.otherExpenses)}</td><td class="r">${amt(l.penalInterest)}</td>
      <td class="r">${amt(demandNoticeTotal("AUCTION", l))}</td></tr>`
    )
    .join("")
  return `
  <div class="title-wrap"><div class="title-box auction">ஏல அறிவிப்பு</div></div>
  ${headRows(d)}
  <p class="para">தாங்கள் இச்சங்கத்தில் மேலே <u>குறிப்பிட்டுள்ள </u>பிணையதாரருடன் சேர்ந்து பெற்றுள்ள கடன் தொகைக்கான தவணைத் தேதி முடிவடைந்துள்ளது. இந்த அறிவிப்பு கண்ட உடன் / 7 தினங்களுக்குள் பின்வரும் தொகையைக் கட்டத் தவறினால், தங்கள் மீது 1983–ம் வருட கூட்டுறவு சங்கங்களின் சட்டம் விதி எண் 30, பிரிவு எண்.90–ன் படி தாவா நடவடிக்கை (ஆர்பிட்ரேஸன்) மேற்கொள்ளப்பட்டு கடன் தொகை வசூல் செய்யப்படும் என்பதை இதன் மூலம் தெரியப்படுத்துகிறோம்.</p>
  <div class="caption">கடன் நிலுவை விவரம்</div>
  <table class="dues auction">
    <colgroup><col style="width:8%"><col style="width:8%"><col style="width:11%"><col style="width:11%"><col style="width:13%"><col style="width:11%"><col style="width:13%"><col style="width:10%"><col style="width:15%"></colgroup>
    <thead><tr>${th("L.F.No.")}${th("கடன்", "எண்", "(Loan", "No.)")}${th("கடன்", "தேதி", "(Loan", "Date)")}${th("தவணை", "தேதி", "(Due", "Date)")}${th("அசல்", "ரூ.", "(Principal)")}${th("வட்டி", "ரூ.", "(Interest)")}${th("இதர", "செலவுகள்", "ரூ. (Other", "Expenses)")}${th("அபராத", "வட்டி", "(Penal", "Interest)")}${th("மொத்த", "கடன்", "தொகை", "ரூ.", "(Total", "Loan", "Amount)")}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="secretary tall">செயலாளர்</div>
  <div class="note-rule"></div>
  <div class="note">குறிப்பு : இந்த அறிவிப்புக்கான செலவு தங்களைச் சேர்ந்ததாகும்.</div>`
}

const STYLE = `<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body {
    font-family: "Noto Sans Tamil", "Latha", "Nirmala UI", "Vijaya", Arial, sans-serif;
    font-size: 10.5pt; line-height: 1.45; color: #000; background: #fff;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  /* The sheet is the printable area (A4 less the 12 mm page margins); the PDF captures
     exactly this element, so its inner spacing lives on .page, never on the sheet */
  .page { padding: 14mm 10mm 0; }
  .v { font-weight: 600; }

  .society { text-align: center; font-weight: 700; font-size: 11.5pt; text-decoration: underline; margin: 0 0 14mm; }
  .title-wrap { text-align: center; margin-bottom: 9mm; }
  .title-box { display: inline-block; border: 1px solid #000; font-weight: 700; font-size: 12pt;
               text-decoration: underline; padding: 0.6mm 4mm; }
  .title-box.second { min-width: 63%; }
  .title-box.auction { padding: 2mm 5mm; }

  .date { text-align: right; padding-right: 14mm; font-weight: 600; margin-bottom: 7mm; }
  .who { border-collapse: collapse; margin-bottom: 9mm; font-weight: 600; }
  .who td { border: 0; padding: 0 0 9mm; vertical-align: top; }
  .who .lbl { white-space: nowrap; min-width: 40mm; padding-right: 2mm; }
  .who .sep { padding-right: 1.5mm; }
  .who.tight td { padding-bottom: 3mm; }
  .who.tight { margin-bottom: 4mm; }

  .para { text-align: justify; text-indent: 12mm; line-height: 2.1; margin: 0 0 4mm; font-weight: 600; }
  .fill { display: inline-block; min-width: 30mm; border-bottom: 1px solid #000; text-align: center; text-indent: 0; line-height: 1.2; }
  .caption { font-weight: 600; margin: 2mm 0 2mm; }

  table.dues { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 1mm 0 3mm; }
  .dues th, .dues td { border: 1px solid #000; padding: 1mm 1.2mm; vertical-align: top; overflow-wrap: anywhere; }
  .dues th { font-weight: 600; text-align: center; font-size: 10pt; line-height: 1.45; }
  .dues td { height: 9mm; font-size: 10pt; }
  /* Nine columns: a little wider than the text, as on the printed form */
  table.dues.auction { width: calc(100% + 8mm); }
  .dues.auction th, .dues.auction td { font-size: 9pt; padding: 1mm 0.8mm; }
  .dues td.r, .dues td.c { white-space: nowrap; overflow-wrap: normal; }
  .c { text-align: center; }
  .r { text-align: right; }
  tr { break-inside: avoid; page-break-inside: avoid; }

  .secretary { text-align: right; padding-right: 8mm; font-weight: 700; margin-top: 16mm; }
  .secretary.tall { margin-top: 26mm; }
  .note-rule { border-top: 1px solid #000; margin: 24mm 6mm 3mm 0; }
  .note { font-weight: 600; }

  /* On-screen preview: the sheet on an A4 page (the page margin is the paper's padding) */
  @media screen {
    body { background: #e5e7eb; padding: 6mm 0; }
    .paper { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 12mm; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.3); }
  }
</style>`

export function buildDemandNoticeHtml(d: DemandNoticeData): string {
  const body = d.type === "FIRST" ? firstNotice(d) : d.type === "SECOND" ? secondNotice(d) : auctionNotice(d)
  const title = DEMAND_NOTICE_TYPES.find((t) => t.value === d.type)?.label ?? "Demand Notice"
  return `<!doctype html>
<html lang="ta"><head><meta charset="utf-8">
<title>${esc(`Loan Demand Notice - ${title} - ${d.membershipNo}`)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Tamil:wght@400;600;700&display=block" rel="stylesheet">
${STYLE}
</head><body>
<div class="paper"><section class="sheet"><div class="page">${body}
</div></section></div>
</body></html>`
}
