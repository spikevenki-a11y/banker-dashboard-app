"use client"

/**
 * Saves a print-ready HTML document (the same one printHtml prints) as an A4 PDF.
 *
 * The document is rendered in a hidden iframe; every `<section class="sheet">` starts
 * on a new PDF page (portrait, or landscape for `.sheet.landscape`), exactly like the
 * page breaks in print. A sheet taller than one page continues on the next page,
 * breaking only between rows, paragraphs and list items so no text line is cut, and
 * never inside a `.keep` block.
 *
 * If the document has a `.gen-foot` element (see generated-footer.ts), it is hidden and
 * its `data-left` / `data-right` text is drawn in the bottom margin of every PDF page.
 */

const MARGIN_MM = 12
const A4 = { w: 210, h: 297 }
const PX_PER_MM = 96 / 25.4
const SCALE = 2 // canvas resolution multiplier (sharp text at A4)
// html2canvas measures some text (justified Tamil lines) slightly wider than the browser
// lays it out; capture a strip of the right margin too so line ends are never cut off
const OVERFLOW_MM = 4

// Elements whose bottom edge is a safe place to start a new page
const BREAK_AFTER = "tr, p, li, h2, h3, table, .meta, .sigs, .office-sigs, .head-box, .title, .title-en, .opt"

function waitForLoad(win: Window, doc: Document): Promise<void> {
  const loaded = new Promise<void>((resolve) => {
    if (doc.readyState === "complete") resolve()
    else win.addEventListener("load", () => resolve(), { once: true })
  })
  const fonts = loaded.then(() => (doc as Document & { fonts?: FontFaceSet }).fonts?.ready).then(() => undefined)
  const timeout = new Promise<void>((r) => setTimeout(r, 5000))
  return Promise.race([fonts, timeout])
}

/** Candidate page-break offsets (CSS px from the sheet top), sorted. */
function breakOffsets(sheet: HTMLElement): number[] {
  const top = sheet.getBoundingClientRect().top
  const out = new Set<number>()
  sheet.querySelectorAll<HTMLElement>(BREAK_AFTER).forEach((el) => {
    if (el.closest(".keep") && !el.classList.contains("keep")) return
    out.add(Math.round(el.getBoundingClientRect().bottom - top))
  })
  sheet.querySelectorAll<HTMLElement>(".keep").forEach((el) => {
    const r = el.getBoundingClientRect()
    out.add(Math.round(r.top - top))
    out.add(Math.round(r.bottom - top))
  })
  return [...out].sort((a, b) => a - b)
}

export type HtmlToPdfOptions = {
  /**
   * The document is already laid out as fixed-size pages (one `<section class="sheet">`
   * per page, margins included, e.g. the Cash Book on US Letter). Each sheet becomes
   * exactly one PDF page of this size, with no extra margin and no slicing.
   */
  fixedPages?: { widthMm: number; heightMm: number }
}

