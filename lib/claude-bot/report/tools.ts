import "server-only"
// Claude Bot — the tools Claude may call (ClaudeQueryPlanner → ReportExecutionService).
// Claude chooses a tool and fills in its input; the backend validates the input (zod) and does
// the work. There is no tool that takes SQL, and none that writes data.
import type Anthropic from "@anthropic-ai/sdk"
import { getDataset } from "@/lib/report-bot/catalog"
import { describeDataset } from "./metadata"
import {
  describeDatasetInput,
  exportInput,
  findScreensInput,
  formatZodError,
  lookupValuesInput,
  memberProfileInput,
  runReportInput,
} from "./spec-schema"
import { executeReport, findReportScreens, lookupValues, memberProfile, profileForModel, type ReportUser } from "./report-service"
import type { ExportFormat, MemberProfile, ReportPayload, ReportScreenLink, ReportSpec } from "./report-types"

/** Rows of a report Claude sees: enough to describe and analyse it; the totals always come from the backend. */
export const MODEL_SAMPLE_ROWS = 60

const SPEC_JSON_SCHEMA = {
  type: "object",
  properties: {
    dataset: { type: "string", description: "Dataset key from the catalog, e.g. loans" },
    groupBy: { type: "array", items: { type: "string" }, description: "Field keys to group by (empty = one row per record)" },
    summary: { type: "boolean", description: "true = a single totals row (no grouping)" },
    columns: {
      type: "array",
      items: { type: "string" },
      description: "Field keys to show. Grouped: the amounts to total. Listing: the columns (empty = the dataset's standard columns).",
    },
    filters: {
      type: "array",
      items: {
        type: "object",
        properties: {
          field: { type: "string" },
          op: { type: "string", enum: ["=", "!=", ">", "<", ">=", "<=", "ILIKE", "NOT ILIKE", "BETWEEN"] },
          value: { type: ["string", "number"] },
          value2: { type: ["string", "number"], description: "Upper bound for BETWEEN" },
          scope: { type: "string", enum: ["row", "group"], description: "group = compare the group's total (HAVING)" },
        },
        required: ["field", "op", "value"],
        additionalProperties: false,
      },
    },
    dateField: { type: "string", description: "Date field the from/to range applies to (default: the dataset's date field)" },
    from: { type: "string", description: "YYYY-MM-DD" },
    to: { type: "string", description: "YYYY-MM-DD; alone = 'as on' this date" },
    sort: {
      type: "object",
      properties: { field: { type: "string" }, dir: { type: "string", enum: ["ASC", "DESC"] } },
      required: ["field", "dir"],
      additionalProperties: false,
    },
    limit: { type: "integer", description: "Top N rows (with sort)" },
    reveal: { type: "boolean", description: "The user asked for FULL (unmasked) Aadhaar / PAN / address. The user is then asked for a purpose by the app." },
  },
  required: ["dataset", "groupBy", "columns", "filters"],
  additionalProperties: false,
} as const

