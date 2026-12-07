// Supportens data: inställningar (supportnumret), hjälpärenden, firmornas tillgång, loggen över
// vad supporten har gjort, och meddelanden till firmorna. Samma gränssnitt för demon och Supabase.

import {
  TICKET_ACCESS_HOURS,
  type AccessPolicy,
  type ActionRecord,
  type Grant,
  type Notice,
  type PlatformConfig,
  type Ticket,
  type TicketStatus,
} from '../core/support';
import type { ID } from '../core/types';
import type { AppEvent, MorningReport } from '../core/ops/types';
import { ANOMALIES, demoOrgInfo } from '../core/ops/demoPlatform';

export interface SupportData {
  config: PlatformConfig;
  tickets: Ticket[];
  grants: Grant[];
  actions: ActionRecord[];
  notices: Notice[];
}

export interface SupportBackend {
  kind: 'demo' | 'supabase';
  /** Allt som den inloggade får se. Firman ser sitt eget, plattformen ser alla. */
  load(): Promise<SupportData>;
  subscribe(onChange: () => void): () => void;
  saveConfig(c: PlatformConfig): Promise<void>;
  /** Skickas via kön (outbox), så att det fungerar offline. */
  insertTicket(t: Ticket, policy: AccessPolicy): Promise<void>;
  updateTicket(id: string, patch: { status?: TicketStatus; reply?: string }): Promise<void>;
  grant(orgId: ID, hours: number, reason: string): Promise<void>;
  revoke(grantId: string): Promise<void>;
  recordAction(r: ActionRecord): Promise<void>;
  markUndone(id: string): Promise<void>;
  sendNotice(orgId: ID, text: string): Promise<void>;
  dismissNotice(id: string): Promise<void>;
  /** Senaste morgonrapporten från servern. Demon räknar fram sin egen och svarar null. */
  latestReport(): Promise<MorningReport | null>;
  /** Felloggen för alla firmor de senaste dagarna. Demon har den redan och svarar tomt. */
  recentEvents(days: number): Promise<OrgEvent[]>;
}

export type OrgEvent = AppEvent & { orgId: ID; orgName: string };

/** Ett ärende i kön, med firmans val av tillgång (demon behöver det, databasen läser det själv). */
export interface TicketPayload {
  ticket: Ticket;
  policy: AccessPolicy;
}

/**
 * Supportnummer i demon. 070-174 06 50 ligger i den serie som Post- och telestyrelsen har
 * reserverat för film och exempel, så ingen riktig person blir uppringd.
 */
export const DEMO_CONFIG: PlatformConfig = {
  name: 'Leverantörens support',
  phone: '070-174 06 50',
  email: 'support@leverantor.se',
  hours: 'Vardagar 07–17',
};

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export function hoursFromNow(hours: number, now = new Date()) {
  return new Date(now.getTime() + hours * 3_600_000).toISOString();
}

// ------------------------------------------------------------------ Demo

const KEY = 'faltplan:support:v1';

const EMPTY: SupportData = { config: DEMO_CONFIG, tickets: [], grants: [], actions: [], notices: [] };

const DEMO_TICKETS: {
  anomaly: string;
  hoursAgo: number;
  from: string;
  category: Ticket['category'];
  message: string;
  status?: TicketStatus;
  reply?: string;
}[] = [
  {
    anomaly: 'calendar_spike',
    hoursAgo: 1.5,
    from: 'Planerare',
    category: 'kalendern',
    message: 'Jobben syns inte i teknikernas Google-kalendrar sedan i går eftermiddag.',
  },
  {
    anomaly: 'expired_certificate',
    hoursAgo: 3,
    from: 'Tekniker',
    category: 'jobbet',
    message:
      'Jag har fått ett batterijobb, men min batteribehörighet gick ut förra veckan. Den är förnyad, papperet kommer på måndag.',
  },
  {
    anomaly: 'overbooked',
    hoursAgo: 20,
    from: 'Planerare',
    category: 'schemat',
    message: 'Flera jobb står som "får inte plats". Vi har folk, så vad är det som stoppar?',
  },
  {
    anomaly: 'estimate_drift',
    hoursAgo: 50,
    from: 'Planerare',
    category: 'annat',
    message: 'Hur lägger jag in att en tekniker har semester hela veckan?',
    status: 'klar',
    reply: 'Under Inställningar, Tekniker, Frånvaro. Välj dagarna så planeras jobben om direkt.',
  },
];

