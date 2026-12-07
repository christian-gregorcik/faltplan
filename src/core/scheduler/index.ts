// Planeringsmotorn.
//
// Problemet är ruttplanering med tidsfönster (VRPTW) plus branschens egna krav:
// behörigheter, jobb för två tekniker som måste börja samtidigt, jobb över flera dagar,
// lunch, arbetstider, helgdagar, frånvaro och tider som kunden redan har fått.
//
// Flödet i planAll:
//  1. Fasta jobb läggs in först: handflyttade, påbörjade och de som ligger inom frysperioden.
//  2. Jobb som redan hade en dag läggs tillbaka hos samma lag samma dag, om det går.
//  3. Övriga jobb läggs in ett i taget där de kostar minst (billigaste insättning). Ett brådskande
//     nytt jobb får knuffa undan ett jobb som kan vänta. Att flytta ett jobb som redan hade en
//     dag kostar extra, så att planen inte hoppar runt när något nytt kommer in.
//  4. Planen förbättras: 2-opt inom varje rutt och omflyttning av hela jobb, tills inget blir bättre.
//
// För 10–20 tekniker och ett hundratal jobb tar det några tiondels sekunder.

import { addDays } from '../dates';
import { estimateMinutes } from '../estimate';
import type { AppState, ID, ISODate, Job, Settings, Technician, Visit } from '../types';
import { PINNED_SLACK, URGENT_DEADLINE_DAYS } from './costs';
import { Planner, visitDuration, type FixedKind } from './planner';
import { availableOn, dayCapacity, timeDay } from './timing';
import type { PlanOptions, PlanResult, Route, Stop, TimedRoute } from './types';

export { availableOn, dayCapacity, startOf, timeDay, timeRoute } from './timing';
export type { PlanOptions, PlanResult, Stop, TimedRoute, TimedStop, Unplanned } from './types';

/** Planerar alla jobb som får flyttas. Ändrar inte indata. */
export function planAll(
  state: Pick<AppState, 'techs' | 'jobTypes' | 'settings' | 'jobs'>,
  options: PlanOptions,
): PlanResult {
  const startedAt = performance.now();
  const planner = new Planner(state, options);
  const movable: Job[] = [];

  for (const job of state.jobs) {
    if (job.status === 'avbokad') continue;
    if (isStale(job, options.from)) {
      // Jobbet gjordes inte på sin dag. Det planeras om framåt, även om det var låst.
      movable.push(job);
      continue;
    }
    const fixed = fixedKind(job, options.from, state.settings);
    if (fixed === 'handflyttad') {
      planner.placeFixed(job, pinnedVisits(job, planner.techs, state.settings), fixed);
    } else if (fixed && job.assignment) {
      const upcoming = job.assignment.visits.filter((v) => v.date >= options.from);
      if (upcoming.length) planner.placeFixed(job, upcoming, fixed);
    } else if (job.status !== 'klar') {
      movable.push(job);
    }
  }

  // Jobb som redan har en dag läggs först tillbaka där de låg. Annars kan ett stort nytt jobb
  // knuffa undan tio andra som kunderna redan har fått tider för.
  const hadDay = (job: Job) =>
    job.status === 'planerad' && !!job.assignment?.visits.some((v) => v.date >= options.from);
  const firstVisit = (job: Job) => {
    const v = job.assignment!.visits.find((x) => x.date >= options.from)!;
    return `${v.date} ${String(v.start).padStart(4, '0')}`;
  };
  const kept = new Set<ID>();
  for (const job of movable.filter(hadDay).sort((a, b) => firstVisit(a).localeCompare(firstVisit(b)))) {
    if (planner.keep(job)) kept.add(job.id);
  }

  // Sedan nya jobb, och de som inte längre fick plats på sin gamla dag. Ett nytt brådskande jobb som
  // hamnar sent får knuffa undan ett jobb som kan vänta.
  const soon = addDays(options.from, URGENT_DEADLINE_DAYS);
  for (const job of movable.filter((j) => !kept.has(j.id)).sort(byPlanningOrder)) {
    planner.plan(job);
    const urgent = job.priority === 1 || (job.deadline != null && job.deadline <= soon);
    if (urgent && !hadDay(job)) planner.bump(job);
  }

  for (let round = 0; round < (options.rounds ?? 2); round++) {
    planner.twoOpt();
    planner.relocate(movable);
  }
  planner.twoOpt();

  return planner.result(startedAt);
}

