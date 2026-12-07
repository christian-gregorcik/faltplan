// Översättning mellan appens typer och databasens rader (snake_case).
// Ren kod utan beroenden, så att både webbappen och serverfunktionerna kan använda den.

import { DEFAULT_SETTINGS } from '../core/catalog';
import { baseOf, merge, stableJson, type Rows } from '../core/sync';
import type { AppState, Job, JobType, Settings, Technician } from '../core/types';

export type Row = Record<string, unknown>;

/** Databasen svarar med "+00:00" och webbläsaren skriver "Z". Samma tid ska se likadan ut. */
const ts = (v: unknown): string | undefined => (v ? new Date(v as string).toISOString() : undefined);

export const techToRow = (org: string, t: Technician): Row => ({
  org_id: org,
  id: t.id,
  name: t.name,
  color: t.color,
  phone: t.phone ?? null,
  skills: t.skills,
  home: t.home,
  from_base: !!t.fromBase,
  office_id: t.officeId ?? null,
  work_start: t.workStart,
  work_end: t.workEnd,
  work_days: t.workDays,
  absences: t.absences,
  active: t.active,
  skill_expiry: t.skillExpiry ?? {},
});

export const rowToTech = (r: Row): Technician => ({
  id: r.id as string,
  name: r.name as string,
  color: r.color as string,
  phone: (r.phone as string) ?? undefined,
  skills: (r.skills as string[]) ?? [],
  home: r.home as Technician['home'],
  fromBase: (r.from_base as boolean) || undefined,
  officeId: (r.office_id as string) || undefined,
  workStart: r.work_start as number,
  workEnd: r.work_end as number,
  workDays: (r.work_days as number[]) ?? [1, 2, 3, 4, 5],
  absences: (r.absences as string[]) ?? [],
  active: r.active as boolean,
  skillExpiry: (r.skill_expiry as Technician['skillExpiry']) ?? undefined,
});

export const typeToRow = (org: string, t: JobType, sort: number): Row => ({
  org_id: org,
  id: t.id,
  name: t.name,
  short: t.short,
  icon: t.icon,
  color: t.color,
  skills: t.skills,
  crew: t.crew,
  tasks: t.tasks,
  checklist: t.checklist,
  description: t.description ?? null,
  calibrated_at: t.calibratedAt ?? null,
  sort,
});

export const rowToType = (r: Row): JobType => ({
  id: r.id as string,
  name: r.name as string,
  short: r.short as string,
  icon: r.icon as string,
  color: r.color as string,
  skills: (r.skills as string[]) ?? [],
  crew: r.crew as 1 | 2,
  tasks: r.tasks as JobType['tasks'],
  checklist: r.checklist as string[],
  description: (r.description as string) ?? undefined,
  calibratedAt: ts(r.calibrated_at),
});

export const jobToRow = (org: string, j: Job): Row => ({
  org_id: org,
  id: j.id,
  ref: j.ref,
  type_id: j.typeId,
  title: j.title ?? null,
  customer: j.customer,
  address: j.address,
  tasks: j.tasks,
  manual_minutes: j.manualMinutes ?? null,
  crew: j.crew,
  priority: j.priority,
  earliest: j.earliest ?? null,
  deadline: j.deadline ?? null,
  time_window: j.window ?? null,
  partner: j.partner ?? null,
  notes: j.notes ?? null,
  status: j.status,
  locked: !!j.locked,
  pin: j.pin ?? null,
  preferred_tech_id: j.preferredTechId ?? null,
  assignment: j.assignment ?? null,
  unplanned_reason: j.unplannedReason ?? null,
  checklist: j.checklist,
  log: j.log,
  photos: j.photos ?? [],
  started_at: j.startedAt ?? null,
  finished_at: j.finishedAt ?? null,
  created_at: j.createdAt,
});

const u = <T>(v: unknown) => (v === null ? undefined : (v as T));

