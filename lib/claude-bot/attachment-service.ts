import "server-only"
import mammoth from "mammoth"
import ExcelJS from "exceljs"
import {
  checkTextSize,
  decodeText,
  formatBytes,
  SUPPORTED_LABEL,
  validateAttachment,
  type AttachmentKind,
} from "./attachment-validate"
import type { ClaudeBotSettings } from "./settings-service"

// Turns uploaded files into what is stored and sent to Claude:
//   PDF        → bytes, sent as a PDF document block
//   PNG / JPG  → bytes, sent as an image block
//   TXT / CSV  → UTF-8 text, sent as a text document block
//   DOCX       → its text (mammoth), sent as a text document block
//   XLSX       → each sheet as CSV-style text (exceljs), sent as a text document block
// Nothing in a file is executed: macros, formulas and links are never evaluated (only
// cell display text is read), and files are checked by content, not only by name.
// Kept in Claude Bot's own table; nothing is shared with the Report Bot.

export interface ProcessedAttachment {
  fileName: string
  mediaType: string
  kind: AttachmentKind
  sizeBytes: number
  data: Buffer | null
  text: string | null
}

export type ProcessResult = { ok: true; attachments: ProcessedAttachment[] } | { ok: false; error: string }

async function docxText(bytes: Uint8Array): Promise<string> {
  const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) })
  return value
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

async function xlsxText(bytes: Uint8Array): Promise<string> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer)
  const parts: string[] = []
  wb.eachSheet((sheet) => {
    const lines: string[] = []
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = []
      for (let c = 1; c <= row.cellCount; c++) cells.push(csvCell(row.getCell(c).text ?? ""))
      lines.push(cells.join(","))
    })
    parts.push(`## Sheet: ${sheet.name}\n${lines.join("\n")}`)
  })
  return parts.join("\n\n")
}

export async function processUploads(files: File[], settings: ClaudeBotSettings): Promise<ProcessResult> {
  if (files.length > settings.maxFiles) {
    return {
      ok: false,
      error: settings.maxFiles === 0 ? "Attachments are turned off." : `Attach at most ${settings.maxFiles} files to one message.`,
    }
  }
  const total = files.reduce((n, f) => n + f.size, 0)
  if (total > settings.maxTotalBytes) {
    return { ok: false, error: `The files add up to ${formatBytes(total)}; the limit for one message is ${formatBytes(settings.maxTotalBytes)}.` }
  }

  const out: ProcessedAttachment[] = []
  for (const file of files) {
    if (file.size > settings.maxFileBytes) {
      return { ok: false, error: `"${file.name}" is ${formatBytes(file.size)}; the limit is ${formatBytes(settings.maxFileBytes)} per file.` }
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const v = validateAttachment(file.name, bytes, settings.maxFileBytes)
    if (!v.ok) return v
    const { format, fileName } = v
    const base = { fileName, mediaType: format.mediaType, kind: format.kind, sizeBytes: bytes.length }

    if (format.handling === "pdf" || format.handling === "image") {
      out.push({ ...base, data: Buffer.from(bytes), text: null })
      continue
    }

    let text: { ok: true; text: string } | { ok: false; error: string }
    try {
      if (format.handling === "utf8") text = decodeText(fileName, bytes)
      else if (format.handling === "docx") text = checkTextSize(fileName, await docxText(bytes))
      else text = checkTextSize(fileName, await xlsxText(bytes))
    } catch (e) {
      console.warn("[claude-bot] could not read attachment", format.label, e instanceof Error ? e.message : e)
      return { ok: false, error: `"${fileName}" could not be read as ${format.label}. It may be damaged. Supported: ${SUPPORTED_LABEL}.` }
    }
    if (!text.ok) return text
    out.push({ ...base, data: null, text: text.text })
  }
  return { ok: true, attachments: out }
}
