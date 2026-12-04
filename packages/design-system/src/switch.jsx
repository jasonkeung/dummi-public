import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch"

import { cn } from "./utils.js"

function Switch({ className, ...props }) {
  return (
    <SwitchPrimitive
      data-slot="switch"
      className={cn(
        "peer inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent bg-input outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive",
        className
      )}
      {...props}
    >
      <SwitchThumb
        data-slot="switch-thumb"
        className="pointer-events-none ms-0.5 size-4.5 rounded-full bg-background shadow-xs transition-transform data-checked:translate-x-5 rtl:data-checked:-translate-x-5"
      />
    </SwitchPrimitive>
  )
}

export { Switch }
