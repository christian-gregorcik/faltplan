// Supabase. Laddas bara när VITE_SUPABASE_URL och VITE_SUPABASE_ANON_KEY är satta.
// Kräver att användaren är inloggad (Supabase Auth) och medlem i ett bolag (se migrationerna).
//
// OBS: skrivet mot Supabase-js 2 och migrationerna i supabase/migrations, men inte provat mot ett
// riktigt projekt. Synkreglerna och supportåtgärderna är testade för sig i core.

import type { SupabaseClient } from '@supabase/supabase-js';
import { travelCache } from '../core/routing';
import { RoadLegsUnavailable, type DayLeg } from '../core/roadLegs';
import { stockholmISO } from '../core/stockholm';
import { TECH_JOB_FIELDS, type Role, type Rows } from '../core/sync';
import type { AccessPolicy, ActionRecord, PlatformConfig, Ticket, TicketStatus } from '../core/support';
import type { ISODate } from '../core/types';
import { OutboxRejected, type OutboxItem } from './outbox';
import { DEFAULT_SETTINGS } from '../core/catalog';
import {
  jobToRow,
  orgRow,
  rowToJob,
  rowToTech,
  rowToType,
  settingsOf,
  techToRow,
  typeToRow,
  type Row,
} from './rows';
import {
  DEMO_CONFIG,
  hoursFromNow,
  type OrgEvent,
  type SupportBackend,
  type SupportData,
  type TicketPayload,
} from './support';
import type { MorningReport } from '../core/ops/types';
import type { Remote } from './syncRepo';

/** Vägar ändras. Äldre restider än så hämtas på nytt. */
const TRAVEL_LEG_MAX_AGE_DAYS = 90;
const PAGE = 1000;

/** Felkoder från Postgres som betyder att posten aldrig kommer att gå igenom. */
const PERMANENT = new Set(['22P02', '23502', '23503', '23505', '23514', '42501']);

async function check<T>(
  p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
): Promise<T> {
  const { data, error } = await p;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
}

type Query = {
  range(a: number, b: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
};

/** Hämtar alla rader, sida för sida. Supabase lämnar högst 1000 åt gången. */
async function all(make: () => Query): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE) return out;
  }
}

const strip = ({ org_id: _o, ...r }: Row) => r;
const table = (key: string) => (key[0] === 't' ? 'technicians' : key[0] === 'y' ? 'job_types' : 'jobs');

/** Inloggningen och vilket bolag och vilken roll användaren har. */
export class SupabaseSession {
  private membership: Promise<{ org: string; role: Role }> | null = null;

  constructor(readonly client: SupabaseClient) {}

  me(): Promise<{ org: string; role: Role }> {
    this.membership ??= (async () => {
      const { data: user } = await this.client.auth.getUser();
      if (!user.user) throw new Error('Inte inloggad');
      // Bara den inloggades egen rad. Radreglerna låter en medlem se hela firmans medlemmar.
      const m = await check(
        this.client
          .from('memberships')
          .select('org_id, role')
          .eq('user_id', user.user.id)
          .limit(1)
          .maybeSingle(),
      );
      if (!m) throw new Error('Användaren är inte med i något bolag. Anropa rpc("create_organization").');
      return { org: m.org_id as string, role: m.role as Role };
    })();
    this.membership.catch(() => (this.membership = null));
    return this.membership;
  }

  async isPlatformAdmin(): Promise<boolean> {
    const { data } = await this.client.rpc('is_platform_admin');
    return data === true;
  }
}

/**
 * Ett bolags data som rader, för synken. `orgId` sätts när plattformens support arbetar i en
 * annan firmas data (kräver att firman har gett tillgång, det kontrolleras av databasen).
 */
export class SupabaseRemote implements Remote {
  kind = 'supabase' as const;
  private legsLoaded = false;

  constructor(
    private session: SupabaseSession,
    private orgId?: string,
  ) {}

  private get db() {
    return this.session.client;
  }

  async org(): Promise<string> {
    return this.orgId ?? (await this.session.me()).org;
  }

  async role(): Promise<Role> {
    // Supporten arbetar som en planerare i firman.
    return this.orgId ? 'planerare' : (await this.session.me()).role;
  }

