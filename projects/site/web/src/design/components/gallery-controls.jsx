import { Button as SdkButton } from '@ui-sdk/react/button';
import { Input as SdkInput } from '@ui-sdk/react/input';
import { buttonVariants } from '@dummi/design-system/button';
import { Input as StyledInput } from '@dummi/design-system/input';
import { cn } from '@dummi/design-system/utils';

export function galleryButtonClass({ variant, size, className } = {}) {
  return cn(buttonVariants({ variant, size }), 'gallery-button min-h-11', className);
}

export function GalleryButton({ variant, size, className, ...props }) {
  return <SdkButton className={galleryButtonClass({ variant, size, className })} {...props} />;
}

export function GalleryInput({ className, ...props }) {
  return <SdkInput render={<StyledInput />} className={cn('min-h-11 bg-card md:text-base', className)} {...props} />;
}
