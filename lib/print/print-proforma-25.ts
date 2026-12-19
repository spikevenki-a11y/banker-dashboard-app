"use client"

import {
  P25_PAGE,
  buildProforma25Html,
  buildProforma25MeasureHtml,
  estimateProforma25Layout,
  proforma25FileTitle,
  registerLines,
  type Proforma25Data,
  type Proforma25Layout,
} from "./proforma-25"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the register's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma25Layout(data: Proforma25Data): Promise<Proforma25Layout> {
  const n = registerLines(data).length
  const layout = await measureInIframe(buildProforma25MeasureHtml(data), (doc, win): Proforma25Layout => {
    const h = (el: Element | null) => heightMm(win, el)
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      topMm: h(doc.querySelector("#m-top")) + 0.3,
      endMm: h(doc.querySelector("#m-end")),
      lineMm: Array.from(doc.querySelectorAll("#m-lines table.reg > tbody > tr")).map((tr) => h(tr)),
    }
  })
  if (!layout || !(layout.bodyMm > 100) || !(layout.topMm > 0) || !(layout.endMm > 0) || layout.lineMm.length !== n || layout.lineMm.some((v) => !(v > 0))) {
    return estimateProforma25Layout(data)
  }
  return layout
}

/** The register as a finished, paginated A4 portrait document (same for preview, print and PDF). */
export async function buildProforma25Document(data: Proforma25Data): Promise<string> {
  return buildProforma25Html(data, await measureProforma25Layout(data))
}

/**
 * Prints the register, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma25(data: Proforma25Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = await buildProforma25Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma25FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P25_PAGE.widthMm, heightMm: P25_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