  async pull(): Promise<Rows> {
    const org = await this.org();
    const [o, techs, types, jobs] = await Promise.all([
      check(this.db.from('organizations').select('name, settings, partners, seq').eq('id', org).single()),
      all(() => this.db.from('technicians').select('*').eq('org_id', org).order('id')),
      all(() => this.db.from('job_types').select('*').eq('org_id', org).order('id')),
      all(() => this.db.from('jobs').select('*').eq('org_id', org).order('id')),
    ]);
    if (!this.legsLoaded && !this.orgId) {
      this.legsLoaded = true;
      void this.loadTravelLegs(org);
    }
    // Via appens typer och tillbaka, så att serverns rader ser ut exakt som enhetens.
    if (!o) throw new Error('Bolaget finns inte, eller så saknas behörighet.');
    const rows: Rows = {
      o: orgRow(
        { ...DEFAULT_SETTINGS, ...(o.settings as object), companyName: o.name },
        o.partners ?? [],
        o.seq,
      ),
    };
    techs.forEach((r) => (rows[`t:${r.id}`] = strip(techToRow('', rowToTech(r)))));
    types.forEach((r) => (rows[`y:${r.id}`] = strip(typeToRow('', rowToType(r), Number(r.sort) || 0))));
    jobs.forEach((r) => (rows[`j:${r.id}`] = strip(jobToRow('', rowToJob(r)))));
    return rows;
  }

  async push(upsert: Rows, remove: string[], remote: Rows): Promise<void> {
    const org = await this.org();
    if ((await this.role()) === 'tekniker') return this.pushAsTechnician(org, upsert, remote);

    if (upsert.o) {
      const { name, partners, seq } = upsert.o;
      const settings = settingsOf(upsert.o);
      await check(this.db.from('organizations').update({ name, settings, partners, seq }).eq('id', org));
    }
    // Borttagna jobb först. Ett nytt jobb kan ha samma jobbnummer som ett som tas bort (t.ex. när
    // exempeldata ersätter allt), och jobbnumret är unikt i firman.
    const removedJobs = remove.filter((k) => k.startsWith('j:')).map((k) => k.slice(2));
    if (removedJobs.length) {
      for (let i = 0; i < removedJobs.length; i += 500) {
        await check(
          this.db
            .from('jobs')
            .delete()
            .eq('org_id', org)
            .in('id', removedJobs.slice(i, i + 500)),
        );
      }
    }
    // Typer före jobb (främmande nyckel), borttagna jobb före borttagna typer.
    for (const prefix of ['y:', 't:', 'j:']) {
      const rows = Object.entries(upsert)
        .filter(([k]) => k.startsWith(prefix))
        .map(([, r]) => ({ ...r, org_id: org }));
      for (let i = 0; i < rows.length; i += 500) {
        await check(this.db.from(table(prefix)).upsert(rows.slice(i, i + 500)));
      }
    }
    for (const prefix of ['t:', 'y:']) {
      const ids = remove.filter((k) => k.startsWith(prefix)).map((k) => k.slice(2));
      if (ids.length) await check(this.db.from(table(prefix)).delete().eq('org_id', org).in('id', ids));
    }
  }

  /** Tekniker får bara ändra sina egna jobbs status, egenkontroll, moment, foton och logg. */
  private async pushAsTechnician(org: string, upsert: Rows, remote: Rows) {
    const camel: Record<string, string> = { started_at: 'startedAt', finished_at: 'finishedAt' };
    for (const [key, row] of Object.entries(upsert)) {
      if (!key.startsWith('j:')) continue;
      const patch: Row = {};
      for (const f of TECH_JOB_FIELDS) {
        if (JSON.stringify(row[f]) !== JSON.stringify(remote[key]?.[f])) patch[camel[f] ?? f] = row[f];
      }
      if (Object.keys(patch).length) {
        await check(this.db.rpc('tech_update_job', { p_org: org, p_job: key.slice(2), patch }));
      }
    }
  }

  subscribe(onChange: () => void) {
    const ch = this.db.channel(`faltplan-${this.orgId ?? 'me'}`);
    for (const t of ['jobs', 'technicians', 'job_types', 'organizations']) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, onChange);
    }
    ch.subscribe();
    return () => void this.db.removeChannel(ch);
  }

  // ---------------------------------------------------------------- Delade restider

  /** Restider som bolaget redan har köpt. Sparas så att samma sträcka inte betalas två gånger. */
  private async loadTravelLegs(org: string) {
    const since = new Date(Date.now() - TRAVEL_LEG_MAX_AGE_DAYS * 86400000).toISOString();
    try {
      const rows = await all(() =>
        this.db
          .from('travel_legs')
          .select('leg, min, km')
          .eq('org_id', org)
          .gte('fetched_at', since)
          .order('leg'),
      );
      travelCache.load(rows.map((r) => [r.leg as string, r.min as number, r.km as number]));
    } catch {
      /* restiderna hämtas på nytt */
    }
  }
}

