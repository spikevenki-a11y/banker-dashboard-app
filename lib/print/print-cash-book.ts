"use client"

import {
  CASH_BOOK_PAGE,
  buildCashBookHtml,
  buildCashBookMeasureHtml,
  estimateCashBookLayout,
  type CashBookData,
  type CashBookLayout,
} from "./cash-book"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the Cash Book's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureCashBookLayout(data: CashBookData): Promise<CashBookLayout> {
  const layout = await measureInIframe(buildCashBookMeasureHtml(data), (doc, win): CashBookLayout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    const flows = Array.from(doc.querySelectorAll<HTMLElement>(".m-flow"))
    const first = flows[0]
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      // Header row + the table's top and bottom borders
      theadMm: h(first?.querySelector(".book thead") ?? null) + 1,
      totalsMm: Math.max(...flows.map((f) => h(f.querySelector(".totals-block"), true)), 0),
      denomMm: h(first?.querySelector(".denom") ?? null, true),
      rowMm: flows.map((f) => Array.from(f.querySelectorAll(".book tbody tr")).map((tr) => h(tr))),
    }
  })
  // A broken measurement (e.g. layout not ready) must never produce a useless layout
  if (!layout || !(layout.bodyMm > 50) || !(layout.theadMm > 0) || !(layout.denomMm > 0)) return estimateCashBookLayout(data)
  return layout
}

/** The Cash Book as a finished, paginated Letter document (same for preview, print and PDF). */
export async function buildCashBookDocument(data: CashBookData): Promise<string> {
  return buildCashBookHtml(data, await measureCashBookLayout(data))
}

/**
 * Loads the Cash Book for a date (or range, max 31 days) and prints it,
 * opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * Throws with the API's message on failure.
 */
export async function printCashBook(
  from: string,
  to: string = from,
  mode: "print" | "preview" | "pdf" = "print"
): Promise<void> {
  // Open the tab first so the browser treats it as part of the click (popup blockers)
  const win = mode === "preview" ? window.open("", "_blank") : null

  try {
    const qs = new URLSearchParams({ from, to: to || from })
    const res = await fetch(`/api/reports/cash-book?${qs}`, { credentials: "include" })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Failed to load cash book")

    const html = await buildCashBookDocument({
      ...(data as CashBookData),
      generatedOn: new Date(),
    })

    if (mode === "pdf") {
      await downloadHtmlAsPdf(html, `Cash-Book-${from}${to && to !== from ? `-to-${to}` : ""}.pdf`, {
        fixedPages: { widthMm: CASH_BOOK_PAGE.widthMm, heightMm: CASH_BOOK_PAGE.heightMm },
      })
    } else if (win) {
      win.document.open()
      win.document.write(html)
      win.document.close()
    } else {
      printHtml(html)
    }
  } catch (err) {
    win?.close()
    throw err
  }
}
