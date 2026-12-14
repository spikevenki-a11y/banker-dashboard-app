"use client"

import {
  PROFORMA11_PAGE,
  buildProforma11Html,
  buildProforma11MeasureHtml,
  estimateProforma11Layout,
  proforma11FileTitle,
  type Proforma11Data,
  type Proforma11Layout,
} from "./proforma-11"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the chart's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma11Layout(data: Proforma11Data): Promise<Proforma11Layout> {
  const layout = await measureInIframe(buildProforma11MeasureHtml(data), (doc, win): Proforma11Layout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    const flow = doc.querySelector(".m-flow")
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      // Heading rows + the table's top and bottom borders
      theadMm: h(flow?.querySelector(".chart thead") ?? null) + 1,
      endMm: h(flow?.querySelector(".gen") ?? null, true),
      lineMm: Array.from(flow?.querySelectorAll(".chart tbody tr") ?? []).map((tr) => h(tr)),
    }
  })
  if (!layout || !(layout.bodyMm > 50) || !(layout.theadMm > 0) || !(layout.endMm > 0)) return estimateProforma11Layout(data)
  return layout
}

/** The chart as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma11Document(data: Proforma11Data): Promise<string> {
  return buildProforma11Html(data, await measureProforma11Layout(data))
}

/**
 * Prints the chart, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma11(
  data: Proforma11Data,
  mode: "print" | "preview" | "pdf",
  win: Window | null = null,
): Promise<void> {
  const html = await buildProforma11Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma11FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: PROFORMA11_PAGE.widthMm, heightMm: PROFORMA11_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