export const rowToJob = (r: Row): Job => ({
  id: r.id as string,
  ref: r.ref as string,
  typeId: r.type_id as string,
  title: u(r.title),
  customer: r.customer as Job['customer'],
  address: r.address as Job['address'],
  tasks: r.tasks as Job['tasks'],
  manualMinutes: u(r.manual_minutes),
  crew: r.crew as 1 | 2,
  priority: r.priority as Job['priority'],
  earliest: u(r.earliest),
  deadline: u(r.deadline),
  window: u(r.time_window),
  partner: u(r.partner),
  notes: u(r.notes),
  status: r.status as Job['status'],
  locked: r.locked as boolean,
  pin: u(r.pin),
  preferredTechId: u(r.preferred_tech_id),
  assignment: u(r.assignment),
  unplannedReason: u(r.unplanned_reason),
  checklist: (r.checklist as Job['checklist']) ?? {},
  log: (r.log as Job['log']) ?? [],
  photos: (r.photos as Job['photos']) ?? [],
  startedAt: ts(r.started_at),
  finishedAt: ts(r.finished_at),
  createdAt: ts(r.created_at)!,
});

// ------------------------------------------------------------------ Hela datan som rader, för synken

/**
 * Bolagets rad. Varje inställning är ett eget fält ("set.horizonDays"), så att två personer som
 * ändrar olika inställningar offline inte krockar. I databasen ligger de i kolumnen settings.
 */
export function orgRow(settings: Settings, partners: string[], seq: number): Row {
  const { companyName, ...rest } = settings;
  const row: Row = { name: companyName, partners, seq };
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) row[`set.${k}`] = v;
  return row;
}

/** Inställningarna ur bolagets rad, som de sparas i databasens kolumn settings. */
export function settingsOf(o: Row): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (k.startsWith('set.')) out[k.slice(4)] = v;
  return out as Partial<Settings>;
}

const strip = ({ org_id: _org, ...row }: Row) => row;

/** Appens data som rader med nycklar ('o', 't:id', 'y:id', 'j:id'), utan bolagets id. */
export function toRows(s: AppState): Rows {
  const rows: Rows = { o: orgRow(s.settings, s.partners, s.seq) };
  s.techs.forEach((t) => (rows[`t:${t.id}`] = strip(techToRow('', t))));
  s.jobTypes.forEach((t, i) => (rows[`y:${t.id}`] = strip(typeToRow('', t, i))));
  s.jobs.forEach((j) => (rows[`j:${j.id}`] = strip(jobToRow('', j))));
  return rows;
}

/**
 * Tillbaka till appens data. Ordningen följer `like` (enhetens nuvarande data) där det går,
 * så att listor inte hoppar runt efter en synk.
 */
export function fromRows(rows: Rows, like?: AppState): AppState {
  const o = rows.o ?? orgRow(DEFAULT_SETTINGS, [], 0);
  const pick = (prefix: string) =>
    Object.entries(rows)
      .filter(([k]) => k.startsWith(prefix))
      .map(([, r]) => r);
  /** Sorterar efter platsen i `ids`. Det som inte finns där hamnar sist, i ordningen från `fallback`. */
  const order = <T extends { id: string }>(ids: string[] | undefined, fallback: (a: T, b: T) => number) => {
    const pos = new Map((ids ?? []).map((id, i) => [id, i]));
    return (a: T, b: T) => {
      const pa = pos.get(a.id);
      const pb = pos.get(b.id);
      if (pa != null && pb != null) return pa - pb;
      if (pa != null) return -1;
      if (pb != null) return 1;
      return fallback(a, b);
    };
  };
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS, ...settingsOf(o), companyName: String(o.name) },
    partners: (o.partners as string[]) ?? [],
    seq: Number(o.seq) || 0,
    techs: pick('t:')
      .map(rowToTech)
      .sort(
        order(
          like?.techs.map((t) => t.id),
          (a, b) => a.id.localeCompare(b.id, 'sv', { numeric: true }),
        ),
      ),
    jobTypes: pick('y:')
      .sort((a, b) => Number(a.sort) - Number(b.sort))
      .map(rowToType),
    jobs: pick('j:')
      .map(rowToJob)
      .sort(
        order(
          like?.jobs.map((j) => j.id),
          (a, b) => a.createdAt.localeCompare(b.createdAt),
        ),
      ),
  };
}

/**
 * Lägger det som ändrats från `base` till `mine` ovanpå `theirs`. Används när någon ändrat något
 * medan planeringen eller synken pågick: båda ändringarna behålls, med synkens regler.
 */
export function rebaseState(base: AppState, mine: AppState, theirs: AppState): AppState {
  const before = toRows(base);
  const own = toRows(mine);
  if (stableJson(own) === stableJson(before)) return theirs;
  return fromRows(merge(baseOf(before), own, toRows(theirs), 'admin').rows, mine);
}
