// Felloggning och mätning i appen. Det här är det morgonrapporten läser om den egna firman.
//
// Utan server sparas de senaste händelserna i webbläsaren. Med Supabase skickas de till
// tabellerna app_events och plan_runs (se migrationen). Ingen kunddata loggas, bara koder,
// felmeddelanden och siffror.

import type { AppEvent, EventLevel, PlanRun } from '../core/ops/types';
import { APP_VERSION } from '../version';

export interface TelemetrySink {
  event(e: AppEvent): void;
  planRun(r: PlanRun): void;
}

const KEY = 'faltplan:ops:v1';
const MAX = 300;

interface Stored {
  events: AppEvent[];
  planRuns: PlanRun[];
  lastActiveAt?: string;
}

function read(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as Partial<Stored>) : null;
    // En trasig eller gammal logg får inte stoppa appen.
    if (s && Array.isArray(s.events) && Array.isArray(s.planRuns)) {
      return { events: s.events, planRuns: s.planRuns, lastActiveAt: s.lastActiveAt };
    }
  } catch {
    /* ingen sparad logg */
  }
  return { events: [], planRuns: [] };
}

function write(s: Stored) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* fullt eller blockerat: loggen finns kvar i minnet */
  }
}

/**
 * Tar bort det som kan vara kunduppgifter ur ett felmeddelande innan det sparas. Felloggen syns för
 * supporten i alla firmor, och ett databasfel kan innehålla hela raden ("Failing row contains ...")
 * med kundens namn, adress och telefon. Likaså en adress som står i en webbadress.
 */
export function scrub(message: string): string {
  return message
    .replace(/Failing row contains \(.*\)/gs, 'Failing row contains (…)')
    .replace(/DETAIL:.*$/gs, '')
    .replace(/Key \(.*?\)=\(.*?\)/g, 'Key (…)=(…)')
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1?…')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[e-post]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[nummer]')
    .replace(/\{[^{}]*\}/g, '{…}')
    .trim()
    .slice(0, 300);
}

class Telemetry {
  private data: Stored = read();
  private sink: TelemetrySink | null = null;

  /** Skicka även till servern (Supabase). */
  setSink(sink: TelemetrySink | null) {
    this.sink = sink;
  }

  log(level: EventLevel, code: string, message: string, context?: AppEvent['context']) {
    const e: AppEvent = {
      at: new Date().toISOString(),
      level,
      code,
      message: scrub(message),
      version: APP_VERSION,
      context,
    };
    this.data.events = [...this.data.events, e].slice(-MAX);
    write(this.data);
    this.sink?.event(e);
  }

  planRun(r: Omit<PlanRun, 'at'>) {
    const run = { ...r, at: new Date().toISOString() };
    this.data.planRuns = [...this.data.planRuns, run].slice(-MAX);
    write(this.data);
    this.sink?.planRun(run);
  }

  /** Markerar att någon använder appen. Sparas högst en gång i minuten. */
  touch() {
    const now = new Date().toISOString();
    if (this.data.lastActiveAt && Date.parse(now) - Date.parse(this.data.lastActiveAt) < 60000) return;
    this.data.lastActiveAt = now;
    write(this.data);
  }

  snapshot(): Stored {
    return { ...this.data };
  }

  /** Fångar fel som ingen annan fångar. Anropas en gång vid start. */
  installGlobalHandlers() {
    try {
      window.addEventListener('error', (e) => this.log('error', 'js_error', e.message || 'Okänt fel'));
      window.addEventListener('unhandledrejection', (e) =>
        this.log('error', 'js_unhandled', e.reason instanceof Error ? e.reason.message : String(e.reason)),
      );
    } catch {
      /* ingen window, t.ex. i test */
    }
  }
}

export const telemetry = new Telemetry();
