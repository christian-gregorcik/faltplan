// Svensk tid till en absolut tidpunkt, oberoende av vilken tidszon enheten står i.
//
// Planen räknar i minuter efter midnatt svensk tid. En tekniker eller planerare på resa har kanske
// telefonen i en annan tidszon, och då blir `Date.setHours` fel tid hos Google.

import type { ISODate } from './types';

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Stockholm',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Hur många minuter Stockholm ligger före UTC vid tidpunkten `ms`. */
function offsetMinutes(ms: number): number {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((local - Math.floor(ms / 1000) * 1000) / 60000);
}

/** `date` kl `minutes` efter midnatt i svensk tid, som ISO-tid i UTC. */
export function stockholmISO(date: ISODate, minutes: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const asUTC = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  // Två varv, så att det blir rätt även nära övergången till och från sommartid.
  let t = asUTC - offsetMinutes(asUTC) * 60000;
  t = asUTC - offsetMinutes(t) * 60000;
  return new Date(t).toISOString();
}
