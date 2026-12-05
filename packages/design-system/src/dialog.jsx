import * as Primitive from "@ui-sdk/react/dialog"
import { X } from "lucide-react"

import { buttonVariants } from "./button.jsx"
import { cn } from "./utils.js"

const Dialog = Primitive.Dialog
const DialogTrigger = Primitive.DialogTrigger

function DialogOverlay({ className, ...props }) {
  return (
    <Primitive.DialogBackdrop
      data-slot="dialog-backdrop"
      className={cn(
        "fixed inset-0 bg-black/50 transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({ className, children, showCloseButton = true, ...props }) {
  return (
    <>
      <DialogOverlay />
      <Primitive.DialogContent
        data-slot="dialog-content"
        className={cn(
          "fixed grid max-h-[calc(var(--visual-viewport-height,100dvh)-2rem)] w-[calc(100%-2rem)] max-w-lg gap-4 overflow-y-auto rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-lg outline-none transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none",
          "data-[presentation=dialog]:inset-0 data-[presentation=dialog]:m-auto data-[presentation=dialog]:h-fit",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogClose aria-label="Close dialog" variant="ghost" size="icon" className="absolute end-2 top-2">
            <X aria-hidden="true" />
          </DialogClose>
        )}
      </Primitive.DialogContent>
    </>
  )
}

function DialogHeader({ className, ...props }) {
  return <div data-slot="dialog-header" className={cn("flex flex-col gap-2 pe-10", className)} {...props} />
}

function DialogFooter({ className, ...props }) {
  return <div data-slot="dialog-footer" className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />
}

/** @param {import("react").ComponentProps<typeof Primitive.DialogTitle>} props */
function DialogTitle({ className, ...props }) {
  return <Primitive.DialogTitle data-slot="dialog-title" className={cn("text-lg leading-tight font-semibold", className)} {...props} />
}

function DialogDescription({ className, ...props }) {
  return <Primitive.DialogDescription data-slot="dialog-description" className={cn("text-sm text-muted-foreground", className)} {...props} />
}

function DialogClose({ className, variant = "outline", size, ...props }) {
  return (
    <Primitive.DialogClose
      data-slot="dialog-close"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}

export { Dialog, DialogTrigger, DialogContent, DialogOverlay, DialogHeader, DialogFooter, DialogTitle, DialogDescription, DialogClose }
