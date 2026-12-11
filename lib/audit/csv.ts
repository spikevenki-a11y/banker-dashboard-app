// CSV for audit exports. Quotes every field, and neutralises values a
// spreadsheet would run as a formula (=, +, -, @, tab, CR) — log fields such
// as usernames and failure reasons can contain user-controlled text.

const FORMULA_START = /^[=+\-@\t\r]/

export function csvField(value: unknown): string {
  if (value === null || value === undefined) return '""'
  let s = value instanceof Date ? value.toISOString() : String(value)
  if (typeof value === "string" && FORMULA_START.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // BOM so Excel opens UTF-8 (Tamil names) correctly
  return "﻿" + [header, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n"
}
