import { lazy, Suspense, useEffect } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { SupabaseProvider, useSupabase } from './contexts/SupabaseContext';
import { SimpleAuthProvider } from './contexts/SimpleAuthContext';
import '@dummi/design-system/tokens.css';
import './index.css';

const Design = lazy(() => import('./design/App'));
const Games = lazy(() => import('./games/App'));
const Media = lazy(() => import('./pages/media/App'));

const projects = [
  { path: '/media', name: 'Media', description: 'A private library for photos and videos.' },
  { path: '/games', name: 'Games', description: 'Play six games including Harvest Defense, Word Hunt, and Connections.' },
  { path: '/design', name: 'Design Field Guide', description: 'Explore the components, tokens, and patterns behind Dummi.' },
];

function Home() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-20">
      <h1 className="mb-10 text-5xl font-bold tracking-tight">Dummi</h1>
      <nav aria-label="Projects" className="grid gap-4 sm:grid-cols-3">
        {projects.map(({ name, path, description }) => (
          <Link key={path} to={path} className="rounded-xl border border-border bg-card p-5 hover:border-primary focus-visible:outline-2 focus-visible:outline-primary">
            <span className="flex items-center justify-between gap-2 text-lg font-semibold">{name}<ArrowUpRight size={16} aria-hidden="true" /></span>
            <span className="mt-2 block text-sm text-muted-foreground">{description}</span>
          </Link>
        ))}
      </nav>
    </main>
  );
}

function MediaRoute() {
  const { supabase } = useSupabase();
  useEffect(() => {
    const previousTitle = document.title;
    const manifest = document.createElement('link');
    manifest.rel = 'manifest';
    manifest.href = '/assets/manifest-media.json';
    document.title = 'Media';
    document.head.append(manifest);
    return () => {
      manifest.remove();
      document.title = previousTitle;
    };
  }, []);
  return supabase ? <Media returnPath="/media" /> : (
    <main className="mx-auto max-w-xl px-6 py-20">
      <h1 className="text-3xl font-bold">Media</h1>
      <p className="mt-3">Connect your Supabase project to use the media library.</p>
      <Link className="mt-4 inline-block underline" to="/">Back to Dummi</Link>
    </main>
  );
}

export default function Site() {
  return (
    <BrowserRouter>
      <SupabaseProvider>
        <Suspense fallback={<p role="status" className="p-6">Loading…</p>}>
          <Routes>
            <Route index element={<Home />} />
            <Route path="/media" element={<MediaRoute />} />
            <Route path="/games/*" element={<SimpleAuthProvider><Games /></SimpleAuthProvider>} />
            <Route path="/design" element={<Design />} />
            <Route path="*" element={<main className="p-6"><h1>Page not found</h1><Link to="/">Back to Dummi</Link></main>} />
          </Routes>
        </Suspense>
      </SupabaseProvider>
    </BrowserRouter>
  );
}
