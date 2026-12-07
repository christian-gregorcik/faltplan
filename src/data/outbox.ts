// Kö för sådant som bara ska skickas en gång och aldrig ändras: hjälpärenden, felloggen och
// planeringskörningar. Ligger kvar på enheten tills servern har tagit emot det, även om appen
// stängs. Skickas i den ordning det skapades.

import { connectivity } from './connectivity';

export type OutboxKind = 'ticket' | 'event' | 'planRun';

export interface OutboxItem {
  id: string;
  kind: OutboxKind;
  at: string;
  payload: Record<string, unknown>;
}

export type Sender = (item: OutboxItem) => Promise<void>;

/**
 * Servern har svarat att posten aldrig kommer att gå igenom (t.ex. ogiltigt innehåll).
 * Den tas bort ur kön, så att den inte stoppar allt som ligger efter.
 */
export class OutboxRejected extends Error {}

const KEY = 'faltplan:outbox:v1';
/** Loggar kan bli många om nätet är borta länge. Ärenden tas aldrig bort för att göra plats. */
const MAX_ITEMS = 500;

type Listener = () => void;

class Outbox {
  private items: OutboxItem[] = this.read();
  private sender: Sender | null = null;
  private flushing = false;
  private retry: number | undefined;
  private listeners = new Set<Listener>();

  constructor() {
    connectivity.subscribe(() => void this.flush());
  }

  /** Vart kön skickas. Sätts när appen vet om den kör mot Supabase eller demon. */
  setSender(sender: Sender) {
    this.sender = sender;
    void this.flush();
  }

  add(kind: OutboxKind, payload: Record<string, unknown>): OutboxItem {
    const item: OutboxItem = {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      kind,
      at: new Date().toISOString(),
      payload,
    };
    this.items.push(item);
    this.trim();
    this.write();
    void this.flush();
    return item;
  }

  get count(): number {
    return this.items.length;
  }

  /** Antal hjälpärenden som väntar. Visas för teknikern, loggarna gör det inte. */
  get tickets(): number {
    return this.items.filter((i) => i.kind === 'ticket').length;
  }

  has(id: string): boolean {
    return this.items.some((i) => i.id === id);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async flush(): Promise<void> {
    if (this.flushing || !this.sender || !connectivity.online || !this.items.length) return;
    this.flushing = true;
    try {
      while (this.items.length && connectivity.online) {
        const item = this.items[0];
        try {
          await this.sender(item);
        } catch (e) {
          if (!(e instanceof OutboxRejected)) throw e;
        }
        this.items = this.items.filter((i) => i.id !== item.id);
        this.write();
      }
    } catch {
      // Servern svarar inte. Försök igen om en stund, i samma ordning.
      window.clearTimeout(this.retry);
      this.retry = window.setTimeout(() => void this.flush(), 30_000);
    } finally {
      this.flushing = false;
      this.emit();
    }
  }

  private trim() {
    while (this.items.length > MAX_ITEMS) {
      const i = this.items.findIndex((x) => x.kind !== 'ticket');
      if (i < 0) break;
      this.items.splice(i, 1);
    }
  }

  private read(): OutboxItem[] {
    try {
      const raw = localStorage.getItem(KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? (list as OutboxItem[]) : [];
    } catch {
      return [];
    }
  }

  private write() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.items));
    } catch {
      /* kön finns kvar i minnet tills sidan stängs */
    }
    this.emit();
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }
}

export const outbox = new Outbox();
