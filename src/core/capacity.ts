// Beläggning: hur mycket av teknikernas tid som är bokad, och var det finns tid över.
//
// Planeraren lägger jobben så tidigt det går. Ledig tid längre fram är därför normalt, och det är den
// tiden firman kan sälja: service, besök och jobb som kunden kan tänka sig att ta tidigare.

import { validSkills } from './catalog';
import { addDays } from './dates';
import { estimateMinutes, tasksFromType } from './estimate';
import { availableOn, buildRoutes } from './scheduler';
import type { AppState, ID, ISODate, Job, JobType, Minutes } from './types';

/** Kortare ledig tid än så räknas inte som en lucka att fylla. */
export const MIN_SLOT: Minutes = 90;

export interface DayLoad {
  date: ISODate;
  /** Teknikern jobbar den här dagen. */
  available: boolean;
  /** Arbetstid minus lunch. */
  capacity: Minutes;
  work: Minutes;
  travel: Minutes;
  /** Tid som inte går till arbete eller körning. */
  free: Minutes;
}

export interface TechLoad {
  techId: ID;
  days: DayLoad[];
  capacity: Minutes;
  work: Minutes;
  free: Minutes;
}

export interface FreeSlot {
  techId: ID;
  date: ISODate;
  free: Minutes;
  /** Jobbtyper teknikern får göra ensam och som ryms i tiden. */
  typeIds: string[];
  /** Jobb som ryms men har ett tidigaste datum senare. Kunden kanske kan ta det tidigare. */
  earlier: ID[];
}

export interface CapacityReport {
  days: ISODate[];
  techs: TechLoad[];
  total: { capacity: Minutes; work: Minutes; travel: Minutes; free: Minutes; utilization: number };
  /** Lediga tider de första dagarna, störst först per dag. */
  slots: FreeSlot[];
  /** Aktiva tekniker utan jobb första arbetsdagen efter idag. */
  idleNext: ID[];
  /** Jobb som väntar på en plats. */
  waiting: Job[];
}

const typeMinutes = (t: JobType) => estimateMinutes({ tasks: tasksFromType(t) });

/** Arbetsdagarna framåt: dagar då minst en aktiv tekniker jobbar. */
export function workdays(state: Pick<AppState, 'techs'>, from: ISODate, count: number): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from, i = 0; out.length < count && i < count * 3; d = addDays(d, 1), i++) {
    if (state.techs.some((t) => availableOn(t, d))) out.push(d);
  }
  return out;
}

/**
 * Beläggningen de närmaste `count` arbetsdagarna, från och med `from`.
 * Lediga tider räknas för de första `slotDays` dagarna, där de går att fylla.
 */
export function capacityReport(state: AppState, from: ISODate, count = 10, slotDays = 5): CapacityReport {
  const days = workdays(state, from, count);
  const techs = state.techs.filter((t) => t.active);
  const routes = new Map(days.map((d) => [d, buildRoutes(state, d)]));

  const loads: TechLoad[] = techs.map((tech) => {
    const list = days.map((date): DayLoad => {
      const available = availableOn(tech, date);
      const capacity = available ? tech.workEnd - tech.workStart - state.settings.lunchMin : 0;
      const route = routes.get(date)!.find((r) => r.techId === tech.id);
      const work = route?.work ?? 0;
      const travel = route?.stops.length ? route.travel : 0;
      return { date, available, capacity, work, travel, free: Math.max(0, capacity - work - travel) };
    });
    const sum = (k: 'capacity' | 'work' | 'free') => list.reduce((s, d) => s + d[k], 0);
    return { techId: tech.id, days: list, capacity: sum('capacity'), work: sum('work'), free: sum('free') };
  });

  const total = loads.reduce(
    (t, l) => ({
      capacity: t.capacity + l.capacity,
      work: t.work + l.work,
      travel: t.travel + l.days.reduce((s, d) => s + d.travel, 0),
      free: t.free + l.free,
    }),
    { capacity: 0, work: 0, travel: 0, free: 0 },
  );

  const open = state.jobs.filter((j) => j.status === 'ny' || j.status === 'planerad');
  const slots: FreeSlot[] = [];
  for (const date of days.slice(0, slotDays)) {
    for (const load of loads) {
      const day = load.days.find((d) => d.date === date)!;
      if (!day.available || day.free < MIN_SLOT) continue;
      const tech = techs.find((t) => t.id === load.techId)!;
      const skills = validSkills(tech, date);
      const able = (type: JobType | undefined) =>
        !!type && type.crew === 1 && type.skills.every((s) => skills.includes(s));
      const types = state.jobTypes.filter((t) => able(t) && typeMinutes(t) <= day.free);
      const earlier = open
        .filter((j) => {
          const type = state.jobTypes.find((t) => t.id === j.typeId);
          return (
            j.crew === 1 && !!j.earliest && j.earliest > date && able(type) && estimateMinutes(j) <= day.free
          );
        })
        .map((j) => j.id);
      slots.push({ techId: tech.id, date, free: day.free, typeIds: types.map((t) => t.id), earlier });
    }
  }
  slots.sort((a, b) => a.date.localeCompare(b.date) || b.free - a.free);

  const next = days.find((d) => d > from);
  const idleNext = next
    ? loads
        .filter((l) => {
          const d = l.days.find((x) => x.date === next)!;
          return d.available && d.work === 0;
        })
        .map((l) => l.techId)
    : [];

  return {
    days,
    techs: loads,
    total: { ...total, utilization: total.capacity ? total.work / total.capacity : 0 },
    slots,
    idleNext,
    waiting: state.jobs.filter((j) => j.status === 'ny' && !j.assignment),
  };
}