export const REPORT_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "describe_dataset",
    description:
      "Full field list of one dataset: labels, types, units, how amounts total, which fields are personal data or worked out by the ERP's own calculation, and other names users call them. Use it when the outline in your instructions is not enough to choose fields.",
    input_schema: { type: "object", properties: { dataset: { type: "string" } }, required: ["dataset"], additionalProperties: false },
    eager_input_streaming: true,
  },
  {
    name: "lookup_values",
    description:
      "Distinct values of a text field in the user's branch with record counts — scheme names, villages, statuses, branches. Use it to turn a name the user typed into the exact value for a filter. Not shown to the user.",
    input_schema: {
      type: "object",
      properties: {
        dataset: { type: "string" },
        field: { type: "string" },
        contains: { type: "string", description: "Only values containing this text (case-insensitive)" },
      },
      required: ["dataset", "field"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "run_report",
    description:
      "Runs a report on the ERP database and SHOWS it to the user as a table with totals, search, sorting and Excel / PDF / print. The backend builds a read-only, branch-restricted query from the catalog, applies the user's permissions and the ERP's own calculations. Returns the row count, backend totals, notes and up to 60 rows for your analysis (personal-data columns are never sent to you). To change the current report (add a column, a filter, a branch, sort…), call it again with the modified spec.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short report title, e.g. 'Gold loans above ₹2 lakh — village-wise'" },
        plan: {
          type: "object",
          description: "Your analysis of the requirement, shown to the user above the report.",
          properties: {
            understanding: { type: "string", description: "What is being reported, filters, date range, grouping — in one or two sentences" },
            module: { type: "string" },
            calculations: { type: "string", description: "Which totals / ERP calculations are used" },
          },
          required: ["understanding"],
          additionalProperties: false,
        },
        spec: SPEC_JSON_SCHEMA,
      },
      required: ["title", "plan", "spec"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "member_profile",
    description:
      "One member's consolidated profile across all modules (savings, deposits, loans with Loan Collection outstanding, shares, lockers, nominees, sureties), shown to the user. By membership_no, or by name / mobile (returns the matching members when there are several). Personal data is not sent to you.",
    input_schema: {
      type: "object",
      properties: { membership_no: { type: "string" }, name: { type: "string" }, mobile: { type: "string" } },
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "find_report_screens",
    description:
      "The ERP's standard report screens that match a topic (day book, trial balance, balance sheet, cash book, FD maturity, overdue loans…), offered to the user as links. Use it when a standard formatted report exists, or for printed forms and notices.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
    eager_input_streaming: true,
  },
  {
    name: "export_report",
    description: "Downloads the most recent report shown in this conversation as Excel or PDF, or prints it, in the user's browser — when the user asks to export, download or print it.",
    input_schema: {
      type: "object",
      properties: { format: { type: "string", enum: ["excel", "pdf", "print"] } },
      required: ["format"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
]

/** What a tool produced for the browser. */
export type ToolEvent =
  | { type: "report"; report: ReportPayload; needPurpose: boolean }
  | { type: "profile"; profile: MemberProfile }
  | { type: "links"; links: ReportScreenLink[] }
  | { type: "export"; format: ExportFormat }

export interface ToolOutput {
  /** The tool_result text for Claude */
  content: string
  isError: boolean
  events: ToolEvent[]
  status: string
}

export interface ToolContext {
  user: ReportUser
  conversationId: string
}

const fail = (content: string, status = "Could not complete a step"): ToolOutput => ({ content, isError: true, events: [], status })

/** Short progress text for the browser while a tool runs. */
export function toolStatus(name: string): string {
  switch (name) {
    case "describe_dataset":
      return "Reading the report catalog…"
    case "lookup_values":
      return "Looking up values in the database…"
    case "run_report":
      return "Running the report on the database…"
    case "member_profile":
      return "Reading the member's records…"
    case "find_report_screens":
      return "Finding the ERP's standard reports…"
    case "export_report":
      return "Preparing the export…"
    default:
      return "Working…"
  }
}

/** The report as Claude sees it: metadata, backend totals and a sample of rows without personal data. */
export function reportForModel(r: ReportPayload, needPurpose: boolean) {
  const ds = getDataset(r.spec.dataset)
  const hidden = new Set(ds.fields.filter((f) => f.sensitive).map((f) => f.key))
  const cols = r.headers.filter((h) => !hidden.has(h.key))
  const label = (k: string) => r.headers.find((h) => h.key === k)?.label ?? k
  return {
    shownToUser: true,
    title: r.title,
    understood: r.understood,
    asOf: r.asOf,
    rowCount: r.rowCount,
    columns: cols.map((h) => `${h.key} (${h.label}${h.unit ? `, ${h.unit}` : ""})`),
    totals: Object.fromEntries(Object.entries(r.totals).map(([k, v]) => [label(k), Math.round(v * 100) / 100])),
    notes: r.notes,
    ...(hidden.size && r.headers.some((h) => hidden.has(h.key)) ? { personalDataColumns: "shown to the user (as their permissions allow); not sent to you" } : {}),
    ...(needPurpose ? { fullKyc: "Masked values shown. The app is asking the user to enter a business purpose to see full values — do not ask for it yourself." } : {}),
    rows: r.rows.slice(0, MODEL_SAMPLE_ROWS).map((row) => cols.map((h) => row[h.key] ?? null)),
    ...(r.rowCount > MODEL_SAMPLE_ROWS ? { rowsSent: MODEL_SAMPLE_ROWS, note: "Only the first rows are sent to you; use the backend totals, or run a grouped report, for figures across all rows." } : {}),
  }
}

/** Runs one tool call. Never throws for bad input: the error goes back to Claude to correct. */
export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutput> {
  const status = toolStatus(name)
  switch (name) {
    case "describe_dataset": {
      const p = describeDatasetInput.safeParse(input)
      if (!p.success) return fail(`Invalid input: ${formatZodError(p.error)}`)
      try {
        return { content: JSON.stringify(describeDataset(p.data.dataset)), isError: false, events: [], status }
      } catch {
        return fail(`Unknown dataset "${p.data.dataset}".`)
      }
    }
    case "lookup_values": {
      const p = lookupValuesInput.safeParse(input)
      if (!p.success) return fail(`Invalid input: ${formatZodError(p.error)}`)
      const r = await lookupValues(ctx.user, p.data.dataset, p.data.field, p.data.contains)
      return r.ok ? { content: JSON.stringify({ values: r.values }), isError: false, events: [], status } : fail(r.error)
    }
    case "run_report": {
      const p = runReportInput.safeParse(input)
      if (!p.success) return fail(`Invalid report request: ${formatZodError(p.error)}`)
      const r = await executeReport(ctx.user, p.data.spec as ReportSpec, {
        allowFull: false,
        source: "run_report",
        conversationId: ctx.conversationId,
        title: p.data.title,
        plan: p.data.plan,
      })
      if (!r.ok) return fail(r.kind === "invalid" ? `The report request is not valid: ${r.error} Correct it and try again.` : r.error)
      return {
        content: JSON.stringify(reportForModel(r.report, r.needPurpose)),
        isError: false,
        events: [{ type: "report", report: r.report, needPurpose: r.needPurpose }],
        status,
      }
    }
    case "member_profile": {
      const p = memberProfileInput.safeParse(input)
      if (!p.success) return fail(`Invalid input: ${formatZodError(p.error)}`)
      const r = await memberProfile(ctx.user, p.data, ctx.conversationId)
      if (!r.ok) return fail(r.error)
      if ("matches" in r) {
        return {
          content: JSON.stringify(r.matches.length ? { matchingMembers: r.matches, note: "Several members match: list them for the user and ask which one." } : { matchingMembers: [], note: "No member matches in the user's branch." }),
          isError: false,
          events: [],
          status,
        }
      }
      return {
        content: JSON.stringify({ shownToUser: true, ...profileForModel(r.profile), personalData: "not sent to you" }),
        isError: false,
        events: [{ type: "profile", profile: r.profile }],
        status,
      }
    }
    case "find_report_screens": {
      const p = findScreensInput.safeParse(input)
      if (!p.success) return fail(`Invalid input: ${formatZodError(p.error)}`)
      const links = findReportScreens(p.data.query)
      return {
        content: JSON.stringify(links.length ? { shownToUser: true, screens: links.map((l) => ({ name: l.name, description: l.description })) } : { screens: [] }),
        isError: false,
        events: links.length ? [{ type: "links", links }] : [],
        status,
      }
    }
    case "export_report": {
      const p = exportInput.safeParse(input)
      if (!p.success) return fail(`Invalid input: ${formatZodError(p.error)}`)
      return {
        content: JSON.stringify({ ok: true, note: "The app exports the latest report on the user's screen, with the same masking as on screen." }),
        isError: false,
        events: [{ type: "export", format: p.data.format }],
        status,
      }
    }
    default:
      return fail(`There is no tool named "${name}".`)
  }
}
