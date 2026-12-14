"use client"

import {
  P22_PAGE,
  accountLines,
  buildProforma22Html,
  buildProforma22MeasureHtml,
  estimateProforma22Layout,
  proforma22FileTitle,
  type Proforma22Data,
  type Proforma22Layout,
} from "./proforma-22"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the register's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureProforma22Layout(data: Proforma22Data): Promise<Proforma22Layout> {
  const accs = data.register.accounts
  const layout = await measureInIframe(buildProforma22MeasureHtml(data), (doc, win): Proforma22Layout => {
    const h = (el: Element | null) => heightMm(win, el)
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      endMm: h(doc.querySelector("#m-end")),
      accounts: accs.map((_, ai) => {
        const block = doc.querySelector(`[data-a="${ai}"]`)
        const rows = Array.from(block?.querySelectorAll("table.rec > tbody > tr") ?? []).map((tr) => h(tr))
        // Scheme heading, box, title and column headings: the block less its rows
        return {
          headMm: Math.max(0, h(block) - rows.reduce((t, x) => t + x, 0)) + 0.3,
          contdMm: h(doc.querySelector(`[data-c="${ai}"]`)) + 0.3,
          lineMm: rows,
        }
      }),
    }
  })
  if (
    !layout ||
    !(layout.bodyMm > 100) ||
    !(layout.endMm > 0) ||
    layout.accounts.some((x, i) => !(x.headMm > 0) || !(x.contdMm > 0) || x.lineMm.length !== accountLines(accs[i]).length || x.lineMm.some((v) => !(v > 0)))
  ) {
    return estimateProforma22Layout(data)
  }
  return layout
}

/** The register as a finished, paginated A4 portrait document (same for preview, print and PDF). */
export async function buildProforma22Document(data: Proforma22Data): Promise<string> {
  return buildProforma22Html(data, await measureProforma22Layout(data))
}

/**
 * Prints the register, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputProforma22(data: Proforma22Data, mode: "print" | "preview" | "pdf", win: Window | null = null): Promise<void> {
  const html = await buildProforma22Document({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${proforma22FileTitle(data)}.pdf`, {
      fixedPages: { widthMm: P22_PAGE.widthMm, heightMm: P22_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
