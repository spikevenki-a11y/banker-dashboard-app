/**
 * MIS Annexure V – Medium and Long Term Loans Issued During the Year According to Categories of
 * Borrowers: the calculation, kept free of the database so it can be tested on its own.
 *
 * What counts as an MT / LT loan issued
 *   • A loan whose scheme is classified Medium Term or Long Term in the loan scheme configuration
 *     (loan_schemes.loan_type). No tenure threshold and no scheme name is used: a scheme called
 *     "Medium Term Jewel Loan" whose loan type is Gold Loan is not an MT loan here.
 *   • The amount is what was disbursed (loan_transaction_details, DISBURSEMENT), never the
 *     sanctioned amount, dated by the disbursement date.
 *   • Only disbursements whose voucher has been passed count: Loan Disbursement opens a GL voucher
 *     (gl_batches, same branch, business date and voucher number) and Verify Vouchers either
 *     approves it (COMPLETED) or rejects it (REJECTED). Pending, rejected and disbursements with no
 *     voucher at all (e.g. migrated history) are left out and reported.
 *   • No.: each loan is counted once, in the period of its first passed disbursement. Amt.: every
 *     passed disbursement made in the period, so a later tranche adds to the amount without
 *     counting the loan again.
 *
 * Purpose rows: the purpose recorded on the loan application (loan_applications.loan_purpose,
 * which holds the loan_purpose_master id; older rows hold the name) is matched to the purpose
 * master, and the purpose master name to an Annexure row through A5_PURPOSE_MAP below. A loan
 * whose purpose is missing, not in the master, or not mapped is not put in any row: it is listed
 * as "not classified" and the totals reconcile with it.
 *
 * Borrower categories, from the member's own record (customers, through the membership):
 *   SC/ST       caste category SC or ST (Member enrolment: caste category)
 *   Minorities  religion Christianity, Islam, Buddhism or Sikhism (the religions of the member
 *               form that are notified minority communities; Jainism / Zoroastrianism also count)
 *   Women       gender female
 * Not recorded anywhere in the application, so shown "N.A." and never inferred: SF/MF (and so
 * Others = Total − SF/MF), Share croppers / Oral lessees / Tenant farmers, SHGs, and the
 * "Of the Grand Total" rows (Under SGSY, Other Govt. Sponsored Programmes).
 *
 * Amounts are kept in paise; they are shown in Rs.'000 only when displayed or exported.
 */

export type A5RowKey = "MI" | "LD" | "FM" | "PH" | "AH" | "FI" | "FO" | "SM" | "OA" | "NF" | "HO" | "OP"

export type A5CellKey = "sfmf" | "others" | "total" | "scst" | "minorities" | "women" | "sharecroppers" | "shg"

/** The eight column pairs (columns 3 … 18), in order. */
export const A5_CELLS: { key: A5CellKey; label: string; recorded: boolean }[] = [
  { key: "sfmf", label: "SF/MF", recorded: false },
  { key: "others", label: "Others", recorded: false },
  { key: "total", label: "Total", recorded: true },
  { key: "scst", label: "SC/ST", recorded: true },
  { key: "minorities", label: "Minorities", recorded: true },
  { key: "women", label: "Women", recorded: true },
  { key: "sharecroppers", label: "Share croppers / Oral Lessees / Tenant Farmers", recorded: false },
  { key: "shg", label: "SHGs", recorded: false },
]