/** Googles restid med trafik för en sträcka, eller null om Google inte hittade någon väg. */
export type RoadLegResult = { min: number; km: number } | null;

/**
 * Googles restider med trafik för dagens färdiga rutter, via Edge Function `road-legs`.
 * Nyckeln ligger som hemlighet i Supabase och når aldrig webbläsaren.
 */
export async function fetchRoadLegs(
  session: SupabaseSession,
  remote: SupabaseRemote,
  legs: DayLeg[],
  date: ISODate,
): Promise<RoadLegResult[]> {
  const orgId = await remote.org();
  const at = (m: number) => stockholmISO(date, m);
  const { data, error } = await session.client.functions.invoke<{ legs: RoadLegResult[] }>('road-legs', {
    body: { orgId, legs: legs.map((l) => ({ from: l.from, to: l.to, depart: at(l.depart) })) },
  });
  if (error) {
    const status = (error as { context?: Response }).context?.status;
    // Inte uppsatt (503) eller taket nått (429): OpenStreetMap räcker resten av dagen.
    if (status === 429 || status === 503) throw new RoadLegsUnavailable(error.message);
    throw new Error(error.message);
  }
  return data?.legs ?? [];
}

/** Skickar kön (ärenden, felloggen, planeringskörningar) till databasen. */
export function supabaseSender(session: SupabaseSession) {
  return async (item: OutboxItem) => {
    const { org } = await session.me();
    const p = item.payload;
    const insert = async (t: string, row: Row) => {
      try {
        await check(session.client.from(t).insert(row));
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code && PERMANENT.has(code)) throw new OutboxRejected((e as Error).message);
        throw e;
      }
    };
    if (item.kind === 'ticket') {
      const t = (p as unknown as TicketPayload).ticket;
      await insert('support_tickets', {
        id: t.id,
        org_id: org,
        created_at: t.at,
        from_name: t.from ?? null,
        category: t.category,
        message: t.message,
        job_id: t.jobId ?? null,
        job_ref: t.jobRef ?? null,
        context: t.context,
      });
    } else if (item.kind === 'event') {
      await insert('app_events', {
        org_id: org,
        at: p.at,
        level: p.level,
        code: p.code,
        message: p.message,
        version: p.version ?? null,
        context: p.context ?? {},
      });
    } else {
      await insert('plan_runs', {
        org_id: org,
        at: p.at,
        ms: Math.round(Number(p.ms)),
        planned: p.planned,
        unplanned: p.unplanned,
        travel_min: Math.round(Number(p.travelMin)),
      });
    }
  };
}

// ------------------------------------------------------------------ Support

const toTicket = (r: Row): Ticket => ({
  id: r.id as string,
  orgId: r.org_id as string,
  orgName: ((r.organizations as Row | null)?.name as string) ?? '',
  at: r.created_at as string,
  from: (r.from_name as string) ?? undefined,
  category: r.category as Ticket['category'],
  message: r.message as string,
  jobId: (r.job_id as string) ?? undefined,
  jobRef: (r.job_ref as string) ?? undefined,
  context: r.context as Ticket['context'],
  status: r.status as TicketStatus,
  reply: (r.reply as string) ?? undefined,
  updatedAt: (r.updated_at as string) ?? undefined,
});

export class SupabaseSupport implements SupportBackend {
  kind = 'supabase' as const;
  constructor(private session: SupabaseSession) {}

  private get db() {
    return this.session.client;
  }

