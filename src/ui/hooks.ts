import { useCallback, useSyncExternalStore } from 'react';
import { connectivity } from '../data/connectivity';
import { outbox } from '../data/outbox';
import { DEMO_CONFIG, type SupportBackend, type SupportData } from '../data/support';
import type { SyncRepo } from '../data/syncRepo';
import { prefGet, prefSet } from '../data/repo';

export function useSyncStatus(repo: SyncRepo) {
  return useSyncExternalStore(
    useCallback((fn) => repo.subscribeStatus(fn), [repo]),
    () => repo.getStatus(),
  );
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    (fn) => connectivity.subscribe(fn),
    () => connectivity.online,
  );
}

/** Hjälpärenden som väntar på nät. */
export function useQueuedTickets(): number {
  return useSyncExternalStore(
    (fn) => outbox.subscribe(fn),
    () => outbox.tickets,
  );
}

const CONFIG_KEY = 'support-config';

function cachedConfig() {
  try {
    const raw = prefGet(CONFIG_KEY);
    return raw ? { ...DEMO_CONFIG, ...JSON.parse(raw) } : DEMO_CONFIG;
  } catch {
    return DEMO_CONFIG;
  }
}

/**
 * Supportens data, delad mellan alla vyer som visar den, så att den hämtas en gång och inte en gång
 * per komponent. Numret sparas på enheten, så att hjälpknappen kan ringa även utan nät.
 */
class SharedSupport {
  data: SupportData = { config: cachedConfig(), tickets: [], grants: [], actions: [], notices: [] };
  error: string | null = null;
  private listeners = new Set<() => void>();
  private loading = false;
  private again = false;

  constructor(private backend: SupportBackend) {
    backend.subscribe(() => void this.reload());
    connectivity.subscribe(() => connectivity.online && void this.reload());
    void this.reload();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  async reload() {
    if (this.loading) {
      this.again = true;
      return;
    }
    this.loading = true;
    try {
      this.data = await this.backend.load();
      this.error = null;
      prefSet(CONFIG_KEY, JSON.stringify(this.data.config));
    } catch (e) {
      // Utan kontakt visas det som fanns senast.
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.loading = false;
      this.listeners.forEach((fn) => fn());
      if (this.again) {
        this.again = false;
        void this.reload();
      }
    }
  }
}

const shared = new WeakMap<SupportBackend, SharedSupport>();

export function useSupport(backend: SupportBackend) {
  let s = shared.get(backend);
  if (!s) {
    s = new SharedSupport(backend);
    shared.set(backend, s);
  }
  const store = s;
  const data = useSyncExternalStore(store.subscribe, () => store.data);
  return { data, error: store.error, reload: () => store.reload() };
}