export const A5_SECTIONS: { no: string; label: string; total: string; rows: { key: A5RowKey; label: string }[] }[] = [
  {
    no: "I",
    label: "Term Loans - Agriculture and allied",
    total: "Total (A)",
    rows: [
      { key: "MI", label: "Minor Irrigation" },
      { key: "LD", label: "Land Development" },
      { key: "FM", label: "Farm Mechanisation" },
      { key: "PH", label: "Plantation / Horticulture" },
      { key: "AH", label: "Animal Husbandry - (DD / Poultry / Sheep / Goat / Piggery, etc.)" },
      { key: "FI", label: "Fisheries" },
      { key: "FO", label: "Forestry and Wasteland Development" },
      { key: "SM", label: "Storage and Market yards" },
      { key: "OA", label: "Other agricultural and allied activities (Solar Fencing / Dryer)" },
    ],
  },
  {
    no: "II",
    label: "Term Loans - Non Agriculture",
    total: "Grand Total (B)",
    rows: [
      { key: "NF", label: "Non Farm Sector Advances" },
      { key: "HO", label: "Housing" },
      { key: "OP", label: "Other Priority Sector Advances (excluding housing)" },
    ],
  },
]
export const A5_TOTAL_AB = { no: "III", label: "Total (A + B)" }
export const A5_OF_GRAND_TOTAL = { no: "IV", label: "Of the Grand Total", rows: ["Under SGSY", "Other Govt. Sponsored Programmes"] }

export const A5_ROW_LABEL: Record<A5RowKey, string> = Object.fromEntries(
  A5_SECTIONS.flatMap((s) => s.rows.map((r) => [r.key, r.label]))
) as Record<A5RowKey, string>

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ")

/**
 * Loan purpose master name → Annexure V row. Only purposes that name the Annexure activity are
 * mapped; personal / consumption purposes (Family expenses, Marriage, Medical, Education,
 * Consumer goods, Others) and "SHG" (a kind of borrower, not an activity) are left unmapped and
 * reported, rather than being forced into a row.
 */
export const A5_PURPOSE_MAP: Record<string, A5RowKey> = {
  irrigation: "MI",
  "land development": "LD",
  tractor: "FM",
  "farm machinery": "FM",
  horticulture: "PH",
  dairy: "AH",
  "sheep/goat": "AH",
  poultry: "AH",
  "other livestock": "AH",
  fisheries: "FI",
  solar: "OA",
  sericulture: "OA",
  "value addition": "OA",
  agriculture: "OA",
  business: "NF",
  "load auto": "NF",
  "rental car": "NF",
  "house repair": "HO",
}

export const rowOfPurpose = (purposeName: string | null | undefined): A5RowKey | null => A5_PURPOSE_MAP[norm(purposeName)] ?? null

// ── Scheme scope ─────────────────────────────────────────────────────────────

export type A5Term = "MT" | "LT"
/** MT / LT from the scheme's configured loan type (Medium Term / Long Term), nothing else. */
export function termOfLoanType(loanType: string | null | undefined): A5Term | null {
  const t = norm(loanType).replace(/[_-]+/g, " ")
  if (t === "medium term") return "MT"
  if (t === "long term") return "LT"
  return null
}

/** Scheme filter: all MT and LT schemes, one term, or one scheme (by id). */
export type A5SchemeFilter = { kind: "ALL" } | { kind: "TERM"; term: A5Term } | { kind: "SCHEME"; schemeId: number; schemeName: string }

export function parseSchemeParam(v: string | null | undefined): { kind: "ALL" } | { kind: "TERM"; term: A5Term } | { kind: "SCHEME"; schemeId: number } | null {
  const s = String(v ?? "").trim().toUpperCase()
  if (!s || s === "ALL") return { kind: "ALL" }
  if (s === "MT" || s === "LT") return { kind: "TERM", term: s }
  if (/^\d{1,9}$/.test(s)) return { kind: "SCHEME", schemeId: Number(s) }
  return null
}

export function schemeText(f: A5SchemeFilter): string {
  if (f.kind === "TERM") return f.term === "MT" ? "MT Loans" : "LT Loans"
  if (f.kind === "SCHEME") return f.schemeName
  return "MT / LT Loans"
}

// ── Period ───────────────────────────────────────────────────────────────────

/** First day of the financial year (1 April) that contains an ISO date. */
export function fyStart(iso: string): string {
  const [y, m] = iso.split("-").map(Number)
  return `${m >= 4 ? y : y - 1}-04-01`
}

export const isMonthEnd = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate() === d
}

