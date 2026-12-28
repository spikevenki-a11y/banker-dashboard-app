"use client"

import { A13_PAGE, a13FileTitle, buildA13Html, type A13Data } from "./mis-annexure-13"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"

/**
 * Prints the Annexure, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 * The Annexure is always one page, so no measuring is needed.
 */
export async function outputA13(data: A13Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = buildA13Html({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${a13FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: A13_PAGE.widthMm, heightMm: A13_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
