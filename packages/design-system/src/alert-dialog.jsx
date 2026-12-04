import * as Primitive from "@ui-sdk/react/alert-dialog"

import { Button, buttonVariants } from "./button.jsx"
import { cn } from "./utils.js"

const AlertDialog = Primitive.AlertDialog
const AlertDialogTrigger = Primitive.AlertDialogTrigger

function AlertDialogOverlay({ className, ...props }) {
  return (
    <Primitive.AlertDialogBackdrop
      data-slot="alert-dialog-backdrop"
      className={cn(
        "fixed inset-0 bg-black/50 transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogContent({ className, ...props }) {
  return (
    <>
      <AlertDialogOverlay />
      <Primitive.AlertDialogContent
        data-slot="alert-dialog-content"
        className={cn(
          "fixed inset-0 m-auto grid h-fit max-h-[calc(var(--visual-viewport-height,100dvh)-2rem)] w-[calc(100%-2rem)] max-w-md gap-4 overflow-y-auto rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-lg outline-none transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none",
          className
        )}
        {...props}
      />
    </>
  )
}

function AlertDialogHeader({ className, ...props }) {
  return <div data-slot="alert-dialog-header" className={cn("flex flex-col gap-2", className)} {...props} />
}

function AlertDialogFooter({ className, ...props }) {
  return <div data-slot="alert-dialog-footer" className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />
}

function AlertDialogMedia({ className, ...props }) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn("mb-2 grid size-11 place-items-center rounded-lg bg-muted [&_svg:not([class*='size-'])]:size-5", className)}
      {...props}
    />
  )
}

function AlertDialogTitle({ className, ...props }) {
  return <Primitive.AlertDialogTitle data-slot="alert-dialog-title" className={cn("text-lg leading-tight font-semibold", className)} {...props} />
}

function AlertDialogDescription({ className, ...props }) {
  return <Primitive.AlertDialogDescription data-slot="alert-dialog-description" className={cn("text-sm text-muted-foreground", className)} {...props} />
}

function AlertDialogClose({ className, variant, size, ...props }) {
  return (
    <Primitive.AlertDialogClose
      data-slot="alert-dialog-close"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}

function AlertDialogCancel(props) {
  return <AlertDialogClose data-slot="alert-dialog-cancel" variant="outline" {...props} />
}

function AlertDialogAction(props) {
  return <Button data-slot="alert-dialog-action" {...props} />
}

export {
  AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogOverlay, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogMedia, AlertDialogCancel, AlertDialogAction, AlertDialogClose,
}