export async function downloadHtmlAsPdf(html: string, fileName: string, options: HtmlToPdfOptions = {}): Promise<void> {
  if (typeof document === "undefined") return

  const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([import("jspdf"), import("html2canvas")])

  const iframe = document.createElement("iframe")
  iframe.setAttribute("aria-hidden", "true")
  // Rendered (not display:none) but off-screen, wide enough for a landscape sheet
  iframe.style.cssText = "position:fixed;left:-12000px;top:0;width:1200px;height:1200px;border:0;background:#fff"
  document.body.appendChild(iframe)

  try {
    const doc = iframe.contentDocument
    const win = iframe.contentWindow
    if (!doc || !win) throw new Error("Unable to prepare the PDF")

    doc.open()
    doc.write(html)
    doc.close()

    // On screen there are no @page margins: give each sheet the printable width instead
    // (fixed-page documents already have their exact page size and margins)
    const style = doc.createElement("style")
    style.textContent = `
      html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
      .sheet { box-sizing: content-box !important; width: ${A4.w - 2 * MARGIN_MM}mm; padding-right: ${OVERFLOW_MM}mm !important; margin: 0 0 40px; background: #fff; }
      .sheet.landscape { width: ${A4.h - 2 * MARGIN_MM}mm; }`
    if (!options.fixedPages) doc.head.appendChild(style)
    else {
      // Capture pages without the on-screen preview desk (grey background, gaps, shadows)
      const flat = doc.createElement("style")
      flat.textContent = `html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
        .sheet { margin: 0 !important; box-shadow: none !important; }`
      doc.head.appendChild(flat)
    }

    // Per-page footer: read its text, then hide the in-sheet copies (drawn per page below)
    const footEl = doc.querySelector<HTMLElement>(".gen-foot")
    const footer = footEl
      ? { left: footEl.dataset.left ?? "", right: footEl.dataset.right ?? "" }
      : null
    if (footer) style.textContent += `
      .gen-foot { display: none !important; }`

    await waitForLoad(win, doc)

    if (options.fixedPages) {
      await savePagedDocument(doc, fileName, options.fixedPages, jsPDF, html2canvas)
      return
    }

    const sheets = Array.from(doc.querySelectorAll<HTMLElement>("section.sheet"))
    const targets = sheets.length > 0 ? sheets : [doc.body]

    let pdf: InstanceType<typeof jsPDF> | null = null

    for (const sheet of targets) {
      const landscape = sheet.classList.contains("landscape")
      const orientation = landscape ? "landscape" : "portrait"
      const pageW = landscape ? A4.h : A4.w
      const pageH = landscape ? A4.w : A4.h
      const contentWmm = pageW - 2 * MARGIN_MM
      const captureWmm = contentWmm + OVERFLOW_MM // layout width + the overflow strip
      const contentHmm = pageH - 2 * MARGIN_MM

      const canvas = await html2canvas(sheet, {
        scale: SCALE,
        backgroundColor: "#ffffff",
        logging: false,
        useCORS: true,
        windowWidth: 1200,
      })

      // CSS px ↔ mm for this sheet (rendered width = printable width + overflow strip)
      const cssW = sheet.getBoundingClientRect().width || captureWmm * PX_PER_MM
      const mmPerCss = captureWmm / cssW
      const totalCss = canvas.height / SCALE
      const pageCss = contentHmm / mmPerCss
      const breaks = breakOffsets(sheet)

      let start = 0
      while (start < totalCss - 1) {
        let end = Math.min(start + pageCss, totalCss)
        if (end < totalCss) {
          // Latest safe break on this page, but not so early that the page is mostly empty
          const safe = breaks.filter((b) => b > start + pageCss * 0.3 && b <= start + pageCss)
          if (safe.length > 0) end = safe[safe.length - 1]
        }

        const sliceHpx = Math.max(1, Math.round((end - start) * SCALE))
        const slice = document.createElement("canvas")
        slice.width = canvas.width
        slice.height = sliceHpx
        const ctx = slice.getContext("2d")!
        ctx.fillStyle = "#ffffff"
        ctx.fillRect(0, 0, slice.width, slice.height)
        ctx.drawImage(canvas, 0, Math.round(start * SCALE), canvas.width, sliceHpx, 0, 0, canvas.width, sliceHpx)

        if (!pdf) pdf = new jsPDF({ orientation, unit: "mm", format: "a4", compress: true })
        else pdf.addPage("a4", orientation)
        pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", MARGIN_MM, MARGIN_MM, captureWmm, (end - start) * mmPerCss)

        start = end
      }
    }

    if (!pdf) throw new Error("Nothing to save")

    if (footer) {
      const pages = pdf.getNumberOfPages()
      for (let i = 1; i <= pages; i++) {
        pdf.setPage(i)
        const w = pdf.internal.pageSize.getWidth()
        const h = pdf.internal.pageSize.getHeight()
        const y = h - MARGIN_MM / 2
        pdf.setFont("helvetica", "normal")
        pdf.setFontSize(8)
        pdf.setTextColor(0, 0, 0)
        pdf.text(footer.left, MARGIN_MM, y, { baseline: "middle" })
        pdf.text(footer.right, w - MARGIN_MM, y, { baseline: "middle", align: "right" })
      }
    }

    pdf.save(fileName)
  } finally {
    iframe.remove()
  }
}

/** One PDF page per `section.sheet`, each captured whole at the given page size. */
async function savePagedDocument(
  doc: Document,
  fileName: string,
  page: { widthMm: number; heightMm: number },
  jsPDF: typeof import("jspdf").default,
  html2canvas: typeof import("html2canvas").default
): Promise<void> {
  const sheets = Array.from(doc.querySelectorAll<HTMLElement>("section.sheet"))
  if (sheets.length === 0) throw new Error("Nothing to save")
  const landscape = page.widthMm > page.heightMm
  const pdf = new jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "mm", format: [page.widthMm, page.heightMm], compress: true })

  for (let i = 0; i < sheets.length; i++) {
    const canvas = await html2canvas(sheets[i], { scale: SCALE, backgroundColor: "#ffffff", logging: false, useCORS: true, windowWidth: 1200 })
    if (i > 0) pdf.addPage([page.widthMm, page.heightMm], landscape ? "landscape" : "portrait")
    // The sheet is the page: fill the width and keep the captured aspect ratio
    const h = Math.min(page.heightMm, (canvas.height / canvas.width) * page.widthMm)
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.95), "JPEG", 0, 0, page.widthMm, h)
  }
  pdf.save(fileName)
}
