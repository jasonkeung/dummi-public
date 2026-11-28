import { useId } from 'react';
import { Input as InputPrimitive } from '@dummi/design-system/input';
import { Label } from '@dummi/design-system/label';
import { cn } from '@dummi/design-system/utils';

export function Input({ id, label, type = 'text', error, helper, className, ...props }) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const message = error || helper;
  const messageId = message ? `${generatedId}-message` : undefined;
  const describedBy = [props['aria-describedby'], messageId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="grid w-full gap-1.5">
      {label && (
        <Label htmlFor={inputId} className="font-[family-name:var(--font-mono)] text-xs text-muted-foreground">
          {label}
        </Label>
      )}
      <InputPrimitive
        {...props}
        id={inputId}
        type={type}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={describedBy}
        className={cn('h-auto rounded-[var(--radius-md)] bg-card px-3.5 py-2.5 md:text-base', className)}
      />
      {message && (
        <span id={messageId} className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {message}
        </span>
      )}
    </div>
  );
}
