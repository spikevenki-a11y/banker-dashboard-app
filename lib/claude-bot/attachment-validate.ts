// Claude Bot — attachment checks that need no I/O: file type by extension AND content
// (magic bytes), size limits, a safe display name, text decoding, and a zip directory
// check for DOCX / XLSX (right internal file present, no zip bomb). Pure, unit-tested.

export type AttachmentKind = "pdf" | "image" | "text"

interface FormatRule {
  ext: string[]
  mediaType: string
  kind: AttachmentKind
  /** How the bytes become something Claude can read. */
  handling: "pdf" | "image" | "utf8" | "docx" | "xlsx"
  label: string
}

export const FORMATS: FormatRule[] = [
  { ext: ["pdf"], mediaType: "application/pdf", kind: "pdf", handling: "pdf", label: "PDF" },
  { ext: ["txt"], mediaType: "text/plain", kind: "text", handling: "utf8", label: "TXT" },
  { ext: ["csv"], mediaType: "text/csv", kind: "text", handling: "utf8", label: "CSV" },
  {
    ext: ["docx"],
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    kind: "text",
    handling: "docx",
    label: "DOCX",
  },
  {
    ext: ["xlsx"],
    mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    kind: "text",
    handling: "xlsx",
    label: "XLSX",
  },
  { ext: ["png"], mediaType: "image/png", kind: "image", handling: "image", label: "PNG" },
  { ext: ["jpg", "jpeg"], mediaType: "image/jpeg", kind: "image", handling: "image", label: "JPG" },
]

export const SUPPORTED_LABEL = "PDF, TXT, DOCX, CSV, XLSX, PNG, JPG"
export const ACCEPT_ATTR = FORMATS.flatMap((f) => f.ext.map((e) => "." + e)).join(",")

/** Hard ceiling on one request's uploads, whatever the settings say (the proxy buffers request bodies). */
export const HARD_MAX_TOTAL_BYTES = 25 * 1024 * 1024
/** Extracted text above this is refused rather than cut: Claude would otherwise answer from part of the file. */
export const MAX_TEXT_CHARS = 400_000
/** Longest message text accepted. */
export const MAX_MESSAGE_CHARS = 20_000

export type ValidationResult =
  | { ok: true; format: FormatRule; fileName: string }
  | { ok: false; error: string }

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name.trim())
  return m ? m[1].toLowerCase() : ""
}

/** Display name: no path, no control characters, at most 120 characters. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ""
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f<>"]/g, "").trim()
  if (!clean) return "file"
  if (clean.length <= 120) return clean
  const ext = extensionOf(clean)
  return clean.slice(0, 120 - ext.length - 2) + "…" + (ext ? "." + ext : "")
}

const startsWith = (bytes: Uint8Array, sig: number[]) => sig.every((b, i) => bytes[i] === b)

function magicMatches(handling: FormatRule["handling"], bytes: Uint8Array, mediaType: string): boolean {
  switch (handling) {
    case "pdf":
      return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
    case "image":
      return mediaType === "image/png"
        ? startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        : startsWith(bytes, [0xff, 0xd8, 0xff])
    case "docx":
    case "xlsx":
      return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) // PK\3\4
    case "utf8":
      return true // checked when decoding
  }
}

/** File type, size and content checks. `maxFileBytes` comes from the settings. */
export function validateAttachment(name: string, bytes: Uint8Array, maxFileBytes: number): ValidationResult {
  const fileName = safeFileName(name)
  const ext = extensionOf(fileName)
  const format = FORMATS.find((f) => f.ext.includes(ext))
  if (!format) {
    return { ok: false, error: `"${fileName}" is not a supported file type. Supported: ${SUPPORTED_LABEL}.` }
  }
  if (bytes.length === 0) return { ok: false, error: `"${fileName}" is empty.` }
  if (bytes.length > maxFileBytes) {
    return { ok: false, error: `"${fileName}" is ${formatBytes(bytes.length)}; the limit is ${formatBytes(maxFileBytes)} per file.` }
  }
  if (!magicMatches(format.handling, bytes, format.mediaType)) {
    return { ok: false, error: `"${fileName}" does not look like a real ${format.label} file (its content does not match the extension).` }
  }
  if (format.handling === "docx" || format.handling === "xlsx") {
    const zip = checkZip(bytes, format.handling === "docx" ? "word/document.xml" : "xl/workbook.xml")
    if (!zip.ok) return { ok: false, error: `"${fileName}": ${zip.error}` }
  }
  return { ok: true, format, fileName }
}

/** UTF-8 text of a TXT / CSV file, or an error for binary or wrongly encoded content. */
export function decodeText(fileName: string, bytes: Uint8Array): { ok: true; text: string } | { ok: false; error: string } {
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return { ok: false, error: `"${fileName}" is not UTF-8 text. Save it as UTF-8 and try again.` }
  }
  if (text.includes("\u0000")) return { ok: false, error: `"${fileName}" contains binary data, not text.` }
  return checkTextSize(fileName, text.replace(/^﻿/, ""))
}

export function checkTextSize(fileName: string, text: string): { ok: true; text: string } | { ok: false; error: string } {
  if (!text.trim()) return { ok: false, error: `"${fileName}" has no readable text.` }
  if (text.length > MAX_TEXT_CHARS) {
    return {
      ok: false,
      error: `"${fileName}" has ${text.length.toLocaleString("en-IN")} characters of text; the limit is ${MAX_TEXT_CHARS.toLocaleString("en-IN")}. Split it into smaller files.`,
    }
  }
  return { ok: true, text }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

// ---- zip directory check (DOCX / XLSX are zip files) -------------------------------
const MAX_ZIP_ENTRIES = 5000
const MAX_UNCOMPRESSED = 150 * 1024 * 1024
const MAX_RATIO = 200

/**
 * Reads the zip central directory without decompressing anything: the expected part
 * must exist, and the declared uncompressed size must be sane (zip-bomb guard).
 * Encrypted (password-protected) entries are refused.
 */
export function checkZip(bytes: Uint8Array, requiredEntry: string): { ok: true } | { ok: false; error: string } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // End of central directory: signature 0x06054b50, within the last 64 KB + 22 bytes
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return { ok: false, error: "the file is damaged (no zip directory)." }
  const count = view.getUint16(eocd + 10, true)
  const dirSize = view.getUint32(eocd + 12, true)
  const dirOffset = view.getUint32(eocd + 16, true)
  if (count === 0xffff || dirOffset === 0xffffffff) return { ok: false, error: "the file is too large to read." }
  if (count > MAX_ZIP_ENTRIES) return { ok: false, error: "the file has too many parts to read safely." }
  if (dirOffset + dirSize > bytes.length) return { ok: false, error: "the file is damaged (bad zip directory)." }

  let p = dirOffset
  let total = 0
  let found = false
  const decoder = new TextDecoder()
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) {
      return { ok: false, error: "the file is damaged (bad zip entry)." }
    }
    const flags = view.getUint16(p + 8, true)
    const uncompressed = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    if (flags & 0x1) return { ok: false, error: "the file is password-protected. Remove the password and try again." }
    if (uncompressed === 0xffffffff) return { ok: false, error: "the file is too large to read." }
    total += uncompressed
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    if (name === requiredEntry) found = true
    p += 46 + nameLen + extraLen + commentLen
  }
  if (!found) return { ok: false, error: "the file is not a valid Word / Excel document." }
  if (total > MAX_UNCOMPRESSED || total > bytes.length * MAX_RATIO) {
    return { ok: false, error: "the file expands to too much data to read safely." }
  }
  return { ok: true }
}