  /** Databasen (RLS) bestämmer vad som syns: firman ser sitt eget, plattformen alla firmors. */
  async load(): Promise<SupportData> {
    const [config, tickets, grants, actions, notices] = await Promise.all([
      check(this.db.from('platform_settings').select('name, phone, email, hours').maybeSingle()),
      all(() =>
        this.db
          .from('support_tickets')
          .select('*, organizations(name)')
          .order('created_at', { ascending: false }),
      ),
      all(() => this.db.from('support_grants').select('*').order('starts_at', { ascending: false })),
      all(() => this.db.from('support_actions').select('*').order('at', { ascending: false })),
      all(() => this.db.from('support_notices').select('*').order('at', { ascending: false })),
    ]);
    return {
      config: (config as PlatformConfig | null) ?? DEMO_CONFIG,
      tickets: tickets.map(toTicket),
      grants: grants.map((g) => ({
        id: g.id as string,
        orgId: g.org_id as string,
        from: g.starts_at as string,
        until: g.ends_at as string,
        reason: g.reason as string,
        revokedAt: (g.revoked_at as string) ?? undefined,
      })),
      actions: actions.map((a) => ({
        id: a.id as string,
        orgId: a.org_id as string,
        at: a.at as string,
        by: (a.actor_name as string) ?? 'Support',
        action: a.action as ActionRecord['action'],
        title: a.title as string,
        changes: (a.changes as string[]) ?? [],
        snapshot: a.snapshot as ActionRecord['snapshot'],
        undoneAt: (a.undone_at as string) ?? undefined,
      })),
      notices: notices.map((n) => ({
        id: n.id as string,
        orgId: n.org_id as string,
        at: n.at as string,
        text: n.text as string,
        dismissedAt: (n.dismissed_at as string) ?? undefined,
      })),
    };
  }

  subscribe(onChange: () => void) {
    const ch = this.db.channel('faltplan-support');
    for (const t of ['support_tickets', 'support_notices', 'support_grants', 'support_actions']) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, onChange);
    }
    ch.subscribe();
    return () => void this.db.removeChannel(ch);
  }

  async saveConfig(c: PlatformConfig) {
    await check(this.db.from('platform_settings').upsert({ id: 1, ...c }));
  }

  /** Används inte i drift: ärenden går via kön och supabaseSender. Tillgången ger databasens trigger. */
  async insertTicket(ticket: Ticket, policy: AccessPolicy) {
    const payload: TicketPayload = { ticket, policy };
    await supabaseSender(this.session)({
      id: ticket.id,
      kind: 'ticket',
      at: ticket.at,
      payload: { ...payload },
    });
  }

  async updateTicket(id: string, patch: { status?: TicketStatus; reply?: string }) {
    await check(this.db.from('support_tickets').update(patch).eq('id', id));
  }

  async grant(orgId: string, hours: number, reason: string) {
    await check(
      this.db
        .from('support_grants')
        .insert({ org_id: orgId, reason, starts_at: new Date().toISOString(), ends_at: hoursFromNow(hours) }),
    );
  }

  async revoke(grantId: string) {
    await check(
      this.db.from('support_grants').update({ revoked_at: new Date().toISOString() }).eq('id', grantId),
    );
  }

  async recordAction(r: ActionRecord) {
    await check(
      this.db.from('support_actions').insert({
        id: r.id,
        org_id: r.orgId,
        at: r.at,
        actor_name: r.by,
        action: r.action,
        title: r.title,
        changes: r.changes,
        snapshot: r.snapshot,
      }),
    );
  }

  async markUndone(id: string) {
    await check(this.db.from('support_actions').update({ undone_at: new Date().toISOString() }).eq('id', id));
  }

  async sendNotice(orgId: string, text: string) {
    await check(this.db.from('support_notices').insert({ org_id: orgId, text }));
  }

  async dismissNotice(id: string) {
    await check(
      this.db.from('support_notices').update({ dismissed_at: new Date().toISOString() }).eq('id', id),
    );
  }

  async latestReport(): Promise<MorningReport | null> {
    const r = await check(
      this.db
        .from('daily_reports')
        .select('report')
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    return (r?.report as MorningReport) ?? null;
  }

  async recentEvents(days: number): Promise<OrgEvent[]> {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const rows = await all(() =>
      this.db
        .from('app_events')
        .select('org_id, at, level, code, message, version, organizations(name)')
        .gte('at', since)
        .order('at', { ascending: false }),
    );
    return rows.map((e) => ({
      orgId: e.org_id as string,
      orgName: ((e.organizations as Row | null)?.name as string) ?? '',
      at: e.at as string,
      level: e.level as OrgEvent['level'],
      code: e.code as string,
      message: e.message as string,
      version: (e.version as string) ?? undefined,
    }));
  }
}
