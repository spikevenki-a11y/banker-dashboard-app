"use client"

import {
  P8_PAGE,
  buildProforma8Html,
  buildProforma8MeasureHtml,
  estimateProforma8Layout,
  proforma8FileTitle,
  proforma8Sections,
  type Proforma8Data,
  type Proforma8Layout,
} from "./proforma-8"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"
import { photoDataUrl } from "./print-proforma-2"

/** The borrowers' photos, embedded so they print from the ledger's own document; else "(Affix Photo)". */
export async function withBorrowerPhotos(data: Proforma8Data): Promise<Proforma8Data> {
  const loans = await Promise.all(
    data.loans.map(async (l) =>
      l.particulars.photoId && !l.particulars.photoDataUrl
        ? { ...l, particulars: { ...l.particulars, photoDataUrl: await photoDataUrl(l.particulars.photoId) } }
        : l
    )
  )
  return { ...data, loans }
}

/**
 * Measures the real heights that decide the page breaks, by rendering an unpaginated copy in a
 * hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma8Layout(data: Proforma8Data): Promise<Proforma8Layout> {
  const sections = proforma8Sections(data)
  const layout = await measureInIframe(buildProforma8MeasureHtml(data), (doc, win): Proforma8Layout => {
    const h = (el: Element | null) => heightMm(win, el)
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      endMm: h(doc.querySelector("#m-end")),
      sections: Array.from(doc.querySelectorAll(".m-s")).map((el, i) => {
        if (sections[i]?.kind !== "table") return { mm: h(el), titleMm: 0, headMm: 0, rowMm: [] }
        const rowMm = Array.from(el.querySelectorAll(":scope > table > tbody > tr")).map((tr) => h(tr))
        const tableMm = h(el.querySelector(":scope > table"))
        return { mm: 0, titleMm: h(el.querySelector(".m-t")), headMm: Math.max(0, tableMm - rowMm.reduce((x, y) => x + y, 0)) + 0.3, rowMm }
      }),
    }
  })
  const ok =
    layout &&
    layout.bodyMm > 80 &&
    layout.endMm > 0 &&
    layout.sections.length === sections.length &&
    layout.sections.every((m, i) => {
      const s = sections[i]
      return s.kind === "block" ? m.mm > 0 : m.headMm > 0 && m.rowMm.length === s.rows.length && m.rowMm.every((v) => v > 0)
    })
  return ok ? layout! : estimateProforma8Layout(data)
}

/** The ledger as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma8Document(data: Proforma8Data): Promise<string> {
  const withPhotos = await withBorrowerPhotos(data)
  return buildProforma8Html(withPhotos, await measureProforma8Layout(withPhotos))
}

/**
 * Prints the ledger, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma8(data: Proforma8Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = await buildProforma8Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma8FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P8_PAGE.widthMm, heightMm: P8_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
