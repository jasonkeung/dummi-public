import { ArrowUp } from 'lucide-react';
import { Link } from 'react-router-dom';

export function DesignFooter() {
  return (
    <footer className="border-t border-border">
      <div className="gallery-shell flex flex-wrap items-center justify-between gap-x-6 py-5 text-sm text-muted-foreground">
        <Link to="/" className="gallery-text-link inline-flex min-h-11 items-center font-bold">Jason Keung</Link>
        <a href="#gallery-main" className="gallery-text-link inline-flex min-h-11 items-center gap-2 font-bold">
          Back to top <ArrowUp size={16} aria-hidden="true" />
        </a>
      </div>
    </footer>
  );
}
