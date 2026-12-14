"use client"

import {
  PROFORMA1_PAGE,
  buildProforma1Html,
  buildProforma1MeasureHtml,
  estimateProforma1Layout,
  proforma1FileTitle,
  type Proforma1Data,
  type Proforma1Layout,
} from "./proforma-1"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the ledger's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma1Layout(data: Proforma1Data): Promise<Proforma1Layout> {
  const layout = await measureInIframe(buildProforma1MeasureHtml(data), (doc, win): Proforma1Layout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    const flow = doc.querySelector(".m-flow")
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      // Heading rows + the table's top and bottom borders
      theadMm: h(flow?.querySelector(".ledger thead") ?? null) + 1,
      // Grand total block (with its top margin) and Generated On / By
      endMm: h(flow?.querySelector(".grand") ?? null, true) + h(flow?.querySelector(".gen") ?? null, true),
      lineMm: Array.from(flow?.querySelectorAll(".ledger tbody tr") ?? []).map((tr) => h(tr)),
    }
  })
  if (!layout || !(layout.bodyMm > 50) || !(layout.theadMm > 0) || !(layout.endMm > 0)) return estimateProforma1Layout(data)
  return layout
}

/** The ledger as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma1Document(data: Proforma1Data): Promise<string> {
  return buildProforma1Html(data, await measureProforma1Layout(data))
}

/**
 * Prints the ledger, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma1(
  data: Proforma1Data,
  mode: "print" | "preview" | "pdf",
  win: Window | null = null,
): Promise<void> {
  const html = await buildProforma1Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma1FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: PROFORMA1_PAGE.widthMm, heightMm: PROFORMA1_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
