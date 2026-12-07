import { estimateMinutes } from './estimate';
import type { AppState, ID, ISODate, Job, Minutes } from './types';

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (date: ISODate, m: Minutes) =>
  `${date.replace(/-/g, '')}T${pad(Math.floor(m / 60))}${pad(m % 60)}00`;
const esc = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/[,;]/g, (c) => `\\${c}`);

/** Radbryter enligt RFC 5545: högst 75 byte per rad, utan att dela ett tecken (å, ä, ö är två byte). */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length ? 74 : 75; // fortsättningsrader börjar med ett mellanslag
    if (bytes + n > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

// Tidszonen beskrivs i filen så att den fungerar även i program som inte känner till Europe/Stockholm.
const VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Stockholm',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

function describe(job: Job, typeName: string): string {
  const lines = [
    `${typeName} – ${job.ref}`,
    `Kund: ${job.customer.name}${job.customer.phone ? `, ${job.customer.phone}` : ''}`,
    `Beräknad tid: ${estimateMinutes(job)} min`,
    ...job.tasks.map((t) => `• ${t.label}${t.unit ? ` (${t.qty} ${t.unit})` : ''}`),
  ];
  if (job.partner) lines.push(`Partner: ${job.partner}`);
  if (job.notes) lines.push(`Anteckning: ${job.notes}`);
  return lines.join('\n');
}

/**
 * iCalendar-fil för en tekniker (eller alla). Importeras i Google Kalender, Outlook och Apple.
 * UID är stabilt per jobb och del, så en ny import uppdaterar händelsen i stället för att dubblera den.
 */
export function toICS(
  state: Pick<AppState, 'jobs' | 'jobTypes' | 'techs' | 'settings'>,
  techId?: ID,
): string {
  const types = new Map(state.jobTypes.map((t) => [t.id, t]));
  const names = new Map(state.techs.map((t) => [t.id, t.name]));
  const now = new Date();
  const dtstamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Faltplan//Schemalaggning//SV',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    fold(
      `X-WR-CALNAME:${esc(techId ? `${state.settings.companyName} – ${names.get(techId)}` : state.settings.companyName)}`,
    ),
    'X-WR-TIMEZONE:Europe/Stockholm',
    ...VTIMEZONE,
  ];
  for (const job of state.jobs) {
    if (!job.assignment || job.status === 'avbokad') continue;
    const type = types.get(job.typeId);
    for (const v of job.assignment.visits) {
      if (techId && !v.techIds.includes(techId)) continue;
      const crew = v.techIds.map((id) => names.get(id) ?? id).join(' + ');
      const partTxt = v.parts > 1 ? ` (dag ${v.part + 1}/${v.parts})` : '';
      lines.push(
        'BEGIN:VEVENT',
        `UID:${job.id}-${v.part}@faltplan`,
        `DTSTAMP:${dtstamp}`,
        `DTSTART;TZID=Europe/Stockholm:${stamp(v.date, v.start)}`,
        `DTEND;TZID=Europe/Stockholm:${stamp(v.date, v.end)}`,
        fold(`SUMMARY:${esc(`${type?.short ?? 'Jobb'}: ${job.customer.name}${partTxt}`)}`),
        fold(`LOCATION:${esc(job.address.text)}`),
        fold(`DESCRIPTION:${esc(`${describe(job, type?.name ?? 'Jobb')}\nTekniker: ${crew}`)}`),
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** Länk som öppnar en färdig händelse i Google Kalender. */
export function googleCalendarUrl(
  job: Job,
  typeName: string,
  date: ISODate,
  start: Minutes,
  end: Minutes,
): string {
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${typeName}: ${job.customer.name}`,
    dates: `${stamp(date, start)}/${stamp(date, end)}`,
    ctz: 'Europe/Stockholm',
    location: job.address.text,
    details: describe(job, typeName),
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
