import {
  DEFAULT_JOB_TYPES,
  DEFAULT_SETTINGS,
  defaultTechs,
  demoTechs,
  skillLabel,
  validSkills,
} from './catalog';
import { addDays, fmtDate, fmtTime, holidayName, todayISO, weekday } from './dates';
import { estimateMinutes, tasksFromType } from './estimate';
import { withPosition } from './geo';
import { loadRoadData } from './roaddata';
import { applyPlan } from './plan';
import { buildRoutes, type PlanOptions } from './scheduler';
import type { AppState, ISODate, Job, JobType, Priority, Technician } from './types';

// Inbyggd vägdata (demo-adresser och orter runt Stockholm) laddas en gång.
loadRoadData();

export { applyPlan };

export const uid = () =>
  globalThis.crypto && 'randomUUID' in globalThis.crypto
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export interface NewJobInput {
  typeId: string;
  customerName: string;
  phone?: string;
  email?: string;
  address: string;
  qty?: Record<string, number>;
  priority?: Priority;
  earliest?: string;
  deadline?: string;
  window?: { from: number; to: number };
  partner?: string;
  notes?: string;
  manualMinutes?: number;
  crew?: 1 | 2;
}

export function createJob(state: AppState, input: NewJobInput): { job: Job; seq: number } {
  const type = state.jobTypes.find((t) => t.id === input.typeId) ?? state.jobTypes[0];
  const seq = state.seq + 1;
  const job: Job = {
    id: uid(),
    ref: `J-${1000 + seq}`,
    typeId: type.id,
    customer: {
      name: input.customerName.trim(),
      phone: input.phone?.trim() || undefined,
      email: input.email?.trim() || undefined,
    },
    address: withPosition(input.address.trim()),
    tasks: tasksFromType(type, input.qty),
    manualMinutes: input.manualMinutes,
    crew: input.crew ?? type.crew,
    priority: input.priority ?? 2,
    earliest: input.earliest || undefined,
    deadline: input.deadline || undefined,
    window: input.window,
    partner: input.partner?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    status: 'ny',
    checklist: {},
    log: [{ at: new Date().toISOString(), text: 'Jobbet skapades' }],
    createdAt: new Date().toISOString(),
  };
  return { job, seq };
}

export function emptyState(): AppState {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    techs: defaultTechs(),
    jobTypes: structuredClone(DEFAULT_JOB_TYPES) as JobType[],
    jobs: [],
    partners: ['Egen försäljning', 'SolPartner Norden', 'EnergiHuset', 'Villaelektriker Syd'],
    seq: 0,
  };
}

const FIRST = [
  'Anna',
  'Lars',
  'Karin',
  'Mikael',
  'Eva',
  'Peter',
  'Maria',
  'Jan',
  'Lena',
  'Thomas',
  'Sofia',
  'Ali',
];
const LAST = [
  'Lindberg',
  'Ekström',
  'Holm',
  'Sandberg',
  'Nyberg',
  'Forsberg',
  'Wallin',
  'Hedlund',
  'Lund',
  'Berg',
];
const EXTRA_JOBS = 150;
const EXTRA_TYPES = [
  'laddbox',
  'batteri',
  'service',
  'besok',
  'sol',
  'laddbox',
  'central',
  'service',
  'vp',
  'besok',
];

/**
 * Firman utan jobb och tekniker, till exempel för att börja om. Namnet, inställningarna och
 * jobbtyperna står kvar: de hör till firman, inte till det som ska tömmas.
 */
export function clearedState(current: AppState): AppState {
  return { ...current, techs: [], jobs: [], partners: [], seq: 0 };
}

/** Exempeldata att prova med, men med firmans eget namn kvar. */
export function sampleState(current: AppState, today = todayISO()): AppState {
  const demo = demoState(today);
  return { ...demo, settings: { ...demo.settings, companyName: current.settings.companyName } };
}

/**
 * Exempeldata: en firma med 14 tekniker och elektriker och ett lager i Sundbyberg som utgångspunkt.
 * 26 handplockade jobb och 150 till på samma gator: första veckan nästan full, den andra halvfull, som
 * hos en firma där kunderna bokar ett par veckor fram.
 */
