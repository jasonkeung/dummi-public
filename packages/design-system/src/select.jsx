import * as Primitive from "@ui-sdk/react/select"
import { Check, ChevronDown } from "lucide-react"

import { cn } from "./utils.js"

const Select = Primitive.Select

/** @param {import("react").ComponentProps<typeof Primitive.SelectTrigger>} props */
function SelectTrigger({ className, children, ...props }) {
  return (
    <Primitive.SelectTrigger
      data-slot="select-trigger"
      className={cn(
        "flex min-h-11 w-fit items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-sm whitespace-nowrap outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:opacity-50 data-placeholder:text-muted-foreground aria-invalid:border-destructive",
        className
      )}
      {...props}
    >
      {children}
      <ChevronDown aria-hidden="true" className="pointer-events-none size-4 shrink-0 text-muted-foreground" />
    </Primitive.SelectTrigger>
  )
}

/** @param {import("react").ComponentProps<typeof Primitive.SelectValue>} props */
function SelectValue({ className, ...props }) {
  return <Primitive.SelectValue data-slot="select-value" className={cn("flex-1 truncate text-start", className)} {...props} />
}

/** @param {import("react").ComponentProps<typeof Primitive.SelectContent>} props */
function SelectContent({ className, sideOffset = 4, align = "start", ...props }) {
  return (
    <Primitive.SelectContent
      data-slot="select-content"
      sideOffset={sideOffset}
      align={align}
      className={cn(
        "max-h-(--available-height) w-(--anchor-width) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

function SelectGroup({ className, ...props }) {
  return <Primitive.SelectGroup data-slot="select-group" className={cn("scroll-my-1", className)} {...props} />
}

function SelectLabel({ className, ...props }) {
  return (
    <Primitive.SelectGroupLabel
      data-slot="select-group-label"
      className={cn("px-2 py-1 text-xs font-medium text-muted-foreground", className)}
      {...props}
    />
  )
}

/** @param {import("react").ComponentProps<typeof Primitive.SelectItem>} props */
function SelectItem({ className, children, ...props }) {
  return (
    <Primitive.SelectItem
      data-slot="select-item"
      className={cn(
        "relative flex min-h-9 w-full cursor-default items-center gap-2 rounded-md py-1 ps-2 pe-8 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-selected:font-medium data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <Primitive.SelectItemText data-slot="select-item-text" className="min-w-0 flex-1 truncate">
        {children}
      </Primitive.SelectItemText>
      <Primitive.SelectItemIndicator data-slot="select-item-indicator" className="pointer-events-none absolute end-2">
        <Check aria-hidden="true" className="size-4" />
      </Primitive.SelectItemIndicator>
    </Primitive.SelectItem>
  )
}

function SelectSeparator({ className, ...props }) {
  return <Primitive.SelectSeparator data-slot="select-separator" className={cn("my-1 h-px bg-border", className)} {...props} />
}

export { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectLabel, SelectItem, SelectSeparator }