const dmy = (iso: string) => {
  const [y, m, d] = iso.split("-")
  return `${d}-${m}-${y}`
}

/** "For The Month Ended : dd-mm-yyyy" for a financial year to a month end, otherwise the period. */
export function periodText(from: string, to: string): string {
  return from === fyStart(to) && isMonthEnd(to) ? `For The Month Ended : ${dmy(to)}` : `For The Period : ${dmy(from)} to ${dmy(to)}`
}

// ── Input ────────────────────────────────────────────────────────────────────

export type A5Disbursement = {
  /** loan_transaction_details.id */
  id: string
  loanNo: string
  date: string
  amount: number
  /** Status of the disbursement voucher (gl_batches), null when no voucher was found */
  voucherStatus: string | null
  voucherNo: string | null
  /** Date of the loan's first passed disbursement (any period), null if none */
  firstPassedDate: string | null
  schemeId: number
  schemeName: string
  loanType: string
  /** loan_applications.loan_purpose as recorded */
  purposeRecorded: string | null
  /** Matching loan_purpose_master entry, if any */
  purposeId: number | null
  purposeName: string | null
  membershipNo: string | null
  borrowerName: string | null
  customerType: string | null
  gender: string | null
  casteCategory: string | null
  religion: string | null
}

// ── Output ───────────────────────────────────────────────────────────────────

export type A5Cell = { no: number; paise: number }
/** null = not recorded (N.A.) */
export type A5Cells = Record<A5CellKey, A5Cell | null>

export type A5Line =
  | { kind: "section"; no: string; label: string }
  | { kind: "row"; no: string; key: A5RowKey | null; label: string; cells: A5Cells }
  | { kind: "total"; no: string; label: string; cells: A5Cells }

export type A5Loan = {
  loanNo: string
  row: A5RowKey | null
  schemeName: string
  term: A5Term
  purpose: string
  membershipNo: string
  borrowerName: string
  /** Passed disbursements of the loan in the period, in paise */
  paise: number
  /** Counted in No. (first passed disbursement in the period) */
  counted: boolean
  firstPassedDate: string | null
  scst: boolean | null
  minority: boolean | null
  woman: boolean | null
}

export type A5Excluded = { reason: "PENDING" | "REJECTED" | "NO_VOUCHER"; loanNo: string; date: string; paise: number; voucherNo: string | null; voucherStatus: string | null }

export type A5Report = {
  lines: A5Line[]
  loans: A5Loan[]
  unclassified: (A5Loan & { why: string })[]
  excluded: A5Excluded[]
  /** Passed MT / LT disbursements in the period (all loans) — the reconciliation control */
  control: A5Cell
  reconciled: boolean
  /** Category data that is missing on the loans counted */
  gaps: { caste: number; gender: number; religion: number }
  notes: string[]
}

const NA = null
const zero = (): A5Cell => ({ no: 0, paise: 0 })
const emptyCells = (): A5Cells => ({ sfmf: NA, others: NA, total: zero(), scst: zero(), minorities: zero(), women: zero(), sharecroppers: NA, shg: NA })
const naCells = (): A5Cells => ({ sfmf: NA, others: NA, total: NA, scst: NA, minorities: NA, women: NA, sharecroppers: NA, shg: NA })

const toPaise = (n: number) => Math.round((Number(n) || 0) * 100)

const MINORITY_RELIGIONS = new Set(["christianity", "christian", "islam", "muslim", "buddhism", "buddhist", "sikhism", "sikh", "jainism", "jain", "zoroastrianism", "parsi"])
const MAJORITY_RELIGIONS = new Set(["hinduism", "hindu"])

/** true / false from the recorded value; null when it is not recorded (or not understood). */
export function isScSt(caste: string | null | undefined): boolean | null {
  const c = norm(caste).toUpperCase()
  if (!c || c === "N/A" || c === "NA") return null
  return c === "SC" || c === "ST"
}
export function isMinority(religion: string | null | undefined): boolean | null {
  const r = norm(religion)
  if (!r) return null
  if (MINORITY_RELIGIONS.has(r)) return true
  if (MAJORITY_RELIGIONS.has(r)) return false
  return null
}
export function isWoman(gender: string | null | undefined): boolean | null {
  const g = norm(gender)
  if (!g) return null
  return g === "female" || g === "f" || g === "woman"
}

