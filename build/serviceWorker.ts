import type { Plugin } from 'vite';

/**
 * Skapar sw.js vid bygget, med listan över appens filer och en version. Telefonen sparar filerna
 * och kan starta appen utan nät. När en ny version läggs ut märker appen det och erbjuder
 * "Uppdatera" i stället för att byta under fötterna på någon som håller på.
 */
export function serviceWorker(): Plugin {
  return {
    name: 'faltplan-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const version = files
        .filter((f) => f.startsWith('assets/'))
        .sort()
        .join('|');
      let hash = 0;
      for (let i = 0; i < version.length; i++) hash = (Math.imul(31, hash) + version.charCodeAt(i)) | 0;
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: SW.replace('__VERSION__', (hash >>> 0).toString(36)).replace(
          '__FILES__',
          JSON.stringify(['./', ...files]),
        ),
      });
    },
  };
}

const SW = `// Skapad vid bygget (build/serviceWorker.ts). Redigera inte för hand.
const CACHE = 'faltplan-__VERSION__';
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

// Appen säger till när användaren har tryckt Uppdatera.
self.addEventListener('message', (e) => {
  if (e.data === 'activate') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Bara appens egna filer. Supabase, kartor och restider går alltid direkt till nätet.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') {
    // Sidan: nätet först, så att en ny version syns direkt. Utan nät: den sparade.
    e.respondWith(fetch(e.request).catch(() => caches.match('./')));
    return;
  }
  // Filerna har versionsnummer i namnet och ändras aldrig: den sparade först. ignoreVary behövs när
  // servern svarar med "Vary: Origin" (Vite 6 gör det): webbläsaren skickar Origin för modulskript,
  // men inte när filerna sparas vid installationen, och då hittas de annars inte utan nät.
  e.respondWith(caches.match(e.request, { ignoreVary: true }).then((hit) => hit || fetch(e.request)));
});
`;
