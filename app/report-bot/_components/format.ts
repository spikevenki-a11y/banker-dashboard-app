// Cell formatting by column unit — grams are not rupees, days are not decimals.
import { formatAmount, formatCount } from "@/lib/number-format"
import { formatDate } from "@/lib/date-format"
import type { ReportHeader } from "./types"

export function formatCell(header: ReportHeader, value: unknown): string {
  if (value === null || value === undefined || value === "") return "-"
  if (header.type === "date") return formatDate(value as string)
  if (header.type !== "number") return String(value)
  const n = Number(value)
  if (!Number.isFinite(n)) return String(value)
  switch (header.unit) {
    case "num": return formatCount(n)
    case "days": return formatCount(Math.round(n))
    case "g": return `${formatAmount(n, { decimals: 3 })} g`
    case "pct": return `${formatAmount(n, { decimals: 2 })}%`
    default: return formatAmount(n)
  }
}

/** Excel number format for a column, so the sheet keeps real numbers */
export function excelFormat(header: ReportHeader): string | null {
  if (header.type !== "number") return null
  switch (header.unit) {
    case "num": case "days": return "0"
    case "g": return "0.000"
    case "pct": return "0.00"
    default: return "#,##0.00"
  }
}
