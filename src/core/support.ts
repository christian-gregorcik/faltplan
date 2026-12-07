// Support: det leverantören (leverantören) kan göra åt en kundfirma, och det firman kan be om.
//
// Varje åtgärd är en ren funktion: firmans data in, ny data ut. Det gör att supporten alltid kan
// se exakt vad som kommer att ändras innan något sparas, och att allt går att ångra. Ingen AI:
// åtgärderna är samma funktioner som planeraren och inställningarna redan använder.

import { skillLabel } from './catalog';
import { addDays, fmtDate, fmtDuration, fmtTime } from './dates';
import { actualVsEstimate, calibrate, estimateMinutes, tasksFromType } from './estimate';
import { precisionLabel, withPosition } from './geo';
import { applyPlan } from './jobs';
import type { Finding } from './ops/types';
import type { AppState, ID, ISODate, Job, JobType, Minutes, Settings, Technician } from './types';

// ------------------------------------------------------------------ Tillgång och ärenden

/** Firmans val: när får supporten se och ändra firmans planering? */
export type AccessPolicy = Settings['supportAccess'];

export const ACCESS_LABEL: Record<AccessPolicy, string> = {
  av: 'Bara när vi själva slår på det',
  'vid-arende': 'I 24 timmar när någon hos oss ber om hjälp',
  alltid: 'Alltid',
};

/** Hur länge ett hjälpärende öppnar firman för supporten. */
export const TICKET_ACCESS_HOURS = 24;

export interface PlatformConfig {
  name: string;
  phone: string;
  email?: string;
  hours: string;
}

export interface Grant {
  id: string;
  orgId: ID;
  from: string;
  until: string;
  reason: string;
  revokedAt?: string;
}

/** Har supporten tillgång till firman just nu? */
export function hasAccess(policy: AccessPolicy, grants: Grant[], orgId: ID, now: Date): boolean {
  if (policy === 'alltid') return true;
  return !!activeGrant(grants, orgId, now);
}

/** Den tillgång som gäller just nu. Utan `orgId` letas det bland alla (firman ser bara sina egna). */
export function activeGrant(grants: Grant[], orgId: ID | null, now: Date): Grant | undefined {
  const t = now.toISOString();
  return grants.find(
    (g) => (orgId == null || g.orgId === orgId) && !g.revokedAt && g.from <= t && g.until > t,
  );
}

export type TicketCategory = 'appen' | 'jobbet' | 'kalendern' | 'schemat' | 'annat';

export const TICKET_CATEGORIES: { id: TicketCategory; label: string }[] = [
  { id: 'appen', label: 'Appen krånglar' },
  { id: 'jobbet', label: 'Ett jobb' },
  { id: 'schemat', label: 'Schemat' },
  { id: 'kalendern', label: 'Kalendern' },
  { id: 'annat', label: 'Annat' },
];

export type TicketStatus = 'öppen' | 'pågår' | 'klar';

/** Skickas automatiskt med ärendet, så att supporten slipper fråga. Inga kunduppgifter. */
export interface TicketContext {
  version: string;
  mode: string;
  online: boolean;
  pending: number;
  /** De senaste felkoderna på enheten. */
  errors: string[];
  screen?: string;
}

export interface Ticket {
  id: string;
  orgId: ID;
  orgName: string;
  at: string;
  /** Vem som skickade, t.ex. teknikerns namn. */
  from?: string;
  category: TicketCategory;
  message: string;
  jobRef?: string;
  jobId?: ID;
  context: TicketContext;
  status: TicketStatus;
  /** Supportens svar, syns för firman. */
  reply?: string;
  updatedAt?: string;
}

export interface Notice {
  id: string;
  orgId: ID;
  at: string;
  text: string;
  dismissedAt?: string;
}

export interface ActionRecord {
  id: string;
  orgId: ID;
  at: string;
  /** Vem på supporten. */
  by: string;
  action: ActionId;
  title: string;
  changes: string[];
  snapshot: Snapshot;
  undoneAt?: string;
}

// ------------------------------------------------------------------ Åtgärder

export type ActionId =
  | 'replan'
  | 'move_jobs'
  | 'unlock'
  | 'extend_skill'
  | 'absence'
  | 'fix_address'
  | 'calibrate'
  | 'horizon'
  | 'plan_edit';

export interface ActionParams {
  jobId?: ID;
  /** Flera jobb, när ett fynd gäller flera. */
  jobIds?: ID[];
  techId?: ID;
  skill?: string;
  date?: ISODate;
  address?: string;
  typeId?: string;
  days?: number;
}

