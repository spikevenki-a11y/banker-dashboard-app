// Claude Bot — validation of the report request Claude sends (ClaudeQueryPlanner's contract).
// Claude never writes SQL: it fills in this structure, which names a catalog dataset and field
// keys only. This schema checks the shape; buildSQL then checks every key against the catalog
// and turns it into one parameterized SELECT.
import { z } from "zod"
import type { ReportSpec } from "@/lib/report-bot/spec"

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const KEY = z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/, "field keys are lower-case letters, digits and _")
const VALUE = z.union([z.string().max(200), z.number().finite()])

export const filterSchema = z
  .object({
    field: KEY,
    op: z.enum(["=", "!=", ">", "<", ">=", "<=", "ILIKE", "NOT ILIKE", "BETWEEN"]),
    value: VALUE,
    value2: VALUE.optional(),
    scope: z.enum(["row", "group"]).optional(),
  })
  .strict()
  .refine((f) => f.op !== "BETWEEN" || f.value2 !== undefined, { message: "BETWEEN needs value2" })

export const specSchema = z
  .object({
    dataset: KEY,
    groupBy: z.array(KEY).max(4).default([]),
    summary: z.boolean().optional(),
    columns: z.array(KEY).max(40).default([]),
    filters: z.array(filterSchema).max(20).default([]),
    dateField: KEY.optional(),
    from: z.string().regex(ISO_DATE, "dates are YYYY-MM-DD").optional(),
    to: z.string().regex(ISO_DATE, "dates are YYYY-MM-DD").optional(),
    sort: z.object({ field: KEY, dir: z.enum(["ASC", "DESC"]) }).strict().optional(),
    limit: z.number().int().min(1).max(5000).optional(),
    reveal: z.boolean().optional(),
  })
  .strict()

export const planSchema = z
  .object({
    understanding: z.string().trim().min(1).max(600),
    module: z.string().trim().max(80).optional(),
    calculations: z.string().trim().max(400).optional(),
  })
  .strict()

export const runReportInput = z
  .object({
    title: z.string().trim().min(1).max(120),
    plan: planSchema,
    spec: specSchema,
  })
  .strict()

export const lookupValuesInput = z
  .object({
    dataset: KEY,
    field: KEY,
    contains: z.string().trim().max(60).optional(),
  })
  .strict()

export const describeDatasetInput = z.object({ dataset: KEY }).strict()

export const findScreensInput = z.object({ query: z.string().trim().min(1).max(200) }).strict()

export const memberProfileInput = z
  .object({
    membership_no: z.string().trim().max(30).optional(),
    name: z.string().trim().min(2).max(80).optional(),
    mobile: z.string().trim().regex(/^\+?\d[\d\s-]{5,15}$/).optional(),
  })
  .strict()
  .refine((v) => !!(v.membership_no || v.name || v.mobile), { message: "give membership_no, name or mobile" })

export const exportInput = z.object({ format: z.enum(["excel", "pdf", "print"]) }).strict()

/** A ReportSpec from untrusted input (Claude, or the browser on "Run again"). */
export function parseSpec(input: unknown): { ok: true; spec: ReportSpec } | { ok: false; error: string } {
  const r = specSchema.safeParse(input)
  if (!r.success) return { ok: false, error: formatZodError(r.error) }
  return { ok: true, spec: r.data as ReportSpec }
}

export function formatZodError(e: z.ZodError): string {
  return e.issues
    .slice(0, 6)
    .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
    .join("; ")
}