/** Akut först, sedan närmast sista datum, sedan störst (svårast att få plats), sedan äldst. */
function byPlanningOrder(a: Job, b: Job): number {
  return (
    a.priority - b.priority ||
    (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
    estimateMinutes(b) * b.crew - estimateMinutes(a) * a.crew ||
    (a.earliest ?? '').localeCompare(b.earliest ?? '') ||
    a.createdAt.localeCompare(b.createdAt)
  );
}

/** Jobbet skulle ha gjorts före `from` men påbörjades aldrig. */
export function isStale(job: Job, from: ISODate): boolean {
  if (job.status !== 'ny' && job.status !== 'planerad') return false;
  if (job.pin) return job.pin.date < from;
  const visits = job.assignment?.visits;
  return !!visits?.length && visits.every((v) => v.date < from);
}

/** Varför jobbet ska ligga kvar där det är, eller null om planeraren får flytta det. */
export function fixedKind(job: Job, from: ISODate, settings: Settings): FixedKind | null {
  if (job.locked && job.pin) return 'handflyttad';
  if (job.status === 'pagar' || job.status === 'klar') return 'påbörjad';
  if (job.locked && job.assignment) return 'påbörjad';
  const first = job.assignment?.visits[0];
  const frozenUntil = addDays(from, settings.freezeDays);
  if (first && first.date >= from && first.date < frozenUntil) return 'lovad';
  return null;
}

/** Besöken för ett handflyttat jobb. Ett flerdagarsjobb fortsätter lagets följande arbetsdagar. */
function pinnedVisits(job: Job, techs: Map<ID, Technician>, settings: Settings): Visit[] {
  const pin = job.pin!;
  const minutes = estimateMinutes(job);
  const capacity = Math.min(
    ...pin.techIds.map((id) => (techs.has(id) ? dayCapacity(techs.get(id)!, settings) : 480)),
  );
  const parts = Math.max(1, Math.ceil(minutes / Math.max(60, capacity)));
  const perDay = Math.ceil(minutes / parts / 5) * 5;
  const crewWorks = (date: ISODate) =>
    pin.techIds.every((id) => techs.has(id) && availableOn(techs.get(id)!, date));

  const visits: Visit[] = [];
  let date = pin.date;
  for (let part = 0; part < parts; part++) {
    // Nästa dag då hela laget jobbar. Högst 60 dagar fram, så att en inaktiv tekniker inte låser planeringen.
    for (let guard = 0; part > 0 && guard < 60 && !crewWorks(date); guard++) date = addDays(date, 1);
    const start = part === 0 ? pin.start : (techs.get(pin.techIds[0])?.workStart ?? 420);
    visits.push({
      techIds: pin.techIds,
      date,
      start,
      end: start + perDay,
      dur: parts > 1 ? perDay : minutes,
      travelBefore: 0,
      kmBefore: 0,
      part,
      parts,
    });
    date = addDays(date, 1);
  }
  return visits;
}

/** Tidsätter det som redan är planerat en viss dag. Används av allt som visar schemat. */
export function buildRoutes(
  state: Pick<AppState, 'techs' | 'jobs' | 'settings'>,
  date: ISODate,
): TimedRoute[] {
  const techs = new Map(state.techs.map((t) => [t.id, t]));
  const routes = new Map<ID, Route>();

  for (const job of state.jobs) {
    if (job.status === 'avbokad' || !job.assignment) continue;
    for (const visit of job.assignment.visits) {
      if (visit.date !== date) continue;
      const stop: Stop = {
        key: `${job.id}#${visit.part}`,
        jobId: job.id,
        part: visit.part,
        parts: visit.parts,
        duration: visitDuration(job, visit),
        address: job.address,
        minStart: visit.start,
        windowTo: job.window?.to,
        // En handflyttad tid som inte gick att hålla visas som sen.
        maxStart: job.locked && job.pin && visit.part === 0 ? job.pin.start + PINNED_SLACK : undefined,
        crew: visit.techIds,
        fixed: true,
      };
      for (const id of visit.techIds) {
        if (!techs.has(id)) continue;
        const route = routes.get(id) ?? { techId: id, date, stops: [] };
        route.stops.push(stop);
        routes.set(id, route);
      }
    }
  }

  const list = [...routes.values()];
  for (const route of list) route.stops.sort((a, b) => (a.minStart ?? 0) - (b.minStart ?? 0));
  return timeDay(list, techs, state.settings).routes;
}
