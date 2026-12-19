"use client"

import {
  DAY_BOOK_PAGE,
  buildDayBookHtml,
  buildDayBookMeasureHtml,
  estimateDayBookLayout,
  type DayBookData,
  type DayBookLayout,
} from "./day-book"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the Day Book's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureDayBookLayout(data: DayBookData): Promise<DayBookLayout> {
  const layout = await measureInIframe(buildDayBookMeasureHtml(data), (doc, win): DayBookLayout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    const flow = doc.querySelector(".m-flow")
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      // Column headings + the table's top and bottom borders
      theadMm: h(flow?.querySelector(".book thead") ?? null) + 1,
      closingMm: h(flow?.querySelector(".closing") ?? null, true),
      rowMm: Array.from(flow?.querySelectorAll(".book tbody tr") ?? []).map((tr) => h(tr)),
    }
  })
  // A broken measurement (e.g. layout not ready) must never produce a useless layout
  if (!layout || !(layout.bodyMm > 50) || !(layout.theadMm > 0) || !(layout.closingMm > 0)) return estimateDayBookLayout(data)
  return layout
}

/** The Day Book as a finished, paginated Legal landscape document (same for preview, print and PDF). */
export async function buildDayBookDocument(data: DayBookData): Promise<string> {
  return buildDayBookHtml(data, await measureDayBookLayout(data))
}

/**
 * Loads the Day Book for a date and prints it (hidden iframe), opens it in a new
 * tab ("preview"), or saves it as a Legal landscape PDF ("pdf"). All three use the
 * same paginated document. Throws with the API's message on failure.
 */
export async function printDayBook(date: string, mode: "print" | "preview" | "pdf" = "print"): Promise<void> {
  // Open the tab first so the browser treats it as part of the click (popup blockers)
  const win = mode === "preview" ? window.open("", "_blank") : null

  try {
    const res = await fetch(`/api/reports/day-book?date=${encodeURIComponent(date)}`, { credentials: "include" })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Failed to load day book")

    const html = await buildDayBookDocument({
      ...(data as DayBookData),
      generatedOn: new Date(),
    })

    if (mode === "pdf") {
      await downloadHtmlAsPdf(html, `Day-Book-${date}.pdf`, {
        fixedPages: { widthMm: DAY_BOOK_PAGE.widthMm, heightMm: DAY_BOOK_PAGE.heightMm },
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
