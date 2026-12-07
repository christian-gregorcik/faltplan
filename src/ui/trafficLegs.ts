// Googles restider med trafik för dagens färdiga rutter.
//
// Efter varje planering hämtas Googles restid för de sträckor teknikerna kör idag och som inte
// redan har hämtats. Ändrar det restiderna planeras dagen om, med Googles tider för just de
// sträckorna. Allt annat räknas med OpenStreetMap. Tiderna sparas på enheten till midnatt.

import { todayISO } from '../core/dates';
import { travel } from '../core/geo';
import { dayLegs, RoadLegsUnavailable, type DayLeg } from '../core/roadLegs';
import { pointKey, travelCache } from '../core/routing';
import type { AppState, ISODate } from '../core/types';

const KEY = 'faltplan:google-legs:v1';
/** Högst så många sträckor per anrop. Funktionen tar 60. */
const BATCH = 60;
/** En sträcka som skulle ha körts för så länge sedan är inte värd att fråga om. */
const PAST_MIN = 15;

let day = '';
/** Sträckor som redan har frågats om idag, så att en sträcka utan svar inte frågas om igen och igen. */
const asked = new Set<string>();
/** Dagen då servern sa att Google inte går att få. Då frågas inte mer den dagen. */
let stoppedOn = '';

const keyOf = (l: DayLeg) => `${pointKey(l.from)}|${pointKey(l.to)}`;

function startDay(today: ISODate) {
  if (day === today) return;
  day = today;
  asked.clear();
  travelCache.loadExact([]);
}

/** Läser in dagens sparade restider från Google. Gårdagens tas bort. */
export function loadTrafficLegs() {
  const today = todayISO();
  startDay(today);
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
      date: string;
      rows: [string, number, number][];
    } | null;
    if (raw?.date === today) travelCache.loadExact(raw.rows);
  } catch {
    /* hämtas på nytt */
  }
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ date: day, rows: travelCache.exactJSON() }));
  } catch {
    /* finns kvar i minnet */
  }
}

export type RoadLegFetcher = (
  legs: DayLeg[],
  date: ISODate,
) => Promise<({ min: number; km: number } | null)[]>;

/**
 * Hämtar Googles restider för dagens sträckor som saknas. Sant när någon restid ändrades så
 * mycket att dagen bör planeras om.
 */
export async function refreshTrafficLegs(
  state: AppState,
  fetch: RoadLegFetcher,
  nowMin: number,
): Promise<boolean> {
  const today = todayISO();
  startDay(today);
  if (stoppedOn === today) return false;
  const legs = dayLegs(state, today)
    .filter(
      (l) => l.depart >= nowMin - PAST_MIN && !travelCache.isExact(l.from, l.to) && !asked.has(keyOf(l)),
    )
    .slice(0, BATCH);
  if (!legs.length) return false;
  legs.forEach((l) => asked.add(keyOf(l)));
  let result: Awaited<ReturnType<RoadLegFetcher>>;
  try {
    result = await fetch(legs, today);
  } catch (e) {
    if (e instanceof RoadLegsUnavailable) stoppedOn = today;
    return false;
  }
  let changed = false;
  result.forEach((r, i) => {
    if (!r) return;
    const l = legs[i];
    const before = travel(l.from, l.to, state.settings).min;
    travelCache.setExact(l.from, l.to, r);
    if (Math.abs(travel(l.from, l.to, state.settings).min - before) >= 2) changed = true;
  });
  save();
  return changed;
}

/** För testerna. */
export function resetTrafficLegs() {
  day = '';
  stoppedOn = '';
  asked.clear();
  travelCache.loadExact([]);
}