export interface ActionContext {
  today: ISODate;
  nowMin: Minutes;
  now: Date;
}

/** Vilka uppgifter åtgärden behöver från supporten, i den ordning de frågas efter. */
export type ActionField = 'job' | 'jobs' | 'tech' | 'skill' | 'date' | 'address' | 'type' | 'days';

export interface ActionDef {
  id: ActionId;
  label: string;
  /** En mening om vad som händer, visas innan supporten trycker. */
  help: string;
  fields: ActionField[];
  run(state: AppState, p: ActionParams, ctx: ActionContext): AppState;
}

const replan = (s: AppState, ctx: ActionContext) =>
  applyPlan(s, { from: ctx.today, nowMin: ctx.nowMin }).state;

/**
 * Planerar bara de angivna jobben och låter resten ligga kvar exakt där de är. Supporten ska ändra
 * så lite som möjligt: en upplåsning ska inte ge tjugo andra kunder nya tider.
 */
function placeOnly(s: AppState, ids: Set<ID>, ctx: ActionContext): AppState {
  const held = new Set<ID>();
  const pinned = {
    ...s,
    jobs: s.jobs.map((j) => {
      if (ids.has(j.id) || j.locked || !j.assignment || (j.status !== 'ny' && j.status !== 'planerad'))
        return j;
      held.add(j.id);
      return { ...j, locked: true };
    }),
  };
  const planned = replan(pinned, ctx);
  return { ...planned, jobs: planned.jobs.map((j) => (held.has(j.id) ? { ...j, locked: false } : j)) };
}

const unplannedIds = (s: AppState) =>
  new Set(s.jobs.filter((j) => j.status === 'ny' && !j.assignment).map((j) => j.id));

const mapJob = (s: AppState, id: ID | undefined, fn: (j: Job) => Job): AppState => ({
  ...s,
  jobs: s.jobs.map((j) => (j.id === id ? fn(j) : j)),
});

const mapTech = (s: AppState, id: ID | undefined, fn: (t: Technician) => Technician): AppState => ({
  ...s,
  techs: s.techs.map((t) => (t.id === id ? fn(t) : t)),
});

const note = (j: Job, text: string, at: Date): Job => ({
  ...j,
  log: [...j.log, { at: at.toISOString(), text }],
});

