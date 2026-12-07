// Tidsättning av rutter: när teknikern åker, kommer fram, börjar, äter lunch och är hemma.
// Planeraren anropar detta tusentals gånger per körning, så funktionerna är rena och snabba.

import { holidayName, weekday } from '../dates';
import { travelBetween } from '../geo';
import type { Address, ID, ISODate, Minutes, Settings, Technician } from '../types';
import { TRAVEL_ALLOWANCE } from './costs';
import type { Route, TimedRoute, TimedStop } from './types';

/**
 * Kontoret teknikern utgår från, eller undefined om hen åker hemifrån. Ett kontor som har tagits
 * bort ger huvudkontoret.
 */
export function officeOf(tech: Technician, settings: Settings): Address | undefined {
  if (!tech.fromBase) return undefined;
  const office = tech.officeId ? settings.offices?.find((o) => o.id === tech.officeId) : undefined;
  return office?.address ?? settings.base ?? settings.offices?.[0]?.address;
}

/** Var teknikerns dag börjar och slutar: ett av firmans kontor eller hemma. */
export function startOf(tech: Technician, settings: Settings): Address {
  return officeOf(tech, settings) ?? tech.home;
}

/** Jobbar teknikern den här dagen? Helgdagar, lediga veckodagar och frånvaro räknas bort. */
export function availableOn(tech: Technician, date: ISODate): boolean {
  return (
    tech.active &&
    tech.workDays.includes(weekday(date)) &&
    !holidayName(date) &&
    !tech.absences.includes(date)
  );
}

/** Hur mycket arbete på plats som ryms en dag: arbetstid minus lunch och en timme för resor. */
export function dayCapacity(tech: Technician, settings: Settings): Minutes {
  return tech.workEnd - tech.workStart - settings.lunchMin - TRAVEL_ALLOWANCE;
}

/**
 * Räknar fram tiderna för en teknikers dag.
 *
 * `syncStart` innehåller starttider som måste hållas för besök med två tekniker,
 * så att båda börjar samtidigt (se `timeDay`).
 */
export function timeRoute(
  route: Route,
  tech: Technician,
  settings: Settings,
  syncStart?: Map<string, Minutes>,
): TimedRoute {
  const { lunchStart, lunchMin } = settings;
  const stops: TimedStop[] = [];
  let clock = tech.workStart;
  const start = startOf(tech, settings);
  let position = start;
  let hadLunch = false;
  let violation = 0;
  let travel = 0;
  let km = 0;
  let work = 0;

  const lunchAfterPrevious = () => {
    hadLunch = true;
    if (stops.length) stops[stops.length - 1].lunch = 'efter';
  };

  for (const stop of route.stops) {
    // Är det lunchdags när teknikern ska åka vidare tas lunchen först.
    if (!hadLunch && clock >= lunchStart) {
      clock += lunchMin;
      lunchAfterPrevious();
    }

    const leg = travelBetween(position, stop.address, settings);
    let arrive = clock + leg.min;
    const start = Math.max(arrive, stop.windowFrom ?? 0, stop.minStart ?? 0, syncStart?.get(stop.key) ?? 0);

    if (!stops.length) {
      // Första besöket: åk hemifrån så att teknikern är framme när jobbet börjar, i stället för att vänta på plats.
      arrive = start;
      clock = start - leg.min;
    } else if (!hadLunch && start - arrive >= lunchMin && start >= lunchStart) {
      // Väntetiden på plats räcker till lunch.
      lunchAfterPrevious();
    }

    let end = start + stop.duration;
    let lunch: TimedStop['lunch'];
    if (!hadLunch && start < lunchStart + 60 && end > lunchStart) {
      // Besöket pågår över lunch: lunchen tas på plats och besöket blir längre.
      end += lunchMin;
      hadLunch = true;
      lunch = 'under';
    }

    const lateBy = Math.max(
      0,
      stop.windowTo != null ? start - stop.windowTo : 0,
      stop.maxStart != null ? start - stop.maxStart : 0,
    );
    violation += lateBy;

    stops.push({
      stop,
      travel: leg.min,
      km: leg.km,
      estimated: !!leg.est,
      ...(leg.traffic ? { traffic: true } : {}),
      arrive,
      start,
      end,
      lunch,
      late: lateBy > 0,
    });
    travel += leg.min;
    km += leg.km;
    work += stop.duration;
    clock = end;
    position = stop.address;
  }

  const home = stops.length ? travelBetween(position, start, settings) : { min: 0, km: 0, est: false };
  travel += home.min;
  km += home.km;
  const backHome = stops.length ? clock + home.min : tech.workStart;
  violation += Math.max(0, backHome - (tech.workEnd + settings.overtimeMin));

  return {
    techId: route.techId,
    date: route.date,
    stops,
    leave: stops.length ? stops[0].arrive - stops[0].travel : tech.workStart,
    backHome,
    homeTravel: home.min,
    homeKm: home.km,
    homeEstimated: !!home.est,
    travel,
    km: Math.round(km * 10) / 10,
    work,
    violation,
    overtime: Math.max(0, backHome - tech.workEnd),
  };
}

export interface TimedDay {
  routes: TimedRoute[];
  /** Summan av alla överträdelser i minuter. */
  violation: Minutes;
  travel: Minutes;
  km: number;
}

/**
 * Tidsätter alla rutter en dag.
 *
 * Ett besök med två tekniker måste börja samtidigt hos båda. Därför tidsätts rutterna,
 * den senaste starttiden för varje sådant besök sparas, och rutterna tidsätts igen,
 * tills inget ändras. Starttider kan bara flyttas senare, så det tar slut efter några varv.
 */
export function timeDay(routes: Route[], techs: Map<ID, Technician>, settings: Settings): TimedDay {
  const syncStart = new Map<string, Minutes>();
  let timed: TimedRoute[] = [];
  let unsynced = 0;

  for (let round = 0; round < 20; round++) {
    timed = routes.map((r) => timeRoute(r, techs.get(r.techId)!, settings, syncStart));

    const startsByKey = new Map<string, Minutes[]>();
    for (const route of timed)
      for (const ts of route.stops)
        if (ts.stop.crew.length > 1)
          startsByKey.set(ts.stop.key, [...(startsByKey.get(ts.stop.key) ?? []), ts.start]);

    let changed = false;
    unsynced = 0;
    for (const [key, starts] of startsByKey) {
      const latest = Math.max(...starts);
      const earliest = Math.min(...starts);
      if (latest === earliest) continue;
      unsynced += latest - earliest;
      if ((syncStart.get(key) ?? -1) < latest) {
        syncStart.set(key, latest);
        changed = true;
      }
    }
    if (!changed) break;
  }

  let violation = unsynced;
  let travel = 0;
  let km = 0;
  for (const route of timed) {
    violation += route.violation;
    travel += route.travel;
    km += route.km;
  }
  return { routes: timed, violation, travel, km };
}