export function demoState(today = todayISO()): AppState {
  let s: AppState = {
    ...emptyState(),
    techs: demoTechs(),
    settings: { ...DEFAULT_SETTINGS, base: withPosition('Ursviksvägen 2, Sundbyberg') },
  };
  const rows: [string, string, string, Partial<NewJobInput>?][] = [
    [
      'sol',
      'Familjen Lindqvist',
      'Björkvägen 12, Täby',
      { qty: { fasten: 18, panel: 18 }, partner: 'SolPartner Norden' },
    ],
    [
      'sol',
      'Karin Holm',
      'Nykrogsvägen 3, Vallentuna',
      { qty: { fasten: 24, panel: 24 }, partner: 'SolPartner Norden', earliest: addDays(today, 3) },
    ],
    [
      'sol',
      'Brf Tureberg',
      'Turebergsvägen 1, Sollentuna',
      {
        qty: { fasten: 40, panel: 40 },
        partner: 'EnergiHuset',
        notes: 'Flerbostadshus, två dagar. Lift bokad.',
      },
    ],
    ['sol', 'Per Andersson', 'Söravägen 8, Åkersberga', { qty: { fasten: 14, panel: 14 } }],
    ['batteri', 'Anna Berg', 'Lönnvägen 5, Huddinge', { partner: 'SolPartner Norden' }],
    ['batteri', 'Mohammed Ali', 'Bollmoravägen 22, Tyresö', { window: { from: 8 * 60, to: 10 * 60 } }],
    ['batteri', 'Eva Sjöberg', 'Vattenverksvägen 9, Nacka', {}],
    ['batteri', 'Johan Ek', 'Forskargatan 4, Södertälje', { deadline: addDays(today, 5) }],
    ['laddbox', 'Lisa Nyström', 'Råsundavägen 7, Solna', { qty: { kabel: 12 } }],
    ['laddbox', 'Ali Hassan', 'Mjölnarvägen 2, Järfälla', { qty: { kabel: 30 } }],
    ['laddbox', 'Maria Lund', 'Bergslagsvägen 14, Bromma', { window: { from: 13 * 60, to: 15 * 60 } }],
    ['laddbox', 'Erik Johansson', 'Landsvägen 1, Sundbyberg', {}],
    ['laddbox', 'Sofia Karlsson', 'Ängsvägen 30, Upplands Väsby', { partner: 'EnergiHuset' }],
    [
      'service',
      'Gustav Wikström',
      'Ringvägen 11, Stockholm',
      { priority: 1, notes: 'Växelriktaren larmar. Kunden hemma hela dagen.' },
    ],
    ['service', 'Helena Strand', 'Stockholmsvägen 6, Lidingö', {}],
    ['service', 'Brf Farstaborg', 'Farstavägen 2, Farsta', { priority: 1 }],
    ['service', 'Nils Persson', 'Enebybergsvägen 3, Danderyd', { priority: 3 }],
    ['besok', 'Camilla Öberg', 'Ekerövägen 9, Ekerö', {}],
    ['besok', 'Tomas Fredriksson', 'Hammarvägen 5, Haninge', { window: { from: 15 * 60, to: 16 * 60 } }],
    ['besok', 'Linnea Ahl', 'Vällingbyvägen 18, Vällingby', {}],
    ['besok', 'Oskar Berglund', 'Stora gatan 2, Sigtuna', { partner: 'SolPartner Norden' }],
    ['central', 'Ingrid Nord', 'Hägerstensvägen 10, Hägersten', { qty: { grupp: 14 } }],
    ['central', 'Fredrik Moberg', 'Sjövägen 4, Saltsjöbaden', {}],
    ['vp', 'Familjen Rask', 'Lindvägen 7, Vallentuna', {}],
    ['vp', 'Jenny Ström', 'Storvretsvägen 15, Tumba', { earliest: addDays(today, 6) }],
    [
      'ovrigt',
      'Solkraft lager',
      'Ursviksvägen 2, Sundbyberg',
      { manualMinutes: 90, priority: 3, notes: 'Inventering av lagret.' },
    ],
  ];
  // Fler jobb på samma gator men andra nummer, med vägdata för restiderna. Samma varje gång.
  const streets = rows.map((r) => r[2]).filter((a) => !a.startsWith('Ursviksvägen'));
  for (let i = 0; i < EXTRA_JOBS; i++) {
    const typeId = EXTRA_TYPES[i % EXTRA_TYPES.length];
    const street = streets[(i * 7) % streets.length].replace(/\s\d+,/, ` ${2 + ((i * 11) % 60)},`);
    rows.push([
      typeId,
      `${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`,
      street,
      {
        qty:
          typeId === 'sol'
            ? { fasten: 12 + (i % 14), panel: 12 + (i % 14) }
            : typeId === 'laddbox'
              ? { kabel: 5 + (i % 25) }
              : undefined,
        priority: i % 17 === 0 ? 1 : i % 9 === 0 ? 3 : 2,
        // Var tredje kund vill ha jobbet en bit fram, så att även andra veckan får jobb.
        earliest: i % 3 === 0 ? addDays(today, 4 + (i % 11)) : undefined,
      },
    ]);
  }
  for (const [typeId, name, address, extra] of rows) {
    const { job, seq } = createJob(s, {
      typeId,
      customerName: name,
      address,
      phone: `070-${String(100 + s.seq * 37).slice(-3)} ${String(10 + ((s.seq * 13) % 89)).padStart(2, '0')} ${String(10 + ((s.seq * 29) % 89)).padStart(2, '0')}`,
      ...extra,
    });
    s = { ...s, jobs: [...s.jobs, job], seq };
  }
  return applyPlan(s, { from: today }).state;
}

export type PinCheck = { ok: true } | { ok: false; reason: string };

