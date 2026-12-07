// Lagring som fungerar utan nät. Allt sparas först på enheten och skickas till servern när det
// går. Kommer nätet tillbaka slås enhetens ändringar ihop med serverns (se core/sync.ts).
//
// Servern är utbytbar: i demon är den en annan del av webbläsarens lagring (så att två flikar
// beter sig som två telefoner), i drift är den Supabase.

import {
  baseOf,
  merge,
  pendingKeys,
  stableJson,
  type Base,
  type Conflict,
  type Role,
  type Rows,
} from '../core/sync';
import type { AppState } from '../core/types';
import { connectivity } from './connectivity';
import { fromRows, rebaseState, toRows } from './rows';
import { telemetry } from './telemetry';

/** Servern, sedd som rader. */
export interface Remote {
  kind: 'demo' | 'supabase';
  role(): Promise<Role>;
  pull(): Promise<Rows>;
  /** `remote` är serverns rader som sammanslagningen utgick från. */
  push(upsert: Rows, remove: string[], remote: Rows): Promise<void>;
  /** Säger till när någon annan har ändrat något. */
  subscribe?(onChange: () => void): () => void;
}

export interface SyncStatus {
  online: boolean;
  /** Ändringar på enheten som servern inte har fått än. */
  pending: number;
  syncing: boolean;
  lastSync?: string;
  /** Senaste felet, tills nästa lyckade synk. */
  error?: string;
  /** Krockar som användaren inte har kvitterat. */
  conflicts: (Conflict & { at: string })[];
  role: Role;
}

/** Var enheten sparar sin kopia. Demon använder fliken (sessionStorage), drift hela webbläsaren. */
export interface DeviceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface Meta {
  base: Base;
  lastSync?: string;
  conflicts: SyncStatus['conflicts'];
}

const RETRY_MS = [5_000, 15_000, 30_000, 60_000, 120_000];
const POLL_MS = 60_000;

export class SyncRepo {
  readonly kind: Remote['kind'];
  private local: AppState | null = null;
  private meta: Meta = { base: {}, conflicts: [] };
  /** Senaste sammanslagningen: enhetens data innan och efter. Används för att flytta fram ändringar
   *  som användaren gjorde medan synken pågick. */
  private lastMerge: { before: Rows; after: Rows } | null = null;
  private status: SyncStatus;
  private running = false;
  private again = false;
  private failures = 0;
  private timer: number | undefined;
  private statusListeners = new Set<() => void>();
  private changeListeners = new Set<() => void>();

