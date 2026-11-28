import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const root = fileURLToPath(new URL('./', import.meta.url));

function isPublishableKey(key) {
  if (key.startsWith('sb_publishable_')) return true;
  try {
    const [, claims, signature] = key.split('.');
    return Boolean(signature) && JSON.parse(Buffer.from(claims, 'base64url')).role === 'anon';
  } catch {
    return false;
  }
}

export default defineConfig(({ mode }) => {
  const key = loadEnv(mode, root, 'VITE_').VITE_SUPABASE_ANON_KEY;
  if (key && !isPublishableKey(key)) {
    throw new Error('VITE_SUPABASE_ANON_KEY must be a browser-safe Supabase publishable or anon key.');
  }

  return {
    plugins: [react()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 8080 },
    test: { environment: 'jsdom', setupFiles: './src/setupTests.js' },
  };
});