const WEEKDAY_PLURAL = ['måndagar', 'tisdagar', 'onsdagar', 'torsdagar', 'fredagar', 'lördagar', 'söndagar'];

/**
 * Det som gör att teknikerna inte kan ta jobbet den dagen, oavsett tid: dagen har varit, någon är
 * ledig, inte aktiv, eller saknar behörighet. Planeraren väljer aldrig sådana dagar själv, men en
 * handflytt måste stoppas här.
 */
function pinBlocker(state: AppState, job: Job, pin: NonNullable<Job['pin']>, today: ISODate): string | null {
  if (pin.date < today) return 'Den dagen har redan varit.';
  const techs = pin.techIds.map((id) => state.techs.find((t) => t.id === id));
  if (techs.some((t) => !t)) return 'Teknikern finns inte längre.';
  const crew = techs as Technician[];
  const holiday = holidayName(pin.date);
  if (holiday) return `${fmtDate(pin.date)} är ${holiday.toLowerCase()}. Ingen arbetar då.`;
  for (const t of crew) {
    if (!t.active) return `${t.name} är inte aktiv.`;
    if (!t.workDays.includes(weekday(pin.date)))
      return `${t.name} jobbar inte på ${WEEKDAY_PLURAL[weekday(pin.date) - 1]}. Lägg till dagen som arbetsdag under Inställningar om ni ska jobba då.`;
    if (t.absences.includes(pin.date)) return `${t.name} är ledig ${fmtDate(pin.date).toLowerCase()}.`;
    if (pin.start < t.workStart) return `${t.name} börjar sin dag kl ${fmtTime(t.workStart)}.`;
  }
  const type = state.jobTypes.find((y) => y.id === job.typeId);
  const has = new Set(crew.flatMap((t) => validSkills(t, pin.date)));
  const missing = (type?.skills ?? []).filter((sk) => !has.has(sk));
  if (missing.length)
    return `${crew.map((t) => t.name).join(' och ')} saknar behörighet för ${missing.map(skillLabel).join(', ').toLowerCase()}.`;
  return null;
}

/**
 * Provar att låsa ett jobb till en viss tid och tekniker innan det görs på riktigt.
 * Nekar om dagen inte går (se pinBlocker), om tiden inte går att hålla (krock med ett låst, lovat
 * eller påbörjat jobb) eller om någons dag blir längre än arbetstid plus tillåten övertid.
 */
export function checkPin(
  state: AppState,
  jobId: string,
  pin: NonNullable<Job['pin']>,
  opts: PlanOptions,
): PinCheck {
  const job0 = state.jobs.find((j) => j.id === jobId);
  if (!job0) return { ok: false, reason: 'Jobbet finns inte.' };
  const blocked = pinBlocker(state, job0, pin, opts.from);
  if (blocked) return { ok: false, reason: blocked };
  const next: AppState = {
    ...state,
    jobs: state.jobs.map((j) =>
      j.id === jobId ? { ...j, locked: true, pin, status: j.status === 'ny' ? 'planerad' : j.status } : j,
    ),
  };
  const out = applyPlan(next, opts).state;
  const job = out.jobs.find((j) => j.id === jobId)!;
  const names = (ids: string[]) =>
    ids.map((id) => state.techs.find((t) => t.id === id)?.name ?? '?').join(' och ');
  const first = job.assignment?.visits[0];
  if (!first || first.date !== pin.date || first.start > pin.start + 5) {
    // Vad ligger i vägen?
    const dur = estimateMinutes(job0);
    const blockers = new Set<string>();
    for (const r of buildRoutes(out, pin.date)) {
      if (!pin.techIds.includes(r.techId)) continue;
      for (const st of r.stops) {
        if (st.stop.jobId === jobId) continue;
        if (st.start < pin.start + dur && st.end > pin.start)
          blockers.add(out.jobs.find((j) => j.id === st.stop.jobId)?.customer.name ?? '');
      }
    }
    const what = blockers.size
      ? ` krockar med ${[...blockers].join(' och ')}, som inte går att flytta`
      : ' går inte att hålla';
    return {
      ok: false,
      reason: `Tiden kl ${fmtTime(pin.start)} hos ${names(pin.techIds)}${what}. Välj en annan tid eller tekniker.`,
    };
  }
  for (const v of job.assignment!.visits)
    for (const r of buildRoutes(out, v.date)) {
      if (!v.techIds.includes(r.techId)) continue;
      const t = out.techs.find((x) => x.id === r.techId)!;
      const before = buildRoutes(state, v.date).find((x) => x.techId === r.techId)?.backHome ?? 0;
      if (r.backHome > Math.max(before, t.workEnd + out.settings.overtimeMin)) {
        return {
          ok: false,
          reason: `${t.name}s dag blir för lång ${fmtDate(v.date).toLowerCase()} (hemma ${fmtTime(r.backHome)}, slutar ${fmtTime(t.workEnd)}). Välj en tidigare tid eller en annan tekniker.`,
        };
      }
    }
  return { ok: true };
}
