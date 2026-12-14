"use client"

import {
  P4_PAGE,
  buildProforma4Html,
  buildProforma4MeasureHtml,
  estimateProforma4Layout,
  p4Sections,
  proforma4FileTitle,
  type Proforma4Data,
  type Proforma4Layout,
} from "./proforma-4"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"
import { photoDataUrl } from "./print-proforma-2"

/** The depositor's photo, embedded so it prints from the ledger's own document; else "(Affix Photo)". */
export async function withDepositorPhoto(data: Proforma4Data): Promise<Proforma4Data> {
  const id = data.account.photoId
  if (!id || data.account.photoDataUrl) return data
  return { ...data, account: { ...data.account, photoDataUrl: await photoDataUrl(id) } }
}

/**
 * Measures the real heights that decide the ledger's page breaks, by rendering an unpaginated
 * copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma4Layout(data: Proforma4Data): Promise<Proforma4Layout> {
  const sections = p4Sections(data)
  const layout = await measureInIframe(buildProforma4MeasureHtml(data), (doc, win): Proforma4Layout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      endMm: h(doc.querySelector("#m-end")),
      sections: sections.map((_, si) => {
        const box = doc.querySelector(`[data-s="${si}"]`)
        const rows = Array.from(box?.querySelectorAll("tbody > tr") ?? []).map((tr) => h(tr))
        // Gap, title, headings and borders: the section less its rows
        return { headMm: Math.max(0, h(box) - rows.reduce((t, x) => t + x, 0)) + 0.3, lineMm: rows }
      }),
    }
  })
  if (
    !layout ||
    !(layout.bodyMm > 60) ||
    !(layout.endMm > 0) ||
    layout.sections.some((s, i) => !(s.headMm > 0) || s.lineMm.length !== sections[i].lines.length || s.lineMm.some((x) => !(x > 0)))
  ) {
    return estimateProforma4Layout(data)
  }
  return layout
}

/** The ledger as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma4Document(data: Proforma4Data): Promise<string> {
  const withPhoto = await withDepositorPhoto(data)
  return buildProforma4Html(withPhoto, await measureProforma4Layout(withPhoto))
}

/**
 * Prints the ledger, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma4(
  data: Proforma4Data,
  mode: "print" | "preview" | "pdf",
  win: Window | null = null,
): Promise<void> {
  const html = await buildProforma4Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma4FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P4_PAGE.widthMm, heightMm: P4_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