export const ACTIONS: Record<ActionId, ActionDef> = {
  plan_edit: {
    id: 'plan_edit',
    label: 'Ändring i planeringen',
    help: 'En ändring som planeraren gjorde i firmans schema, till exempel ett flyttat eller nytt jobb.',
    fields: [],
    // Ändringen är redan gjord i schemat. Den sparas här för loggen och för att kunna ångras.
    run: (s) => s,
  },
  replan: {
    id: 'replan',
    label: 'Planera om firman',
    help: 'Kör planeraren som om planeraren hade tryckt på knappen. Lovade och låsta jobb ligger kvar.',
    fields: [],
    run: (s, _p, ctx) => replan(s, ctx),
  },
  move_jobs: {
    id: 'move_jobs',
    label: 'Flytta jobben till någon som kan',
    help: 'Jobben får en ny plats hos en tekniker som har rätt behörighet och är i tjänst. Andra jobb ligger kvar. Kunden kan få en ny tid.',
    fields: ['jobs'],
    run: (s, p, ctx) => {
      const ids = new Set(p.jobIds ?? []);
      return placeOnly(
        { ...s, jobs: s.jobs.map((j) => (ids.has(j.id) ? release(j, 'Flyttad av supporten', ctx.now) : j)) },
        ids,
        ctx,
      );
    },
  },
  unlock: {
    id: 'unlock',
    label: 'Lås upp jobbet och planera om',
    help: 'Tar bort låsningen och den handflyttade tiden, så att planeraren lägger jobbet där det passar. Kunden kan få en ny tid.',
    fields: ['job'],
    run: (s, p, ctx) =>
      placeOnly(
        mapJob(s, p.jobId, (j) => release(j, 'Upplåst av supporten', ctx.now)),
        new Set([p.jobId!]),
        ctx,
      ),
  },
  extend_skill: {
    id: 'extend_skill',
    label: 'Förläng behörighet',
    help: 'När teknikern har förnyat sitt certifikat. Sätt det nya slutdatumet.',
    fields: ['tech', 'skill', 'date'],
    run: (s, p) =>
      mapTech(s, p.techId, (t) => ({
        ...t,
        skills: t.skills.includes(p.skill!) ? t.skills : [...t.skills, p.skill!],
        skillExpiry: { ...t.skillExpiry, [p.skill!]: p.date! },
      })),
  },
  absence: {
    id: 'absence',
    label: 'Markera frånvaro och planera om',
    help: 'När en tekniker hör av sig sjuk. Dagens och kommande jobb flyttas till andra eller framåt.',
    fields: ['tech', 'date'],
    run: (s, p, ctx) => {
      const marked = mapTech(s, p.techId, (t) => ({
        ...t,
        absences: [...new Set([...t.absences, p.date!])].sort(),
      }));
      // Även jobb som kunden redan har fått en tid för måste flyttas när teknikern är borta.
      const affected = (j: Job) =>
        j.status === 'planerad' &&
        !!j.assignment?.visits.some((v) => v.date === p.date && v.techIds.includes(p.techId!));
      const moved = new Set(marked.jobs.filter(affected).map((j) => j.id));
      return placeOnly(
        {
          ...marked,
          jobs: marked.jobs.map((j) =>
            moved.has(j.id) ? release(j, 'Flyttas, teknikern är frånvarande', ctx.now) : j,
          ),
        },
        moved,
        ctx,
      );
    },
  },
  fix_address: {
    id: 'fix_address',
    label: 'Rätta adressen',
    help: 'Skriv gatuadress och ort. Positionen slås upp direkt och restiderna räknas om. Tiden hos kunden ligger kvar.',
    fields: ['job', 'address'],
    run: (s, p, ctx) =>
      mapJob(s, p.jobId, (j) =>
        note({ ...j, address: withPosition(p.address!.trim()) }, 'Adressen rättad av supporten', ctx.now),
      ),
  },
  calibrate: {
    id: 'calibrate',
    label: 'Justera standardtiden efter verklig tid',
    help: 'Standardtiden och öppna jobb av typen skalas efter snittet för avslutade jobb.',
    fields: ['type'],
    run: (s, p, ctx) => {
      const stats = actualVsEstimate(s.jobs, s.jobTypes).find((x) => x.typeId === p.typeId);
      if (!stats) return s;
      return replan(calibrate(s, p.typeId!, stats.factor, ctx.now.toISOString()), ctx);
    },
  },
  horizon: {
    id: 'horizon',
    label: 'Planera längre fram',
    help: 'Ökar hur många dagar planeraren tittar framåt, så att jobb som inte får plats hittar en tid.',
    fields: ['days'],
    run: (s, p, ctx) => {
      const longer = {
        ...s,
        settings: { ...s.settings, horizonDays: Math.max(1, Math.min(60, p.days ?? 14)) },
      };
      return placeOnly(longer, unplannedIds(longer), ctx);
    },
  },
};

/**
 * Gör ett jobb fritt att planera om: olåst, utan handflyttad tid och utan sin gamla plats.
 * Planeraren rör annars inte jobb som kunden redan har fått en tid för. Påbörjade jobb rörs aldrig.
 */
function release(j: Job, why: string, at: Date): Job {
  if (j.status !== 'ny' && j.status !== 'planerad') return j;
  return note({ ...j, locked: false, pin: undefined, status: 'ny', assignment: undefined }, why, at);
}

// ------------------------------------------------------------------ Förslag per fynd

export interface Suggestion {
  action: ActionId;
  params: ActionParams;
}

/** Åtgärder som passar ett fynd, med uppgifterna ifyllda. Tomt om fyndet inte går att rätta i datan. */
export function suggestFor(f: Finding, state: AppState, today: ISODate): Suggestion[] {
  const s = f.subject ?? {};
  const jobId = s.jobIds?.find((id) => state.jobs.some((j) => j.id === id));
  const techId = s.techIds?.[0];
  const existing = (s.jobIds ?? []).filter((id) => state.jobs.some((j) => j.id === id));
  if (f.code.startsWith('cert_') && techId && s.skill) {
    const affected = jobsNeeding(state, techId, s.skill, today);
    return [
      { action: 'extend_skill', params: { techId, skill: s.skill, date: addDays(today, 365) } },
      ...(affected.length ? [{ action: 'move_jobs' as const, params: { jobIds: affected } }] : []),
    ];
  }
  switch (f.code) {
    case 'schema_unqualified':
    case 'schema_off_duty':
      return [
        { action: 'move_jobs', params: { jobIds: existing } },
        { action: 'replan', params: {} },
      ];
    case 'schema_overlap':
      // Fyndet pekar ut det senare jobbet i varje krock. Det andra har kunden fått först.
      return [
        { action: 'move_jobs', params: { jobIds: existing } },
        { action: 'replan', params: {} },
      ];
    case 'schema_overtime':
    case 'schema_window':
    case 'schema_unsynced':
    case 'plan_late':
    case 'plan_missed':
    case 'plan_travel':
      return [{ action: 'replan', params: {} }];
    case 'plan_unplanned':
      return [
        { action: 'horizon', params: { days: state.settings.horizonDays + 7 } },
        { action: 'replan', params: {} },
      ];
    case 'data_no_position':
    case 'data_vague_position':
      return jobId ? [{ action: 'fix_address', params: { jobId, address: '' } }] : [];
  }
  if (f.code.startsWith('estimate_') && s.typeId)
    return [{ action: 'calibrate', params: { typeId: s.typeId } }];
  return [];
}

