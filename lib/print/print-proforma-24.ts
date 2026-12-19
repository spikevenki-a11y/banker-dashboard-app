"use client"

import {
  P24_PAGE,
  buildProforma24Html,
  buildProforma24MeasureHtml,
  estimateProforma24Layout,
  proforma24FileTitle,
  registerRowsHtml,
  type Proforma24Data,
  type Proforma24Layout,
} from "./proforma-24"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the page breaks, by rendering an unpaginated copy in a
 * hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma24Layout(data: Proforma24Data): Promise<Proforma24Layout> {
  const layout = await measureInIframe(buildProforma24MeasureHtml(data), (doc, win): Proforma24Layout => {
    const h = (el: Element | null) => heightMm(win, el)
    const trs = Array.from(doc.querySelectorAll("#m-rows table.reg > tbody > tr"))
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      headMm: h(doc.querySelector("#m-head")) + 0.3,
      rowMm: trs.slice(0, -1).map((tr) => h(tr)),
      totalMm: h(trs[trs.length - 1] ?? null),
      endMm: h(doc.querySelector("#m-end")),
    }
  })
  const ok =
    layout &&
    layout.bodyMm > 80 &&
    layout.headMm > 0 &&
    layout.endMm > 0 &&
    layout.totalMm > 0 &&
    layout.rowMm.length === registerRowsHtml(data).length &&
    layout.rowMm.every((v) => v > 0)
  return ok ? layout! : estimateProforma24Layout(data)
}

/** The register as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma24Document(data: Proforma24Data): Promise<string> {
  return buildProforma24Html(data, await measureProforma24Layout(data))
}

/**
 * Prints the register, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma24(data: Proforma24Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = await buildProforma24Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma24FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P24_PAGE.widthMm, heightMm: P24_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
