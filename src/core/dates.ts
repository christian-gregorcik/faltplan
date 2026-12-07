import type { ISODate, Minutes } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

export function toISO(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromISO(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

export function todayISO(now: Date = new Date()): ISODate {
  return toISO(now);
}

export function addDays(s: ISODate, n: number): ISODate {
  const d = fromISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((fromISO(b).getTime() - fromISO(a).getTime()) / 86400000);
}

/** 1 = måndag ... 7 = söndag */
const weekdays = new Map<ISODate, number>();

/** Veckodag 1–7, måndag först. Sparas per datum, eftersom planeraren frågar ofta. */
export function weekday(s: ISODate): number {
  let w = weekdays.get(s);
  if (w === undefined) {
    const d = fromISO(s).getDay();
    w = d === 0 ? 7 : d;
    weekdays.set(s, w);
  }
  return w;
}

export function fmtTime(m: Minutes): string {
  const h = Math.floor(m / 60);
  const mm = Math.round(m - h * 60);
  return `${pad(h)}:${pad(mm)}`;
}

export function parseTime(s: string): Minutes | undefined {
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(s.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return undefined;
  return h * 60 + mm;
}

export function fmtDuration(m: Minutes): string {
  const h = Math.floor(m / 60);
  const mm = Math.round(m % 60);
  if (h === 0) return `${mm} min`;
  if (mm === 0) return `${h} h`;
  return `${h} h ${mm} min`;
}

const DAYS = ['mån', 'tis', 'ons', 'tors', 'fre', 'lör', 'sön'];
const MONTHS = ['jan', 'feb', 'mars', 'april', 'maj', 'juni', 'juli', 'aug', 'sep', 'okt', 'nov', 'dec'];

export function fmtDate(s: ISODate, today?: ISODate): string {
  if (today) {
    const d = diffDays(today, s);
    if (d === 0) return 'Idag';
    if (d === 1) return 'Imorgon';
    if (d === -1) return 'Igår';
  }
  const dt = fromISO(s);
  return `${DAYS[weekday(s) - 1]} ${dt.getDate()} ${MONTHS[dt.getMonth()]}`;
}

/** En tidpunkt för människor: "idag 14:05", "imorgon 08:00" eller "lör 6 dec 21:56". */
export function fmtWhen(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${fmtDate(toISO(d), toISO(now)).toLowerCase()} ${time}`;
}

export function dayName(s: ISODate): string {
  return DAYS[weekday(s) - 1];
}

/** Påskdagen enligt den gregorianska algoritmen (Meeus). */
function easter(y: number): Date {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day, 12);
}

const holidayCache = new Map<number, Map<ISODate, string>>();

/** Svenska helgdagar plus de aftnar då de flesta installationsfirmor är stängda. */
export function holidays(y: number): Map<ISODate, string> {
  const hit = holidayCache.get(y);
  if (hit) return hit;
  const map = new Map<ISODate, string>();
  const set = (m: number, d: number, name: string) => map.set(`${y}-${pad(m)}-${pad(d)}`, name);
  set(1, 1, 'Nyårsdagen');
  set(1, 6, 'Trettondedag jul');
  set(5, 1, 'Första maj');
  set(6, 6, 'Nationaldagen');
  set(12, 24, 'Julafton');
  set(12, 25, 'Juldagen');
  set(12, 26, 'Annandag jul');
  set(12, 31, 'Nyårsafton');
  const e = toISO(easter(y));
  map.set(addDays(e, -2), 'Långfredagen');
  map.set(addDays(e, 1), 'Annandag påsk');
  map.set(addDays(e, 39), 'Kristi himmelsfärd');
  // Midsommarafton: fredagen mellan 19 och 25 juni.
  for (let d = 19; d <= 25; d++) {
    const s = `${y}-06-${pad(d)}`;
    if (weekday(s) === 5) map.set(s, 'Midsommarafton');
  }
  holidayCache.set(y, map);
  return map;
}

export function holidayName(s: ISODate): string | undefined {
  return holidays(Number(s.slice(0, 4))).get(s);
}