/** Några ärenden från demofirmorna, så att inkorgen inte är tom första gången. */
export function demoSeed(now = new Date()): Partial<SupportData> {
  const tickets: Ticket[] = [];
  const grants: Grant[] = [];
  for (const t of DEMO_TICKETS) {
    const index = Number(Object.entries(ANOMALIES).find(([, a]) => a === t.anomaly)![0]);
    const info = demoOrgInfo(index);
    const at = new Date(now.getTime() - t.hoursAgo * 3_600_000).toISOString();
    tickets.push({
      id: `demo-ticket-${info.id}`,
      orgId: info.id,
      orgName: info.name,
      at,
      from: t.from,
      category: t.category,
      message: t.message,
      context: { version: '1.6.0', mode: 'enkel', online: true, pending: 0, errors: [] },
      status: t.status ?? 'öppen',
      reply: t.reply,
    });
    if (info.supportAccess === 'vid-arende') {
      grants.push({
        id: `demo-grant-${info.id}`,
        orgId: info.id,
        from: at,
        until: hoursFromNow(TICKET_ACCESS_HOURS, new Date(at)),
        reason: `Hjälpärende: ${t.message.slice(0, 60)}`,
      });
    }
  }
  return { tickets, grants };
}

/**
 * Demons supportserver i webbläsarens gemensamma lagring. Plattformsvyn och firmans app läser
 * samma data, så ett ärende som teknikern skickar syns direkt under Ärenden.
 */
export class DemoSupport implements SupportBackend {
  kind = 'demo' as const;
  private listeners = new Set<() => void>();

  constructor(private seed: () => Partial<SupportData> = demoSeed) {
    window.addEventListener('storage', (e) => e.key === KEY && this.emit());
  }

  async load(): Promise<SupportData> {
    return this.read();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async saveConfig(config: PlatformConfig) {
    this.write((d) => ({ ...d, config }));
  }

  async insertTicket(t: Ticket, policy: AccessPolicy) {
    // Samma regel som databasens trigger: vid-ärende öppnar firman för supporten i 24 timmar.
    this.write((d) => ({
      ...d,
      tickets: d.tickets.some((x) => x.id === t.id) ? d.tickets : [t, ...d.tickets],
      grants:
        policy === 'vid-arende'
          ? [
              ...d.grants,
              {
                id: newId(),
                orgId: t.orgId,
                from: t.at,
                until: hoursFromNow(TICKET_ACCESS_HOURS, new Date(t.at)),
                reason: `Hjälpärende: ${t.message.slice(0, 60)}`,
              },
            ]
          : d.grants,
    }));
  }

  async updateTicket(id: string, patch: { status?: TicketStatus; reply?: string }) {
    const at = new Date().toISOString();
    this.write((d) => ({
      ...d,
      tickets: d.tickets.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: at } : t)),
    }));
  }

  async grant(orgId: ID, hours: number, reason: string) {
    const from = new Date().toISOString();
    this.write((d) => ({
      ...d,
      grants: [...d.grants, { id: newId(), orgId, from, until: hoursFromNow(hours), reason }],
    }));
  }

  async revoke(grantId: string) {
    const at = new Date().toISOString();
    this.write((d) => ({
      ...d,
      grants: d.grants.map((g) => (g.id === grantId ? { ...g, revokedAt: at } : g)),
    }));
  }

  async recordAction(r: ActionRecord) {
    this.write((d) => ({ ...d, actions: [r, ...d.actions].slice(0, 300) }));
  }

  async markUndone(id: string) {
    const at = new Date().toISOString();
    this.write((d) => ({ ...d, actions: d.actions.map((a) => (a.id === id ? { ...a, undoneAt: at } : a)) }));
  }

  async sendNotice(orgId: ID, text: string) {
    const n: Notice = { id: newId(), orgId, at: new Date().toISOString(), text };
    this.write((d) => ({ ...d, notices: [n, ...d.notices] }));
  }

  async dismissNotice(id: string) {
    const at = new Date().toISOString();
    this.write((d) => ({
      ...d,
      notices: d.notices.map((n) => (n.id === id ? { ...n, dismissedAt: at } : n)),
    }));
  }

  async latestReport() {
    return null;
  }

  async recentEvents() {
    return [];
  }

  private read(): SupportData {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return { ...EMPTY, ...(JSON.parse(raw) as Partial<SupportData>) };
    } catch {
      /* tomt eller blockerat */
    }
    // Första gången: lägg in demons ärenden och spara dem, så att de inte skapas på nytt varje gång.
    const seeded = { ...EMPTY, ...this.seed() };
    try {
      localStorage.setItem(KEY, JSON.stringify(seeded));
    } catch {
      /* fungerar ändå, men börjar om vid nästa laddning */
    }
    return seeded;
  }

  private write(fn: (d: SupportData) => SupportData) {
    const next = fn(this.read());
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      throw new Error('Kunde inte spara i webbläsaren.');
    }
    this.emit();
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }
}
