"use client"

import { A5_PAGE, a5FileTitle, buildA5Html, buildA5MeasureHtml, estimateA5Layout, tableLines, type A5Data, type A5Layout } from "./mis-annexure-5"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the page breaks, by rendering an unpaginated copy in a
 * hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureA5Layout(data: A5Data): Promise<A5Layout> {
  const n = tableLines(data).length
  const layout = await measureInIframe(buildA5MeasureHtml(data), (doc, win): A5Layout => {
    const h = (el: Element | null) => heightMm(win, el)
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      headMm: h(doc.querySelector("#m-head")) + 0.3,
      endMm: h(doc.querySelector("#m-end")),
      lineMm: Array.from(doc.querySelectorAll("#m-lines table.a5 > tbody > tr")).map((tr) => h(tr)),
    }
  })
  if (!layout || !(layout.bodyMm > 80) || !(layout.headMm > 0) || !(layout.endMm > 0) || layout.lineMm.length !== n || layout.lineMm.some((v) => !(v > 0))) {
    return estimateA5Layout(data)
  }
  return layout
}

/** The Annexure as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildA5Document(data: A5Data): Promise<string> {
  return buildA5Html(data, await measureA5Layout(data))
}

/**
 * Prints the Annexure, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputA5(data: A5Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = await buildA5Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${a5FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: A5_PAGE.widthMm, heightMm: A5_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