function add(cells: A5Cells, key: A5CellKey, no: number, paise: number) {
  const c = cells[key]
  if (!c) return
  c.no += no
  c.paise += paise
}

function addCells(into: A5Cells, from: A5Cells) {
  for (const k of Object.keys(into) as A5CellKey[]) {
    const f = from[k]
    if (f) add(into, k, f.no, f.paise)
  }
}

const rupees = (paise: number) => (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function buildAnnexure5(input: A5Disbursement[], from: string, to: string): A5Report {
  // Each disbursement once; only MT / LT schemes in the period
  const seen = new Set<string>()
  const rows = input.filter((d) => {
    if (seen.has(d.id)) return false
    seen.add(d.id)
    return termOfLoanType(d.loanType) !== null && d.date >= from && d.date <= to
  })

  const excluded: A5Excluded[] = []
  const byLoan = new Map<string, A5Disbursement[]>()
  for (const d of rows) {
    const st = String(d.voucherStatus ?? "").trim().toUpperCase()
    if (st !== "COMPLETED") {
      excluded.push({
        reason: !st ? "NO_VOUCHER" : st === "REJECTED" ? "REJECTED" : "PENDING",
        loanNo: d.loanNo,
        date: d.date,
        paise: toPaise(d.amount),
        voucherNo: d.voucherNo,
        voucherStatus: d.voucherStatus,
      })
      continue
    }
    const list = byLoan.get(d.loanNo) ?? []
    list.push(d)
    byLoan.set(d.loanNo, list)
  }

  const loans: A5Loan[] = []
  const unclassified: (A5Loan & { why: string })[] = []
  for (const [loanNo, list] of byLoan) {
    const d = list[0]
    const paise = list.reduce((t, x) => t + toPaise(x.amount), 0)
    const first = d.firstPassedDate ?? list.map((x) => x.date).sort()[0]
    const row = rowOfPurpose(d.purposeName)
    const loan: A5Loan = {
      loanNo,
      row,
      schemeName: d.schemeName,
      term: termOfLoanType(d.loanType)!,
      purpose: d.purposeName ?? String(d.purposeRecorded ?? "").trim(),
      membershipNo: String(d.membershipNo ?? ""),
      borrowerName: String(d.borrowerName ?? ""),
      paise,
      counted: first >= from && first <= to,
      firstPassedDate: first,
      scst: isScSt(d.casteCategory),
      minority: isMinority(d.religion),
      woman: norm(d.customerType) === "organization" ? false : isWoman(d.gender),
    }
    if (row) loans.push(loan)
    else {
      const recorded = String(d.purposeRecorded ?? "").trim()
      const why = !recorded
        ? "No purpose recorded on the loan application"
        : !d.purposeName
          ? `Purpose "${recorded}" is not in the loan purpose master`
          : `Purpose "${d.purposeName}" is not mapped to an Annexure V row`
      unclassified.push({ ...loan, why })
    }
  }
  const order = (a: A5Loan, b: A5Loan) => (a.firstPassedDate ?? "").localeCompare(b.firstPassedDate ?? "") || a.loanNo.localeCompare(b.loanNo, undefined, { numeric: true })
  loans.sort(order)
  unclassified.sort(order)

  // Rows, section totals, Total (A + B)
  const rowCells = new Map<A5RowKey, A5Cells>()
  for (const s of A5_SECTIONS) for (const r of s.rows) rowCells.set(r.key, emptyCells())
  for (const l of loans) {
    const c = rowCells.get(l.row!)!
    const n = l.counted ? 1 : 0
    add(c, "total", n, l.paise)
    if (l.scst) add(c, "scst", n, l.paise)
    if (l.minority) add(c, "minorities", n, l.paise)
    if (l.woman) add(c, "women", n, l.paise)
  }

  const lines: A5Line[] = []
  const grand = emptyCells()
  for (const s of A5_SECTIONS) {
    lines.push({ kind: "section", no: s.no, label: s.label })
    const sub = emptyCells()
    s.rows.forEach((r, i) => {
      const c = rowCells.get(r.key)!
      addCells(sub, c)
      lines.push({ kind: "row", no: String(i + 1), key: r.key, label: r.label, cells: c })
    })
    addCells(grand, sub)
    lines.push({ kind: "total", no: "", label: s.total, cells: sub })
  }
  lines.push({ kind: "total", no: A5_TOTAL_AB.no, label: A5_TOTAL_AB.label, cells: grand })
  lines.push({ kind: "section", no: A5_OF_GRAND_TOTAL.no, label: A5_OF_GRAND_TOTAL.label })
  A5_OF_GRAND_TOTAL.rows.forEach((label, i) => lines.push({ kind: "row", no: String(i + 1), key: null, label, cells: naCells() }))

  // Reconciliation: Total (A + B) + not classified = every passed MT / LT disbursement
  const all = [...loans, ...unclassified]
  const control: A5Cell = { no: all.filter((l) => l.counted).length, paise: all.reduce((t, l) => t + l.paise, 0) }
  const direct = rows.filter((d) => String(d.voucherStatus ?? "").trim().toUpperCase() === "COMPLETED").reduce((t, d) => t + toPaise(d.amount), 0)
  const uncl = unclassified.reduce((t, l) => t + l.paise, 0)
  const unclNo = unclassified.filter((l) => l.counted).length
  const total = grand.total!
  const reconciled = total.paise + uncl === direct && control.paise === direct && total.no + unclNo === control.no

  const counted = loans.filter((l) => l.counted || l.paise > 0)
  const gaps = {
    caste: counted.filter((l) => l.scst === null).length,
    gender: counted.filter((l) => l.woman === null).length,
    religion: counted.filter((l) => l.minority === null).length,
  }

  const notes: string[] = []
  if (unclassified.length)
    notes.push(
      `${unclassified.length} MT / LT loan(s) disbursed in the period (Rs. ${rupees(uncl)}) are not shown in any purpose row because their purpose is missing or not mapped to an Annexure V row; they are listed below.`
    )
  const ex = (r: A5Excluded["reason"]) => excluded.filter((e) => e.reason === r)
  const exNote = (r: A5Excluded["reason"], what: string) => {
    const l = ex(r)
    if (l.length) notes.push(`${l.length} disbursement(s) of Rs. ${rupees(l.reduce((t, e) => t + e.paise, 0))} ${what}, and are not included.`)
  }
  exNote("PENDING", "are awaiting voucher verification")
  exNote("REJECTED", "were rejected in Verify Vouchers")
  exNote("NO_VOUCHER", "have no disbursement voucher in the books (e.g. migrated history) to confirm they were posted")
  if (gaps.caste) notes.push(`Caste category is not recorded for ${gaps.caste} borrower(s); they are not counted under SC/ST.`)
  if (gaps.gender) notes.push(`Gender is not recorded for ${gaps.gender} borrower(s); they are not counted under Women.`)
  if (gaps.religion) notes.push(`Religion is not recorded for ${gaps.religion} borrower(s); they are not counted under Minorities.`)
  const later = loans.concat(unclassified).filter((l) => !l.counted)
  if (later.length) notes.push(`${later.length} loan(s) were first disbursed before the period; their disbursements in the period are in Amt. but the loans are not counted again in No.`)
  if (!reconciled) notes.push("The Annexure totals do not agree with the passed MT / LT disbursements of the period. Please report this.")

  return { lines, loans, unclassified, excluded, control, reconciled, gaps, notes }
}

/** Rs.'000 for display (two decimals); the stored amounts are not changed. */
export const thousands = (paise: number) => paise / 100000
