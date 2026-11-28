import { Button as SdkButton } from '@ui-sdk/react/button';
import { Input as SdkInput } from '@ui-sdk/react/input';
import { buttonVariants } from '@dummi/design-system/button';
import { Input as StyledInput } from '@dummi/design-system/input';
import { cn } from '@dummi/design-system/utils';

export function mediaButtonClass({ variant, size, className }) {
  return cn(buttonVariants({ variant, size }), 'min-h-11', size === 'icon' && 'min-w-11', className);
}

export function Button({ variant, size, className, ...props }) {
  return <SdkButton className={mediaButtonClass({ variant, size, className })} {...props} />;
}

export function Input({ className, ...props }) {
  return <SdkInput render={<StyledInput />} className={cn('min-h-11 bg-card md:text-base', className)} {...props} />;
}
