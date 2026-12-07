import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { serviceWorker } from './build/serviceWorker';

// `vite build --mode single` ger en enda HTML-fil (demo/artifact).
// Vanlig `vite build` ger en normal SPA för hosting med Supabase.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'single' ? [viteSingleFile()] : [serviceWorker()])],
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist' },
  test: { environment: 'node' },
}));
