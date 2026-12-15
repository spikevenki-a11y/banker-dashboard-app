"use client"

import {
  P5_PAGE,
  buildProforma5Html,
  buildProforma5MeasureHtml,
  estimateProforma5Layout,
  ledgerRowsHtml,
  proforma5FileTitle,
  type Proforma5Data,
  type Proforma5Layout,
} from "./proforma-5"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

const ledgersOf = (d: Proforma5Data) => (d.report.ledgers.length ? d.report.ledgers : [null])

/**
 * Measures the real heights that decide the page breaks, by rendering an unpaginated copy in a
 * hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma5Layout(data: Proforma5Data): Promise<Proforma5Layout> {
  const layout = await measureInIframe(buildProforma5MeasureHtml(data), (doc, win): Proforma5Layout => {
    const h = (el: Element | null) => heightMm(win, el)
    const rowSets = Array.from(doc.querySelectorAll(".m-rows")).map((el) => Array.from(el.querySelectorAll("table.reg > tbody > tr")))
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      boxMm: h(doc.querySelector("#m-box")),
      purposeMm: Array.from(doc.querySelectorAll(".m-pur")).map((el) => h(el)),
      headMm: h(doc.querySelector("#m-head")) + 0.3,
      rowMm: rowSets.map((trs) => trs.slice(0, -1).map((tr) => h(tr))),
      totalMm: h(rowSets[0]?.[rowSets[0].length - 1] ?? null),
      summaryMm: h(doc.querySelector("#m-sum")),
      endMm: h(doc.querySelector("#m-end")),
    }
  })
  const ls = ledgersOf(data)
  const ok =
    layout &&
    layout.bodyMm > 80 &&
    layout.headMm > 0 &&
    layout.endMm > 0 &&
    layout.totalMm > 0 &&
    layout.boxMm > 0 &&
    layout.purposeMm.length === ls.length &&
    layout.rowMm.length === ls.length &&
    layout.rowMm.every((r, i) => r.length === ledgerRowsHtml(ls[i]).length && r.every((v) => v > 0))
  return ok ? layout! : estimateProforma5Layout(data)
}

/** The ledger as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma5Document(data: Proforma5Data): Promise<string> {
  return buildProforma5Html(data, await measureProforma5Layout(data))
}

/**
 * Prints the ledger, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma5(data: Proforma5Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = await buildProforma5Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma5FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P5_PAGE.widthMm, heightMm: P5_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
