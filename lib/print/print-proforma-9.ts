"use client"

import {
  P9_PAGE,
  buildProforma9Html,
  buildProforma9MeasureHtml,
  estimateProforma9Layout,
  proforma9FileTitle,
  type Proforma9Data,
  type Proforma9Layout,
} from "./proforma-9"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the page breaks, by rendering an unpaginated copy in a
 * hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma9Layout(data: Proforma9Data): Promise<Proforma9Layout> {
  const layout = await measureInIframe(buildProforma9MeasureHtml(data), (doc, win): Proforma9Layout => {
    const h = (el: Element | null) => heightMm(win, el)
    const loans = Array.from(doc.querySelectorAll(".m-loan")).map((el) => {
      const trs = Array.from(el.querySelectorAll(".m-rows table.led > tbody > tr"))
      return { partMm: h(el.querySelector(".m-part")), rowMm: trs.slice(0, -1).map((tr) => h(tr)), totalMm: h(trs[trs.length - 1] ?? null) }
    })
    const sumTrs = Array.from(doc.querySelectorAll("#m-sum table.led > tbody > tr"))
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      headMm: h(doc.querySelector("#m-head")) + 0.3,
      endMm: h(doc.querySelector("#m-end")),
      loans,
      sumHeadMm: h(doc.querySelector("#m-sumhead")) + 0.3,
      sumRowMm: sumTrs.slice(0, -1).map((tr) => h(tr)),
      sumTotalMm: h(sumTrs[sumTrs.length - 1] ?? null),
    }
  })
  const ok =
    layout &&
    layout.bodyMm > 80 &&
    layout.headMm > 0 &&
    layout.endMm > 0 &&
    layout.loans.length === data.ledgers.length &&
    layout.loans.every((l, i) => l.partMm > 0 && l.totalMm > 0 && l.rowMm.length === Math.max(1, data.ledgers[i].rows.length) && l.rowMm.every((v) => v > 0))
  return ok ? layout! : estimateProforma9Layout(data)
}

/** The ledger as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma9Document(data: Proforma9Data): Promise<string> {
  return buildProforma9Html(data, await measureProforma9Layout(data))
}

/**
 * Prints the ledger, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma9(data: Proforma9Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = await buildProforma9Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma9FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P9_PAGE.widthMm, heightMm: P9_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
