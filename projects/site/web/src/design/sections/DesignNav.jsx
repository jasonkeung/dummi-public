import { Moon, Sparkles, Sprout, Sun } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control';

export const DESIGN_THEMES = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'jaycee', label: 'Jaycee', Icon: Sparkles },
];

export function DesignNav({ theme, onThemeChange }) {
  return (
    <header className="gallery-header sticky top-0 z-30 border-b border-border">
      <div className="gallery-shell grid grid-cols-[1fr_auto] items-center gap-x-4 lg:grid-cols-[1fr_auto_1fr]">
        <Link to="/" className="gallery-brand flex min-h-16 w-fit items-center gap-2.5 font-bold text-foreground">
          <span className="gallery-brand-mark grid size-8 place-items-center rounded-full border border-current">
            <Sprout size={17} aria-hidden="true" />
          </span>
          Jason Keung
        </Link>
        <nav aria-label="Gallery" className="gallery-nav order-last col-span-2 flex flex-wrap gap-x-5 border-t border-border text-sm font-semibold lg:order-none lg:col-span-1 lg:gap-x-7 lg:border-0">
          <a href="#components">Components</a>
          <a href="#foundations">Foundations</a>
          <a href="#prototypes">Patterns</a>
          <a href="#art">Artwork</a>
        </nav>
        <SegmentedControl
          aria-label="Gallery theme"
          value={theme}
          onValueChange={onThemeChange}
          className="flex min-w-0 justify-self-end gap-0.5 rounded-xl border border-border bg-muted p-0.5"
        >
          {DESIGN_THEMES.map(({ value, label, Icon }) => (
            <SegmentedControlItem
              key={value}
              value={value}
              className="flex min-h-10 min-w-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-bold text-muted-foreground data-checked:bg-card data-checked:text-foreground data-checked:shadow-xs sm:px-2.5"
            >
              <Icon size={15} aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{label}</span>
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
    </header>
  );
}
