import { useEffect, useState } from 'react';
import { registerGalleryAgent } from './gallery-agent';
import '@dummi/design-system/tokens.css';
import './gallery.css';
import { DesignNav, DESIGN_THEMES } from './sections/DesignNav';
import { Hero } from './sections/Hero';
import { Foundations } from './sections/Foundations';
import { ComponentGallery } from './sections/ComponentGallery';
import { Prototypes } from './sections/Prototypes';
import { ArtGallery } from './sections/ArtGallery';
import { DesignFooter } from './sections/DesignFooter';

const THEME_KEY = 'jk-design-theme';

function getInitialTheme() {
  if (typeof window === 'undefined') return 'light';
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (DESIGN_THEMES.some(({ value }) => value === stored)) return stored;
  } catch {
    // Theme selection still works when storage is unavailable.
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export default function DesignApp() {
  const [theme, setTheme] = useState(getInitialTheme);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Keep the in-memory selection for this visit.
    }
  }, [theme]);

  useEffect(registerGalleryAgent, []);

  return (
    <div className="jk-design design-gallery" data-theme={theme}>
      <a className="gallery-skip" href="#gallery-main">Skip to content</a>
      <DesignNav theme={theme} onThemeChange={setTheme} />
      <main id="gallery-main" tabIndex={-1} className="gallery-shell">
        <Hero />
        <ComponentGallery />
        <Foundations />
        <Prototypes />
        <ArtGallery />
      </main>
      <DesignFooter />
    </div>
  );
}
