"use client"

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react"
import { FileText, ImageIcon, Paperclip, SendHorizontal, Square, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { extensionOf, formatBytes, FORMATS, SUPPORTED_LABEL } from "@/lib/claude-bot/attachment-validate"
import type { ClaudeBotClientInfo } from "@/lib/claude-bot/types"

type Props = {
  info: ClaudeBotClientInfo
  busy: boolean
  disabled?: boolean
  onSend: (text: string, files: File[]) => Promise<boolean>
  onStop: () => void
}

const MAX_HEIGHT = 240

/** Message box: grows with its text; Enter sends, Shift+Enter adds a line. Files are checked before sending. */
export function Composer({ info, busy, disabled, onSend, onStop }: Props) {
  const [text, setText] = useState("")
  const [files, setFiles] = useState<File[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const canUpload = info.access.upload && info.limits.maxFiles > 0
  const canSend = !busy && !disabled && (text.trim().length > 0 || files.length > 0)

  // auto-resize
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = Math.min(el.scrollHeight, MAX_HEIGHT) + "px"
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? "auto" : "hidden"
  }, [text])

  useEffect(() => {
    if (!busy) area.current?.focus()
  }, [busy])

  const addFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ""
    const next = [...files]
    const maxBytes = info.limits.maxFileMb * 1024 * 1024
    for (const f of picked) {
      if (!FORMATS.some((fmt) => fmt.ext.includes(extensionOf(f.name)))) {
        setProblem(`"${f.name}" is not supported. Supported: ${SUPPORTED_LABEL}.`)
        continue
      }
      if (f.size > maxBytes) {
        setProblem(`"${f.name}" is ${formatBytes(f.size)}; the limit is ${info.limits.maxFileMb} MB per file.`)
        continue
      }
      if (next.length >= info.limits.maxFiles) {
        setProblem(`Attach at most ${info.limits.maxFiles} files to one message.`)
        break
      }
      if (next.some((x) => x.name === f.name && x.size === f.size)) continue
      next.push(f)
    }
    const total = next.reduce((n, f) => n + f.size, 0)
    if (total > info.limits.maxTotalMb * 1024 * 1024) {
      setProblem(`Files for one message may add up to ${info.limits.maxTotalMb} MB.`)
      return
    }
    setFiles(next)
  }

  const send = async () => {
    if (!canSend) return
    const ok = await onSend(text.trim(), files)
    if (ok) {
      setText("")
      setFiles([])
      setProblem(null)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  return (
    <div className="space-y-2">
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Files to send">
          {files.map((f, i) => (
            <li key={f.name + f.size} className="flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs">
              {f.type.startsWith("image/") ? <ImageIcon className="h-3.5 w-3.5 shrink-0" /> : <FileText className="h-3.5 w-3.5 shrink-0" />}
              <span className="max-w-[220px] truncate" title={f.name}>
                {f.name}
              </span>
              <span className="text-muted-foreground">{formatBytes(f.size)}</span>
              <button
                type="button"
                onClick={() => setFiles(files.filter((_, j) => j !== i))}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={`Remove ${f.name}`}
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <p className="flex items-start justify-between gap-2 text-xs text-destructive" role="alert">
          {problem}
          <button type="button" onClick={() => setProblem(null)} aria-label="Dismiss">
            <X className="h-3 w-3" />
          </button>
        </p>
      )}
      <div className="flex items-end gap-2 rounded-lg border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/40">
        {canUpload && (
          <>
            <input ref={picker} type="file" multiple accept={info.accept} onChange={addFiles} className="hidden" aria-hidden />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0"
              onClick={() => picker.current?.click()}
              disabled={busy || disabled}
              title={`Attach files (${SUPPORTED_LABEL}; up to ${info.limits.maxFiles}, ${info.limits.maxFileMb} MB each)`}
              aria-label="Attach files"
            >
              <Paperclip className="h-4 w-4" />
            </Button>
          </>
        )}
        <Textarea
          ref={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={disabled ? "Claude Bot is not available" : "Ask for a report, e.g. village-wise jewel loan outstanding…  (Enter to send)"}
          maxLength={info.limits.maxMessageChars}
          rows={1}
          disabled={disabled}
          aria-label="Message"
          className="min-h-9 resize-none border-0 bg-transparent px-1 py-2 shadow-none focus-visible:ring-0"
        />
        {busy ? (
          <Button type="button" size="icon" variant="secondary" className="h-9 w-9 shrink-0" onClick={onStop} aria-label="Stop generating" title="Stop generating">
            <Square className="h-4 w-4 fill-current" />
          </Button>
        ) : (
          <Button type="button" size="icon" className="h-9 w-9 shrink-0" onClick={() => void send()} disabled={!canSend} aria-label="Send message">
            <SendHorizontal className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  )
}
