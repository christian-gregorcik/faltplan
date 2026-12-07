// Demons server. Ligger i webbläsarens gemensamma lagring, medan varje flik har sin egen kopia
// (sessionStorage). Två flikar beter sig därför som två telefoner mot samma server: det som görs
// offline i den ena kommer fram till den andra när fliken får "nät" igen.

import type { Role, Rows } from '../core/sync';
import type { AppState } from '../core/types';
import type { Remote } from './syncRepo';
import { toRows } from './rows';

const SERVER_KEY = 'faltplan:demo-server:v1';
/** Data från versionen före synken. Flyttas till demoservern första gången. */
const LEGACY_KEY = 'faltplan:v2';
/** Låtsad svarstid, så att "skickar" syns en kort stund som i verkligheten. */
const LATENCY_MS = 150;

const wait = () => new Promise((r) => window.setTimeout(r, LATENCY_MS));

export class DemoRemote implements Remote {
  kind = 'demo' as const;

  async role(): Promise<Role> {
    return 'admin';
  }

  async pull(): Promise<Rows> {
    await wait();
    return this.read();
  }

  async push(upsert: Rows, remove: string[]): Promise<void> {
    await wait();
    const rows = { ...this.read(), ...upsert };
    for (const k of remove) delete rows[k];
    try {
      localStorage.setItem(SERVER_KEY, JSON.stringify(rows));
    } catch {
      throw new Error('Demoservern får inte plats i webbläsarens lagring. Ta bort några foton.');
    }
  }

  subscribe(onChange: () => void) {
    const h = (e: StorageEvent) => e.key === SERVER_KEY && onChange();
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }

  private read(): Rows {
    try {
      const raw = localStorage.getItem(SERVER_KEY);
      if (raw) return JSON.parse(raw) as Rows;
      const legacy = localStorage.getItem(LEGACY_KEY);
      const s = legacy ? (JSON.parse(legacy) as AppState) : null;
      return s?.version === 1 ? toRows(s) : {};
    } catch {
      return {};
    }
  }
}

/** Flikens egen lagring. Faller tillbaka på minnet om webbläsaren inte tillåter lagring. */
export function tabStorage() {
  const memory = new Map<string, string>();
  return {
    getItem: (k: string) => {
      if (memory.has(k)) return memory.get(k)!;
      try {
        return sessionStorage.getItem(k);
      } catch {
        return null;
      }
    },
    setItem: (k: string, v: string) => {
      try {
        sessionStorage.setItem(k, v);
        memory.delete(k);
      } catch (e) {
        memory.set(k, v);
        if (e instanceof DOMException && e.name === 'QuotaExceededError') throw e;
      }
    },
  };
}
