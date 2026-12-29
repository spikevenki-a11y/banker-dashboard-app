"use client"

import { Fragment, useState, useRef, useEffect, useId } from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"
import { ChevronDown, Check, Search } from "lucide-react"
import { cn } from "@/lib/utils"

export type SearchableSelectOption = {
  value: string
  label: string
  /** Heading shown above the option; keep options of the same group next to each other */
  group?: string
}

type SearchableSelectProps = {
  /** Id of the trigger button, for <Label htmlFor> */
  id?: string
  options: SearchableSelectOption[]
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  disabled?: boolean
  className?: string
  /** Extra classes for the floating menu, e.g. to make it wider than the trigger */
  contentClassName?: string
  /** Note that stays visible below the option list */
  footer?: string
  "aria-invalid"?: boolean
  "aria-describedby"?: string
}

/**
 * Select with a search box.
 *
 * The menu is rendered in a portal on <body> (Radix Popover), so it floats above
 * the page and is never clipped by, or makes scrollable, a parent with overflow
 * (e.g. a table wrapper with overflow-x-auto). It stays attached to its trigger,
 * flips above it when there is not enough room below, and only the option list
 * scrolls.
 *
 * Keyboard: Arrow Up/Down move, Enter selects, Esc closes, Home/End jump.
 */
export function SearchableSelect({
  id,
  options,
  value,
  onValueChange,
  placeholder = "Select an option",
  searchPlaceholder = "Search...",
  disabled = false,
  className,
  contentClassName,
  footer,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedby,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const idPrefix = useId()

  const selectedLabel = options.find((o) => o.value === value)?.label

  const filtered = options.filter((o) =>
    o.label.toLowerCase().includes(search.toLowerCase())
  )

  function setOpenState(next: boolean) {
    setOpen(next)
    if (next) {
      // Start on the selected option
      setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    } else {
      setSearch("")
    }
  }

  function handleSelect(optionValue: string) {
    onValueChange(optionValue)
    setOpenState(false)
  }

  // Keep the highlighted option in view
  useEffect(() => {
    if (!open) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" })
  }, [active, open])

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const last = filtered.length - 1
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActive((i) => (i >= last ? 0 : i + 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActive((i) => (i <= 0 ? last : i - 1))
    } else if (e.key === "Home") {
      e.preventDefault()
      setActive(0)
    } else if (e.key === "End") {
      e.preventDefault()
      setActive(last)
    } else if (e.key === "Enter") {
      e.preventDefault()
      const option = filtered[active]
      if (option) handleSelect(option.value)
    }
  }

  return (
    <div className={cn("relative", className)}>
      <PopoverPrimitive.Root open={open} onOpenChange={setOpenState} modal>
        <PopoverPrimitive.Trigger asChild>
          <button
            id={id}
            type="button"
            disabled={disabled}
            role="combobox"
            aria-expanded={open}
            aria-invalid={ariaInvalid}
            aria-describedby={ariaDescribedby}
            className={cn(
              "flex h-9 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm ring-offset-background",
              "focus:outline-none focus:ring-1 focus:ring-ring",
              "disabled:cursor-not-allowed disabled:opacity-50",
              "aria-invalid:border-destructive",
              open && "ring-1 ring-ring"
            )}
          >
            <span className={cn("truncate", !selectedLabel && "text-muted-foreground")}>
              {selectedLabel ?? placeholder}
            </span>
            <ChevronDown
              className={cn(
                "ml-2 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                open && "rotate-180"
              )}
            />
          </button>
        </PopoverPrimitive.Trigger>

        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            align="start"
            side="bottom"
            sideOffset={4}
            collisionPadding={8}
            avoidCollisions
            onOpenAutoFocus={(e) => {
              // Focus the search box instead of the first focusable element
              e.preventDefault()
              ;(e.currentTarget as HTMLElement).querySelector("input")?.focus()
            }}
            className={cn(
              "z-50 flex flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md",
              "w-[var(--radix-popover-trigger-width)] min-w-[10rem]",
              "max-h-[min(18rem,var(--radix-popover-content-available-height))]",
              "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
              "data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2",
              contentClassName
            )}
          >
            {/* Search input */}
            <div className="flex shrink-0 items-center border-b border-border px-3">
              <Search className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setActive(0)
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                aria-activedescendant={filtered[active] ? `${idPrefix}-opt-${active}` : undefined}
                className="flex h-9 w-full bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>

            {/* Options list: the only part that scrolls */}
            <div ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
              {filtered.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No results found.</p>
              ) : (
                filtered.map((option, i) => (
                  <Fragment key={option.value}>
                  {option.group && option.group !== filtered[i - 1]?.group && (
                    <div role="presentation" className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                      {option.group}
                    </div>
                  )}
                  <button
                    id={`${idPrefix}-opt-${i}`}
                    data-index={i}
                    type="button"
                    role="option"
                    aria-selected={value === option.value}
                    tabIndex={-1}
                    onClick={() => handleSelect(option.value)}
                    onMouseMove={() => i !== active && setActive(i)}
                    className={cn(
                      "relative flex w-full cursor-pointer select-none items-center rounded-sm px-3 py-2 text-left text-sm outline-none",
                      i === active && "bg-accent text-accent-foreground",
                      value === option.value && "font-medium"
                    )}
                  >
                    <Check
                      className={cn(
                        "mr-2 h-4 w-4 shrink-0",
                        value === option.value ? "opacity-100" : "opacity-0"
                      )}
                    />
                    <span className="truncate">{option.label}</span>
                  </button>
                  </Fragment>
                ))
              )}
            </div>
            {footer && (
              <p className="shrink-0 border-t border-border px-3 py-2 text-xs text-muted-foreground">{footer}</p>
            )}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </div>
  )
}
