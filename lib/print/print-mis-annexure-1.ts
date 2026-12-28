"use client"

import { A1_PAGE, a1FileTitle, buildA1Html, type A1Data } from "./mis-annexure-1"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"

/**
 * Prints the Annexure, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 * The Annexure is always one page, so no measuring is needed.
 */
export async function outputA1(data: A1Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = buildA1Html({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${a1FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: A1_PAGE.widthMm, heightMm: A1_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