  constructor(
    private remote: Remote,
    private device: DeviceStorage,
    private keys: { state: string; meta: string },
  ) {
    this.kind = remote.kind;
    this.status = { online: connectivity.online, pending: 0, syncing: false, conflicts: [], role: 'admin' };
    this.readDevice();
    connectivity.subscribe(() => {
      this.setStatus({ online: connectivity.online });
      if (connectivity.online) this.syncSoon(0);
    });
    remote.subscribe?.(() => this.syncSoon(0));
    try {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.syncSoon(0);
      });
    } catch {
      /* inte i en webbläsare */
    }
  }

  // ---------------------------------------------------------------- Repo

  /** Enhetens kopia direkt, eller serverns om enheten är tom och nätet finns. */
  async load(): Promise<AppState | null> {
    this.status.role = await this.remote.role().catch(() => this.status.role);
    if (!this.local) await this.sync();
    else this.syncSoon(0);
    return this.local;
  }

  async save(state: AppState): Promise<void> {
    this.local = state;
    const ok = this.writeDevice();
    this.updatePending();
    this.syncSoon(800);
    if (!ok)
      throw new Error('Enhetens lagring är full eller blockerad. Ändringarna finns kvar tills sidan stängs.');
  }

  /** Anropas när synken har ändrat enhetens data (någon annan har gjort något). */
  subscribe(onChange: () => void): () => void {
    this.changeListeners.add(onChange);
    return () => this.changeListeners.delete(onChange);
  }

  /**
   * Lägger användarens senaste ändringar ovanpå det synken just tog in. Behövs när användaren
   * hann ändra något medan synken pågick, så att ingenting skrivs över.
   */
  rebase(current: AppState): AppState {
    if (!this.lastMerge) return current;
    // Användarens nya ändringar räknas som "enhetens", det synken tog in som "serverns".
    const { before, after } = this.lastMerge;
    if (stableJson(toRows(current)) === stableJson(after)) return current;
    return rebaseState(fromRows(before, current), current, fromRows(after, current));
  }

  // ---------------------------------------------------------------- Status

  getStatus(): SyncStatus {
    return this.status;
  }

  subscribeStatus(fn: () => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Användaren har läst krockarna. */
  clearConflicts() {
    this.meta.conflicts = [];
    this.writeMeta();
    this.setStatus({ conflicts: [] });
  }

  syncNow() {
    this.failures = 0;
    this.syncSoon(0);
  }

  // ---------------------------------------------------------------- Själva synken

  private syncSoon(ms: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.sync(), ms);
  }

  private async sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    if (!connectivity.online) {
      this.setStatus({ online: false, syncing: false });
      return;
    }
    this.running = true;
    this.setStatus({ syncing: true, online: true });
    const snapshot = this.local;
    try {
      const role = await this.remote.role();
      const remote = await this.remote.pull();
      const before = snapshot ? toRows(snapshot) : {};
      const m = merge(this.meta.base, before, remote, role);
      if (Object.keys(m.upsert).length || m.remove.length) await this.remote.push(m.upsert, m.remove, remote);

      const at = new Date().toISOString();
      this.meta.base = baseOf(m.rows);
      this.meta.lastSync = at;
      if (m.conflicts.length)
        this.meta.conflicts = [...this.meta.conflicts, ...m.conflicts.map((c) => ({ ...c, at }))].slice(-50);
      this.lastMerge = { before, after: m.rows };

      // Har användaren sparat något medan synken pågick läggs det ovanpå, inget skrivs över.
      const editedDuring = this.local !== snapshot;
      const changed = stableJson(m.rows) !== stableJson(before);
      if (changed && Object.keys(m.rows).length) {
        this.local =
          editedDuring && this.local ? this.rebase(this.local) : fromRows(m.rows, snapshot ?? undefined);
        this.writeDevice();
      }
      if (editedDuring) this.again = true;
      this.writeMeta();
      this.failures = 0;
      this.setStatus({ role, lastSync: at, error: undefined, conflicts: this.meta.conflicts });
      this.updatePending();
      if (changed) this.changeListeners.forEach((fn) => fn());
      this.syncSoon(POLL_MS);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message !== this.status.error) telemetry.log('warning', 'sync_failed', message);
      this.setStatus({ error: message });
      this.syncSoon(RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)]);
    } finally {
      this.running = false;
      this.setStatus({ syncing: false });
      if (this.again) {
        this.again = false;
        this.syncSoon(0);
      }
    }
  }

  // ---------------------------------------------------------------- Enhetens lagring

  private readDevice() {
    try {
      const raw = this.device.getItem(this.keys.state);
      const s = raw ? (JSON.parse(raw) as AppState) : null;
      this.local = s?.version === 1 ? s : null;
      const raw2 = this.device.getItem(this.keys.meta);
      const meta = raw2 ? (JSON.parse(raw2) as Partial<Meta>) : {};
      this.meta = { base: meta.base ?? {}, lastSync: meta.lastSync, conflicts: meta.conflicts ?? [] };
    } catch {
      this.local = null;
    }
    // Utan sparad bas finns inget att jämföra med. Då räknas allt som nytt.
    if (!this.local) this.meta = { base: {}, conflicts: [] };
    this.status.lastSync = this.meta.lastSync;
    this.status.conflicts = this.meta.conflicts;
    this.updatePending();
  }

  private writeDevice(): boolean {
    try {
      this.device.setItem(this.keys.state, JSON.stringify(this.local));
      return true;
    } catch {
      return false;
    }
  }

  private writeMeta() {
    try {
      this.device.setItem(this.keys.meta, JSON.stringify(this.meta));
    } catch {
      /* basen finns kvar i minnet */
    }
  }

  private updatePending() {
    const pending = this.local ? pendingKeys(this.meta.base, toRows(this.local), this.status.role).length : 0;
    if (pending !== this.status.pending) this.setStatus({ pending });
  }

  private setStatus(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    this.statusListeners.forEach((fn) => fn());
  }
}