/** Kommande jobb hos teknikern som kräver behörigheten. */
function jobsNeeding(state: AppState, techId: ID, skill: string, today: ISODate): ID[] {
  const needs = new Set(state.jobTypes.filter((t) => t.skills.includes(skill)).map((t) => t.id));
  return state.jobs
    .filter(
      (j) =>
        needs.has(j.typeId) &&
        (j.status === 'ny' || j.status === 'planerad') &&
        j.assignment?.visits.some((v) => v.date >= today && v.techIds.includes(techId)),
    )
    .map((j) => j.id);
}

/** Saknas något som åtgärden behöver? Svarar med vad, eller null om allt finns. */
export function missingParam(def: ActionDef, p: ActionParams): string | null {
  for (const f of def.fields) {
    if (f === 'job' && !p.jobId) return 'Välj jobb';
    if (f === 'jobs' && !p.jobIds?.length) return 'Inga jobb att flytta';
    if (f === 'tech' && !p.techId) return 'Välj tekniker';
    if (f === 'skill' && !p.skill) return 'Välj behörighet';
    if (f === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(p.date ?? '')) return 'Välj datum';
    if (f === 'address' && (p.address ?? '').trim().length < 3) return 'Skriv adressen';
    if (f === 'type' && !p.typeId) return 'Välj jobbtyp';
    if (f === 'days' && !(p.days && p.days > 0)) return 'Ange antal dagar';
  }
  return null;
}

// ------------------------------------------------------------------ Förhandsvisning och ångra

/** Före och efter för allt som ändrades, per id. null = fanns inte. */
export interface Snapshot {
  jobs: Record<ID, [Job | null, Job | null]>;
  techs: Record<ID, [Technician | null, Technician | null]>;
  jobTypes: Record<ID, [JobType | null, JobType | null]>;
  settings?: [Settings, Settings];
}

export interface Preview {
  next: AppState;
  changes: string[];
  snapshot: Snapshot;
}

const json = (v: unknown) => JSON.stringify(v ?? null);

function diffList<T extends { id: ID }>(a: T[], b: T[]): Record<ID, [T | null, T | null]> {
  const out: Record<ID, [T | null, T | null]> = {};
  const before = new Map(a.map((x) => [x.id, x]));
  const after = new Map(b.map((x) => [x.id, x]));
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const x = before.get(id) ?? null;
    const y = after.get(id) ?? null;
    if (json(x) !== json(y)) out[id] = [x, y];
  }
  return out;
}

export function snapshotOf(before: AppState, after: AppState): Snapshot {
  return {
    jobs: diffList(before.jobs, after.jobs),
    techs: diffList(before.techs, after.techs),
    jobTypes: diffList(before.jobTypes, after.jobTypes),
    settings: json(before.settings) === json(after.settings) ? undefined : [before.settings, after.settings],
  };
}

export function preview(state: AppState, id: ActionId, params: ActionParams, ctx: ActionContext): Preview {
  const next = ACTIONS[id].run(state, params, ctx);
  const snapshot = snapshotOf(state, next);
  return { next, snapshot, changes: describe(snapshot, next) };
}

/**
 * Ångrar en åtgärd. Det som någon har ändrat efteråt lämnas orört och räknas upp, så att
 * ångra aldrig skriver över något nyare.
 */
export function undo(state: AppState, snap: Snapshot): { state: AppState; skipped: string[] } {
  const skipped: string[] = [];
  const restore = <T extends { id: ID }>(
    list: T[],
    diff: Record<ID, [T | null, T | null]>,
    name: (x: T) => string,
  ) => {
    let out = [...list];
    for (const [id, [before, after]] of Object.entries(diff)) {
      const cur = out.find((x) => x.id === id) ?? null;
      if (json(cur) !== json(after)) {
        skipped.push(`${name((cur ?? after ?? before)!)} har ändrats efteråt och lämnades som det är`);
        continue;
      }
      out = before
        ? cur
          ? out.map((x) => (x.id === id ? before : x))
          : [...out, before]
        : out.filter((x) => x.id !== id);
    }
    return out;
  };
  let settings = state.settings;
  if (snap.settings) {
    if (json(state.settings) === json(snap.settings[1])) settings = snap.settings[0];
    else skipped.push('Inställningarna har ändrats efteråt och lämnades som de är');
  }
  return {
    state: {
      ...state,
      settings,
      jobs: restore(state.jobs, snap.jobs, (j) => j.ref),
      techs: restore(state.techs, snap.techs, (t) => t.name),
      jobTypes: restore(state.jobTypes, snap.jobTypes, (t) => t.name),
    },
    skipped,
  };
}

