// Väljer lagring: demon i webbläsaren, eller Supabase när miljövariablerna finns.
// Appen pratar bara med det här, så lagringen går att byta utan att röra vyerna.

import { hosted, supabaseClient } from './auth';
import { toRows, fromRows } from './rows';
import { merge, baseOf, type Rows } from '../core/sync';
import type { DayLeg } from '../core/roadLegs';
import type { AppState, ID, ISODate } from '../core/types';
import { DemoRemote, tabStorage } from './demoRemote';
import { outbox } from './outbox';
import { DemoSupport, type SupportBackend, type TicketPayload } from './support';
import { SyncRepo, type Remote } from './syncRepo';
import { telemetry } from './telemetry';

/** Läser och skriver en annan firmas data, för supporten. Kräver nät och att firman gett tillgång. */
export interface OrgEditor {
  load(): Promise<AppState>;
  /** Sparar bara det som ändrats sedan `load`, och slår ihop med det någon annan hunnit ändra. */
  save(next: AppState): Promise<void>;
}

export interface Backend {
  kind: 'demo' | 'supabase';
  repo: SyncRepo;
  support: SupportBackend;
  /** Det egna bolagets id. 'egen' i demon. */
  orgId(): Promise<ID>;
  isPlatformAdmin(): Promise<boolean>;
  /** Supportens väg in i en annan firma. I demon hanteras demofirmorna av plattformsvyn själv. */
  editOrg?(orgId: ID): OrgEditor;
  /** Googles restider med trafik för dagens sträckor. Bara med Supabase. */
  roadLegs?(legs: DayLeg[], date: ISODate): Promise<({ min: number; km: number } | null)[]>;
}

export async function createBackend(): Promise<Backend> {
  if (hosted) return supabaseBackend();

  const remote = new DemoRemote();
  const support = new DemoSupport();
  outbox.setSender(async (item) => {
    if (item.kind !== 'ticket') return; // Demon har ingen server för loggar, de ligger kvar i webbläsaren.
    const p = item.payload as unknown as TicketPayload;
    await support.insertTicket(p.ticket, p.policy);
  });
  return {
    kind: 'demo',
    repo: new SyncRepo(remote, tabStorage(), {
      state: 'faltplan:device:v1',
      meta: 'faltplan:device-sync:v1',
    }),
    support,
    orgId: async () => 'egen',
    isPlatformAdmin: async () => true,
  };
}

async function supabaseBackend(): Promise<Backend> {
  const { SupabaseSession, SupabaseRemote, SupabaseSupport, supabaseSender, fetchRoadLegs } =
    await import('./supabase');
  const session = new SupabaseSession(await supabaseClient());
  const remote = new SupabaseRemote(session);
  outbox.setSender(supabaseSender(session));
  // Felloggen går via kön, så att den kommer fram även efter en tid utan nät.
  telemetry.setSink({
    event: (e) => outbox.add('event', { ...e }),
    planRun: (r) => outbox.add('planRun', { ...r }),
  });
  // Planeringen räknar med OpenStreetMap, gratis och utan gräns. Googles restider med trafik
  // hämtas bara för dagens färdiga rutter (roadLegs), och bara när funktionen road-legs är uppsatt.
  return {
    kind: 'supabase',
    repo: new SyncRepo(remote, localStorage, { state: 'faltplan:cache:v1', meta: 'faltplan:cache-sync:v1' }),
    support: new SupabaseSupport(session),
    orgId: async () => (await session.me()).org,
    isPlatformAdmin: () => session.isPlatformAdmin(),
    editOrg: (orgId) => orgEditor(new SupabaseRemote(session, orgId)),
    roadLegs: (legs, date) => fetchRoadLegs(session, remote, legs, date),
  };
}

/** Läs, ändra, spara. Har firman ändrat något under tiden slås det ihop med samma regler som synken. */
export function orgEditor(remote: Remote): OrgEditor {
  let loaded: Rows = {};
  return {
    async load() {
      loaded = await remote.pull();
      return fromRows(loaded);
    },
    async save(next) {
      const fresh = await remote.pull();
      const m = merge(baseOf(loaded), toRows(next), fresh, 'planerare');
      await remote.push(m.upsert, m.remove, fresh);
      loaded = m.rows;
    },
  };
}

export function prefGet(key: string): string | null {
  try {
    return localStorage.getItem(`faltplan:${key}`);
  } catch {
    return null;
  }
}

export function prefSet(key: string, value: string) {
  try {
    localStorage.setItem(`faltplan:${key}`, value);
  } catch {
    /* ignoreras */
  }
}
