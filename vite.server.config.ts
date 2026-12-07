import { defineConfig } from 'vite';

// Bygger morgonrapportens kärna till en enda ES-modul som Edge Function `morning-report` importerar.
// Deno kan inte läsa appens importer utan filändelse, därför byggs koden ihop i stället.
export default defineConfig({
  // public/ (säkerhetshuvudena för webbappen) hör inte hemma i serverfunktionen.
  publicDir: false,
  build: {
    lib: {
      entry: 'src/server/morningReport.ts',
      formats: ['es'],
      fileName: () => 'report.bundle.js',
    },
    outDir: 'supabase/functions/morning-report',
    emptyOutDir: false,
    minify: false,
    target: 'es2022',
  },
});
