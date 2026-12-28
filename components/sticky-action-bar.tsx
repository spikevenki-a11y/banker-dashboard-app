"use client"

import type * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Action buttons kept visible at the bottom of a long page (KAN-259): the bar sticks
 * to the bottom of the dashboard's scrolling area while the page scrolls, and sits
 * after the last section when the page ends, so it never covers content.
 *
 * Put it as the last child of the page content, with the buttons in their usual order.
 * No scrolling element (overflow-auto / overflow-y-auto) may sit between it and the
 * dashboard's <main>, or it sticks to that element instead.
 *
 *   <StickyActionBar>
 *     <Button variant="outline">Reset</Button>
 *     <Button>Save</Button>
 *   </StickyActionBar>
 */
export function StickyActionBar({
  children,
  start,
  className,
}: {
  children: React.ReactNode
  /** Optional content on the left (e.g. a short status line) */
  start?: React.ReactNode
  className?: string
}) {
  return (
    <div
      role="toolbar"
      aria-label="Page actions"
      className={cn(
        "sticky bottom-0 z-20 mt-6 flex flex-wrap items-center gap-3 rounded-lg border bg-background/95 px-4 py-3 shadow-md backdrop-blur supports-[backdrop-filter]:bg-background/80",
        className
      )}
    >
      {start ? <div className="min-w-0 flex-1 text-sm text-muted-foreground">{start}</div> : null}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-3">{children}</div>
    </div>
  )
}
