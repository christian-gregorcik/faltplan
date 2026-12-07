// Sträckorna som teknikerna faktiskt kör en dag, i den ordning de körs.
//
// Planeringen räknar med OpenStreetMap för alla tänkbara sträckor. När planen är klar hämtas
// Googles restid med trafik bara för de här sträckorna: hemifrån eller från kontoret till första
// jobbet, mellan jobben, och hem igen. Det är några få per tekniker och dag, så det ryms i Googles
// gratiskvot. Se supabase/functions/road-legs.

import { pointKey } from './routing';
import { startOf } from './scheduler/timing';
import type { AppState, ISODate, LatLng, Minutes } from './types';

/** Googles restider går inte att få just nu (inte uppsatt, eller gratistaket är nått). */
export class RoadLegsUnavailable extends Error {}

export interface DayLeg {
  from: LatLng;
  to: LatLng;
  /** När sträckan börjar köras, i minuter efter midnatt. */
  depart: Minutes;
}

/** Dagens sträckor för alla aktiva tekniker, utan dubbletter. Sträckor utan position hoppas över. */
export function dayLegs(state: AppState, date: ISODate): DayLeg[] {
  const out = new Map<string, DayLeg>();
  const add = (from: LatLng | undefined, to: LatLng | undefined, depart: Minutes) => {
    if (!from || !to || pointKey(from) === pointKey(to)) return;
    const k = `${pointKey(from)}|${pointKey(to)}`;
    if (!out.has(k)) out.set(k, { from, to, depart: Math.max(0, Math.round(depart)) });
  };
  for (const tech of state.techs) {
    if (!tech.active) continue;
    const stops = state.jobs
      .filter((j) => j.status !== 'avbokad' && j.address.pos)
      .flatMap((j) =>
        (j.assignment?.visits ?? [])
          .filter((v) => v.date === date && v.techIds.includes(tech.id))
          .map((v) => ({ pos: j.address.pos!, start: v.start, end: v.end, before: v.travelBefore })),
      )
      .sort((a, b) => a.start - b.start);
    if (!stops.length) continue;
    const home = startOf(tech, state.settings).pos;
    add(home, stops[0].pos, stops[0].start - stops[0].before);
    for (let i = 1; i < stops.length; i++) add(stops[i - 1].pos, stops[i].pos, stops[i - 1].end);
    const last = stops[stops.length - 1];
    add(last.pos, home, last.end);
  }
  return [...out.values()];
}
