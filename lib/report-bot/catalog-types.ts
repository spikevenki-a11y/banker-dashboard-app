// Shared catalog types
export type FieldType = "text" | "number" | "date"
export type Agg = "SUM" | "COUNT" | "AVG" | "MAX" | "MIN"

export type Field = {
  key: string
  sql: string
  label: string
  type: FieldType
  synonyms: string[]
  /** measures only: how to aggregate when grouping */
  aggregate?: Agg
  /** value belongs to a person, not the row (e.g. share capital in a loan list): totals count it once per this key */
  perMember?: string
  /** how to show it: money (default for numbers), grams, days, percent, plain number */
  unit?: "money" | "g" | "days" | "pct" | "num"
  /** COUNT(DISTINCT …) instead of COUNT(…) */
  distinct?: boolean
  /** keys of Dataset.joins this field reads — those joins are added only when the field is used */
  joins?: string[]
  /**
   * Personal data (Aadhaar, PAN, address). The builder reads the SQL for the user's KYC access
   * level, so an unmasked value never leaves the database unless the user may see it.
   * `sql` above must equal `masked` (it is what the catalog checks and tests see).
   */
  sensitive?: Sensitive
  /**
   * Worked out in the app after the query, never in SQL: "loan_dues" = the Loan Collection
   * calculation (interest / penal / total outstanding). Detail listings only.
   */
  compute?: "loan_dues"
}

/** KYC access of the signed-in user (see access.ts) */
export type KycLevel = "none" | "masked" | "full"

export type Sensitive = {
  /** what it is, for messages and the audit log */
  kind: "aadhaar" | "pan" | "address" | "kyc_history"
  /** shown to users with KYC view access */
  masked: string
  /** shown only with unmask access and a stated purpose */
  full: string
  /** shown to users without KYC access; when absent the column is withheld from them */
  none?: string
  /** exact-match search expression ("loans of aadhaar 1234 5678 9012"); no search when absent */
  search?: string
  /** how a typed search value is normalised before it is compared with `search` */
  normalize?: "digits" | "upper"
}

/** A join added to FROM only when a field that needs it is shown, filtered, grouped or sorted on. */
export type LazyJoin = { key: string; sql: string }

export type Dataset = {
  key: string
  label: string
  synonyms: string[]
  from: string
  /** column holding branch_id of the base table */
  branchColumn: string
  /** FROM may contain {{AS_ON}} — replaced by the report date parameter */
  /** always-on conditions (e.g. passed vouchers only) */
  baseWhere?: string[]
  /** "row" (default): from/to filter rows on dateField. "param": dates only feed {{FROM}} / {{AS_ON}} (trial balance, assets) */
  dateMode?: "row" | "param"
  /** default date field key for "as on" / "between" */
  dateField: string
  /** columns shown for a plain listing ("list jewel loans") */
  defaultColumns: string[]
  /** default measure when the user names none */
  defaultMeasure: string
  fields: Field[]
  /** optional joins, in the order they must appear (see Field.joins). May use $1 (branch ids) and {{AS_ON}}. */
  joins?: LazyJoin[]
  /** SQL of the record key handed to the app for Field.compute columns (the loan account no) */
  computeKey?: string
  /** column order of a statement-style list (personal data or worked-out columns shown); others follow */
  listOrder?: string[]
}

