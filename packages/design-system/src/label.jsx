import { cn } from "./utils.js"

function Label({ className, ...props }) {
  return (
    <label
      data-slot="label"
      className={cn("text-sm leading-none font-medium peer-disabled:cursor-not-allowed peer-disabled:opacity-70", className)}
      {...props}
    />
  )
}

export { Label }
