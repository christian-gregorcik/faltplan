// Ny version av appen. Den driftsatta appen sparas på telefonen (service worker) så att den startar
// utan nät. När en ny version har laddats ner säger appen till, och byter först när användaren vill.

type Listener = () => void;

let waiting: ServiceWorker | null = null;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((fn) => fn());

export const appUpdate = {
  get available(): boolean {
    return !!waiting;
  },
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Byter till den nya versionen och laddar om sidan. */
  apply() {
    if (!waiting) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
      once: true,
    });
    waiting.postMessage('activate');
  },
};

/** Registrerar service workern. Bara i den driftsatta appen, inte i demon som är en enda fil. */
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.MODE === 'single' || import.meta.env.DEV) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        const watch = (sw: ServiceWorker | null) => {
          sw?.addEventListener('statechange', () => {
            // En ny version är klar och en gammal styr fortfarande sidan.
            if (sw.state === 'installed' && navigator.serviceWorker.controller) {
              waiting = sw;
              emit();
            }
          });
        };
        if (reg.waiting && navigator.serviceWorker.controller) {
          waiting = reg.waiting;
          emit();
        }
        reg.addEventListener('updatefound', () => watch(reg.installing));
        // Titta efter en ny version en gång i timmen.
        window.setInterval(() => void reg.update(), 3_600_000);
      })
      .catch(() => {
        /* utan service worker fungerar appen ändå, men startar inte offline */
      });
  });
}
