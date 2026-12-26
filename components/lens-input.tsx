"use client"

import * as React from "react"
import { Loader2, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type LensInputProps = React.ComponentProps<"input"> & {
  /** Opens the search popup for this field */
  onLensClick: () => void
  /** Accessible name / tooltip for the lens, e.g. "Search savings account" */
  lensLabel: string
  /** Classes for the outer wrapper (width, grid span, ...); `className` styles the input */
  wrapperClassName?: string
  /** Shows a spinner in the lens while the page looks up the typed number */
  busy?: boolean
  /** "sm" matches a compact h-8 field (e.g. `className="h-8 text-xs"`) */
  lensSize?: "default" | "sm"
}

/**
 * A text field with the search lens joined to its right end. The field itself is a
 * normal Input: typing, Enter, blur and every handler passed in work unchanged.
 * The lens is a plain button (never submits the form around it) and does not take
 * focus from the field on mouse-down, so a lookup-on-blur is not triggered by it.
 */
export function LensInput({ onLensClick, lensLabel, wrapperClassName, busy = false, lensSize = "default", className, disabled, ...props }: LensInputProps) {
  return (
    <div className={cn("flex w-full min-w-0", wrapperClassName)}>
      <Input {...props} disabled={disabled} className={cn("rounded-r-none", className)} />
      <button
        type="button"
        aria-label={lensLabel}
        title={lensLabel}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onLensClick}
        className={cn(
          lensSize === "sm" ? "h-8 w-8" : "h-9 w-10",
          "inline-flex shrink-0 items-center justify-center rounded-r-md border border-l-0 border-input bg-primary/5 text-primary shadow-xs transition-colors outline-none hover:bg-primary/10 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30",
        )}
      >
        {busy ? (
          <Loader2 className={cn(lensSize === "sm" ? "h-3.5 w-3.5" : "h-4 w-4", "animate-spin")} aria-hidden="true" />
        ) : (
          <Search className={lensSize === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" />
        )}
      </button>
    </div>
  )
}
