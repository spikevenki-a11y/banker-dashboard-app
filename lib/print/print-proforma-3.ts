"use client"

import {
  P3_PAGE,
  buildProforma3Html,
  buildProforma3MeasureHtml,
  estimateProforma3Layout,
  proforma3FileTitle,
  type Proforma3Data,
  type Proforma3Layout,
} from "./proforma-3"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"
import { photoDataUrl } from "./print-proforma-2"

/** The account holder's photo, embedded so it prints from the ledger's own document; else "(Affix Photo)". */
export async function withAccountPhoto(data: Proforma3Data): Promise<Proforma3Data> {
  const id = data.account.photoId
  if (!id || data.account.photoDataUrl) return data
  return { ...data, account: { ...data.account, photoDataUrl: await photoDataUrl(id) } }
}

/**
 * Measures the real heights that decide the ledger's page breaks, by rendering an unpaginated
 * copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma3Layout(data: Proforma3Data): Promise<Proforma3Layout> {
  const layout = await measureInIframe(buildProforma3MeasureHtml(data), (doc, win): Proforma3Layout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    const rows = Array.from(doc.querySelectorAll("#m-led > tbody > tr"))
    const rowMm = rows.map((tr) => h(tr))
    const lineMm = rowMm.slice(0, -1)
    const totalMm = rowMm[rowMm.length - 1] ?? 0
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      boxMm: h(doc.querySelector("#m-box")),
      contdMm: h(doc.querySelector("#m-contd")),
      // Headings and the table's borders: the table less its rows
      headMm: Math.max(0, h(doc.querySelector("#m-led")) - rowMm.reduce((t, x) => t + x, 0)) + 0.3,
      lineMm,
      totalMm,
      summaryMm: h(doc.querySelector("#m-summ")),
      endMm: h(doc.querySelector(".m-flow > .gen"), true),
    }
  })
  if (
    !layout ||
    !(layout.bodyMm > 60) ||
    !(layout.boxMm > 0) ||
    !(layout.headMm > 0) ||
    !(layout.totalMm > 0) ||
    !(layout.endMm > 0) ||
    layout.lineMm.length !== data.ledger.lines.length ||
    layout.lineMm.some((x) => !(x > 0))
  ) {
    return estimateProforma3Layout(data)
  }
  return layout
}

/** The ledger as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildProforma3Document(data: Proforma3Data): Promise<string> {
  const withPhoto = await withAccountPhoto(data)
  return buildProforma3Html(withPhoto, await measureProforma3Layout(withPhoto))
}

/**
 * Prints the ledger, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma3(
  data: Proforma3Data,
  mode: "print" | "preview" | "pdf",
  win: Window | null = null,
): Promise<void> {
  const html = await buildProforma3Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma3FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P3_PAGE.widthMm, heightMm: P3_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
