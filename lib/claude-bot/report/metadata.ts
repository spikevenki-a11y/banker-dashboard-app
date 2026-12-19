// Claude Bot — the metadata / business-context layer (DatabaseMetadataService).
// What Claude is told about the ERP's data: the approved report datasets and their fields,
// taken from the same catalog the ERP's Report Bot and report builder use, plus which
// business module each belongs to. Claude never sees table names, joins or SQL: it can only
// name a dataset and field keys, and the backend turns those into a validated query.
//
// Pure: imports the catalog (read-only), no database.
import { CATALOG, getDataset } from "@/lib/report-bot/catalog"
import type { Dataset, Field } from "@/lib/report-bot/catalog-types"

/** ERP modules → the datasets that answer questions about them, and business rules worth knowing. */
export const MODULES: { module: string; datasets: string[]; notes?: string }[] = [
  { module: "Members", datasets: ["members", "kyc", "nominees", "member_changes"], notes: "A member is identified by membership_no. KYC = Aadhaar / PAN / address (restricted, see rules)." },
  { module: "Savings", datasets: ["savings", "savings_txns", "savings_interest", "dayend_balances"] },
  { module: "Term deposits (FD, RD, Pigmy)", datasets: ["deposits", "deposit_txns", "rd_installments", "accruals"] },
  {
    module: "Loans",
    datasets: ["loans", "loan_txns", "loan_demand", "securities", "security_register", "sureties", "gold_rates", "appraisers"],
    notes:
      "Loan interest outstanding, penal interest outstanding and total outstanding are worked out by the backend with the Loan Collection screen's calculation (as on the business date) — never compute them yourself. 'outstanding' alone is principal outstanding.",
  },
  { module: "Borrowings, investments, liabilities", datasets: ["ledgers", "ledger_txns"], notes: "Bank-level ledgers: filter field 'module' (e.g. BORROWING, INVESTMENT)." },
  { module: "Share capital", datasets: ["share_txns"] },
  { module: "Lockers", datasets: ["lockers", "locker_deposits", "locker_events"] },
  { module: "Fixed assets", datasets: ["assets"] },
  {
    module: "General ledger, income & expenditure, vouchers, day book, cash book",
    datasets: ["ledger", "gl_balances"],
    notes: "ledger = passed GL voucher lines (filter voucher_type CASH for cash book; account_type INCOME / EXPENSE for income & expenditure). gl_balances = balances per account as on a date (trial balance).",
  },
  { module: "Products / schemes", datasets: ["schemes"] },
]

const fieldTag = (f: Field) =>
  [
    f.key,
    f.type === "number" ? (f.aggregate ? `#${f.aggregate.toLowerCase()}` : "#") : f.type === "date" ? "@" : "",
    f.sensitive ? "!kyc" : "",
    f.compute ? "~calc" : "",
  ].join("")

/**
 * The compact outline put in the (cached) system prompt: every dataset with its field keys.
 * Legend: #sum / #count / #avg… = amount and how it totals, # = number, @ = date,
 * !kyc = personal data (restricted), ~calc = worked out by the ERP's own calculation.
 */
export function catalogForPrompt(): string {
  const moduleOf = new Map<string, string>()
  for (const m of MODULES) for (const d of m.datasets) moduleOf.set(d, m.module)
  const lines = CATALOG.map((d) => {
    const mode = d.dateMode === "param" ? " (dates are 'as on' parameters)" : ""
    return `- ${d.key} — ${d.label} [${moduleOf.get(d.key) ?? "Other"}] date:${d.dateField}${mode}\n  fields: ${d.fields
      .filter((f) => f.key !== "none")
      .map(fieldTag)
      .join(", ")}`
  })
  const modules = MODULES.filter((m) => m.notes).map((m) => `- ${m.module}: ${m.notes}`)
  return `Datasets (key — label [module] date:default date field):\n${lines.join("\n")}\n\nModule notes:\n${modules.join("\n")}`
}

export interface FieldInfo {
  key: string
  label: string
  type: Field["type"]
  aggregate?: string
  unit?: string
  personalData?: string
  calculated?: string
  alsoCalled?: string[]
}

export interface DatasetInfo {
  key: string
  label: string
  dateField: string
  dateMode: "row" | "param"
  defaultColumns: string[]
  defaultMeasure: string
  fields: FieldInfo[]
}

/** Full description of one dataset for the describe_dataset tool (labels, units, synonyms). */
export function describeDataset(key: string): DatasetInfo {
  const d: Dataset = getDataset(key)
  return {
    key: d.key,
    label: d.label,
    dateField: d.dateField,
    dateMode: d.dateMode ?? "row",
    defaultColumns: d.defaultColumns,
    defaultMeasure: d.defaultMeasure,
    fields: d.fields
      .filter((f) => f.key !== "none")
      .map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        ...(f.aggregate ? { aggregate: f.aggregate } : {}),
        ...(f.unit ? { unit: f.unit } : {}),
        ...(f.sensitive ? { personalData: f.sensitive.kind } : {}),
        ...(f.compute ? { calculated: "Loan Collection calculation (backend)" } : {}),
        ...(f.synonyms.length ? { alsoCalled: f.synonyms.slice(0, 6) } : {}),
      })),
  }
}

export const DATASET_KEYS = CATALOG.map((d) => d.key)
