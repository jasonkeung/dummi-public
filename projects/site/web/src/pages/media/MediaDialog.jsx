import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog';
import { cn } from '@dummi/design-system/utils';
import { mediaButtonClass } from './controls';

export { DialogDescription as MediaDialogDescription, DialogTitle as MediaDialogTitle };

export function MediaDialogClose({ variant, size, className, ...props }) {
  return <DialogClose className={mediaButtonClass({ variant, size, className })} {...props} />;
}

export default function MediaDialog({ children, onClose, onKeyDown, initialFocus, dismissible = true, wide = false }) {
  return (
    <Dialog defaultOpen container={document.getElementById('media-app')} closeOnOutsidePress={false}
      dismissible={dismissible} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogBackdrop className="fixed inset-0 z-100 bg-black/55" />
      <DialogContent initialFocus={initialFocus} onKeyDown={onKeyDown}
        className={cn('fixed inset-0 z-110 m-auto h-fit max-h-[92dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xl sm:p-6',
          wide ? 'max-w-4xl' : 'max-w-md')}>
        {children}
      </DialogContent>
    </Dialog>
  );
}
