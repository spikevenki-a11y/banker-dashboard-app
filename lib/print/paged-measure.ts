"use client"

import { waitForImages } from "./report-logo"

/** CSS px → mm (CSS fixes 96 px to the inch, whatever the screen). */
export const MM_PER_PX = 25.4 / 96

/** Height of an element in mm, optionally including its top margin. */
export function heightMm(win: Window, el: Element | null, withTopMargin = false): number {
  if (!el) return 0
  const px = el.getBoundingClientRect().height
  const margin = withTopMargin ? parseFloat(win.getComputedStyle(el).marginTop) || 0 : 0
  return (px + margin) * MM_PER_PX
}

/**
 * Renders `html` in a hidden, off-screen iframe, waits for fonts and images, and runs
 * `measure` on it. Used by the paginated reports (Cash Book, Day Book) to measure real
 * row and block heights before splitting the report into fixed-size pages.
 * Returns null when it cannot measure (no DOM, or the measurement throws).
 */
export async function measureInIframe<T>(html: string, measure: (doc: Document, win: Window) => T): Promise<T | null> {
  if (typeof document === "undefined") return null

  const iframe = document.createElement("iframe")
  iframe.setAttribute("aria-hidden", "true")
  iframe.style.cssText = "position:fixed;left:-20000px;top:0;width:1600px;height:1200px;border:0;visibility:hidden"
  document.body.appendChild(iframe)
  try {
    const doc = iframe.contentDocument
    const win = iframe.contentWindow
    if (!doc || !win) return null
    doc.open()
    doc.write(html)
    doc.close()
    await new Promise<void>((resolve) => {
      if (doc.readyState === "complete") resolve()
      else win.addEventListener("load", () => resolve(), { once: true })
    })
    await Promise.race([(doc as Document & { fonts?: FontFaceSet }).fonts?.ready, new Promise((r) => setTimeout(r, 3000))])
    await waitForImages(doc)
    return measure(doc, win)
  } catch {
    return null
  } finally {
    iframe.remove()
  }
}
