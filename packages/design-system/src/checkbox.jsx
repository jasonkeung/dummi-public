import { Checkbox as CheckboxPrimitive, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Check, Minus } from "lucide-react"

import { cn } from "./utils.js"

function Checkbox({ className, ...props }) {
  return (
    <CheckboxPrimitive
      data-slot="checkbox"
      className={cn(
        "peer inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-checked:border-primary data-checked:bg-primary data-indeterminate:border-primary data-indeterminate:bg-primary text-primary-foreground aria-invalid:border-destructive",
        className
      )}
      {...props}
    >
      <CheckboxIndicator data-slot="checkbox-indicator" className="group grid place-items-center">
        <Check aria-hidden="true" className="size-3.5 group-data-indeterminate:hidden" />
        <Minus aria-hidden="true" className="hidden size-3.5 group-data-indeterminate:block" />
      </CheckboxIndicator>
    </CheckboxPrimitive>
  )
}

export { Checkbox }
