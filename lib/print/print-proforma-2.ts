"use client"

import {
  PROFORMA2_PAGE,
  buildProforma2Html,
  buildProforma2MeasureHtml,
  estimateProforma2Layout,
  printBlocks,
  proforma2FileTitle,
  type Proforma2Data,
  type Proforma2Layout,
} from "./proforma-2"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/** One photo as a data: URL (same checks as fetchMemberPhoto); undefined when unavailable. */
export async function photoDataUrl(id: string): Promise<string | undefined> {
  try {
    const res = await fetch(`/api/customers/documents/file?id=${encodeURIComponent(id)}`, { credentials: "include" })
    if (!res.ok) return undefined
    const blob = await res.blob()
    if (!/^image\/(jpeg|png|webp)$/.test(blob.type)) return undefined
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : undefined)
      reader.onerror = () => resolve(undefined)
      reader.readAsDataURL(blob)
    })
  } catch {
    return undefined
  }
}

/**
 * The members' photos, embedded so they print from inside the register's own document (print
 * iframe, preview tab, PDF capture). Fetched a few at a time; a missing photo leaves the
 * reference's "(Affix Photo)" box.
 */
export async function withMemberPhotos(data: Proforma2Data): Promise<Proforma2Data> {
  const members = [...data.members]
  let next = 0
  const worker = async () => {
    while (next < members.length) {
      const i = next++
      const m = members[i]
      if (m.photoId && !m.photoDataUrl) members[i] = { ...m, photoDataUrl: await photoDataUrl(m.photoId) }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return { ...data, members }
}

/**
 * Measures the real heights that decide the register's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma2Layout(data: Proforma2Data): Promise<Proforma2Layout> {
  const count = printBlocks(data).length
  const layout = await measureInIframe(buildProforma2MeasureHtml(data), (doc, win): Proforma2Layout => {
    const blockMm = new Array<number>(count).fill(0)
    doc.querySelectorAll("[data-b]").forEach((el) => {
      blockMm[Number(el.getAttribute("data-b"))] = heightMm(win, el)
    })
    return {
      bodyMm: heightMm(win, doc.querySelector("#m-page .pg-body")),
      endMm: heightMm(win, doc.querySelector(".m-flow .gen"), true),
      blockMm,
    }
  })
  if (!layout || !(layout.bodyMm > 80) || !(layout.endMm > 0) || layout.blockMm.some((x) => !(x > 0))) {
    return estimateProforma2Layout(data)
  }
  return layout
}

/** The register as a finished, paginated A4 portrait document (same for preview, print and PDF). */
export async function buildProforma2Document(data: Proforma2Data): Promise<string> {
  const withPhotos = await withMemberPhotos(data)
  return buildProforma2Html(withPhotos, await measureProforma2Layout(withPhotos))
}

/**
 * Prints the register, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma2(
  data: Proforma2Data,
  mode: "print" | "preview" | "pdf",
  win: Window | null = null,
): Promise<void> {
  const html = await buildProforma2Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma2FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: PROFORMA2_PAGE.widthMm, heightMm: PROFORMA2_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