// ------------------------------------------------------------------ Ändringarna i klartext

const MAX_LINES = 25;

function where(j: Job | null, names: Map<ID, string>): string | null {
  const v = j?.assignment?.visits[0];
  if (!v) return null;
  const who = v.techIds.map((id) => names.get(id) ?? id).join(' och ');
  const days = j!.assignment!.visits.length > 1 ? `, ${j!.assignment!.visits.length} dagar` : '';
  return `${who} ${fmtDate(v.date)} ${fmtTime(v.start)}${days}`;
}

const typeMinutes = (t: JobType) => estimateMinutes({ tasks: tasksFromType(t) });

/** Vad en åtgärd ändrar, en rad per sak, med jobbnummer och tekniker (aldrig kundens namn). */
export function describe(snap: Snapshot, next: AppState): string[] {
  const names = new Map(next.techs.map((t) => [t.id, t.name]));
  const lines: string[] = [];

  if (snap.settings) {
    const [a, b] = snap.settings;
    if (a.horizonDays !== b.horizonDays)
      lines.push(`Planeringen tittar ${b.horizonDays} dagar framåt (var ${a.horizonDays})`);
  }
  for (const [a, b] of Object.values(snap.techs)) {
    if (!a || !b) continue;
    for (const [skill, date] of Object.entries(b.skillExpiry ?? {})) {
      if (a.skillExpiry?.[skill] !== date)
        lines.push(`${b.name}: ${skillLabel(skill).toLowerCase()} giltig till ${fmtDate(date)}`);
    }
    const added = b.absences.filter((d) => !a.absences.includes(d));
    if (added.length) lines.push(`${b.name}: frånvarande ${added.map((d) => fmtDate(d)).join(', ')}`);
    if (a.active !== b.active) lines.push(`${b.name}: ${b.active ? 'aktiv igen' : 'pausad'}`);
  }
  for (const [a, b] of Object.values(snap.jobTypes)) {
    if (a && b && json(a.tasks) !== json(b.tasks)) {
      lines.push(`${b.name}: standardtid ${fmtDuration(typeMinutes(a))} → ${fmtDuration(typeMinutes(b))}`);
    }
  }

  // Jobben som ändrades direkt (nya, avbokade, låsta, ny adress) först, sedan de som planeraren
  // flyttade som följd. Den första raden blir åtgärdens rubrik i loggen.
  const direct: string[] = [];
  const followed: string[] = [];
  for (const [a, b] of Object.values(snap.jobs)) {
    if (!b) continue;
    const ref = b.ref;
    const from = where(a, names);
    const to = where(b, names);
    const own: string[] = [];
    if (!a) own.push(`${ref}: nytt jobb, ${to ?? 'väntar på plats'}`);
    if (a && a.status !== 'avbokad' && b.status === 'avbokad') own.push(`${ref}: avbokat`);
    if (a && !a.locked && b.locked) own.push(`${ref}: låst`);
    if (a && a.locked && !b.locked) own.push(`${ref}: upplåst`);
    if (a && json(a.address) !== json(b.address)) {
      own.push(`${ref}: ny adress, position ${precisionLabel(b.address.precision).toLowerCase()}`);
    }
    if (a && json(a.tasks) !== json(b.tasks)) {
      own.push(
        `${ref}: beräknad tid ${fmtDuration(estimateMinutes(a))} → ${fmtDuration(estimateMinutes(b))}`,
      );
    }
    let move = '';
    if (from !== to) {
      if (from && to) move = `${ref}: ${from} → ${to}`;
      else if (to) move = `${ref}: planerad ${to}`;
      else if (from) move = `${ref}: får inte plats längre (var ${from})`;
    }
    if (own.length) direct.push(...own, ...(move && a ? [move] : []));
    else if (move) followed.push(move);
  }
  const jobLines = [...direct, ...followed];
  lines.push(...jobLines.slice(0, MAX_LINES));
  if (jobLines.length > MAX_LINES) lines.push(`Och ${jobLines.length - MAX_LINES} ändringar till`);
  return lines;
}
