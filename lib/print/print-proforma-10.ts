"use client"

import {
  PROFORMA10_PAGE,
  buildProforma10Html,
  buildProforma10MeasureHtml,
  estimateProforma10Layout,
  proforma10FileTitle,
  type Proforma10Data,
  type Proforma10Layout,
} from "./proforma-10"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the register's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma10Layout(data: Proforma10Data): Promise<Proforma10Layout> {
  const layout = await measureInIframe(buildProforma10MeasureHtml(data), (doc, win): Proforma10Layout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    const flows = Array.from(doc.querySelectorAll<HTMLElement>(".m-flow"))
    const end = flows[0]?.querySelector(".m-end") ?? null
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      // Heading rows + the table's top and bottom borders
      theadMm: h(flows[0]?.querySelector(".reg thead") ?? null) + 1,
      endMm: end ? h(end.querySelector(".reg")) + h(end.querySelector(".gen"), true) : 0,
      rowMm: flows.map((f) => Array.from(f.querySelectorAll(":scope > .reg tbody tr")).map((tr) => h(tr))),
    }
  })
  if (!layout || !(layout.bodyMm > 50) || !(layout.theadMm > 0) || !(layout.endMm > 0)) return estimateProforma10Layout(data)
  return layout
}

/** The register as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma10Document(data: Proforma10Data): Promise<string> {
  return buildProforma10Html(data, await measureProforma10Layout(data))
}

/**
 * Prints the register, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma10(
  data: Proforma10Data,
  mode: "print" | "preview" | "pdf",
  win: Window | null = null,
): Promise<void> {
  const html = await buildProforma10Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma10FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: PROFORMA10_PAGE.widthMm, heightMm: PROFORMA10_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
