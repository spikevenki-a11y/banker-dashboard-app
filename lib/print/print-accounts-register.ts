"use client"

import {
  REGISTER_PAGE,
  buildRegisterHtml,
  buildRegisterMeasureHtml,
  estimateRegisterLayout,
  registerFileTitle,
  registerSections,
  type AccountsRegisterData,
  type AccountsRegisterLayout,
} from "./accounts-register"
import { downloadHtmlAsPdf } from "./html-to-pdf"
import { printHtml } from "./print-html"
import { heightMm, measureInIframe } from "./paged-measure"

/**
 * Measures the real heights that decide the register's page breaks, by rendering an
 * unpaginated copy in a hidden iframe. Falls back to estimates if that is not possible.
 */
export async function measureRegisterLayout(data: AccountsRegisterData): Promise<AccountsRegisterLayout> {
  const count = registerSections(data).length
  const layout = await measureInIframe(buildRegisterMeasureHtml(data), (doc, win): AccountsRegisterLayout => {
    const h = (el: Element | null, withMargin = false) => heightMm(win, el, withMargin)
    const sections = Array.from({ length: count }, (_, si) => {
      const box = doc.querySelector(`[data-s="${si}"]`)
      const rows = Array.from(box?.querySelectorAll("tbody > tr") ?? [])
      const tail = box?.querySelector(".m-tail") ?? null
      // Title + headings + the table's borders: everything in the section above its first row and
      // below its last, apart from the block under the table
      const all = h(box)
      const rowsMm = rows.map((tr) => h(tr))
      const tailMm = tail && tail.innerHTML.trim() ? h(tail) : 0
      return { headMm: Math.max(0, all - rowsMm.reduce((t, x) => t + x, 0) - tailMm) + 0.3, lineMm: rowsMm, tailMm }
    })
    return {
      bodyMm: h(doc.querySelector("#m-page .pg-body")),
      endMm: h(doc.querySelector(".m-flow > .gen"), true),
      sections,
    }
  })
  if (!layout || !(layout.bodyMm > 60) || !(layout.endMm > 0) || layout.sections.some((s) => !(s.headMm > 0) || s.lineMm.some((x) => !(x > 0)))) {
    return estimateRegisterLayout(data)
  }
  return layout
}

/** The register as a finished, paginated A4 landscape document (same for preview, print and PDF). */
export async function buildRegisterDocument(data: AccountsRegisterData): Promise<string> {
  return buildRegisterHtml(data, await measureRegisterLayout(data))
}

/**
 * Prints the register, opens it in a new tab ("preview"), or saves it as a PDF ("pdf").
 * `win` may be a tab opened by the caller during the click (so popup blockers allow it).
 */
export async function outputRegister(
  data: AccountsRegisterData,
  mode: "print" | "preview" | "pdf",
  win: Window | null = null,
): Promise<void> {
  const html = await buildRegisterDocument({ ...data, generatedOn: data.generatedOn ?? new Date() })
  if (mode === "pdf") {
    await downloadHtmlAsPdf(html, `${registerFileTitle(data)}.pdf`, {
      fixedPages: { widthMm: REGISTER_PAGE.widthMm, heightMm: REGISTER_PAGE.heightMm },
    })
  } else if (mode === "preview" && win) {
    win.document.open()
    win.document.write(html)
    win.document.close()
  } else {
    printHtml(html)
  }
}
