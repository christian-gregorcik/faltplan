// Påhittade kundfirmor för att visa plattformsvyn och morgonrapporten.
//
// Allt är genererat med en fast slumpkälla, så samma dag ger samma firmor. Några firmor har
// avvikelser inlagda med flit (se ANOMALIES), så att rapporten har något att hitta.
// Adresserna är påhittade ("Demovägen 12, Täby") och placeras mitt i orten.

import { DEFAULT_JOB_TYPES, DEFAULT_SETTINGS, TECH_COLORS } from '../catalog';
import { addDays, holidayName, weekday } from '../dates';
import { estimateMinutes, tasksFromType } from '../estimate';
import { geocodeLocal, haversineKm } from '../geo';
import { applyPlan } from '../jobs';
import type { AppState, Job, JobType, Settings, Technician } from '../types';
import type { AppEvent, OrgData, PlanRun } from './types';

/** Orter runt Stockholm som finns i den inbyggda vägdatan. */
export const DEMO_TOWNS = [
  'Täby',
  'Vallentuna',
  'Sollentuna',
  'Åkersberga',
  'Huddinge',
  'Tyresö',
  'Nacka',
  'Södertälje',
  'Solna',
  'Järfälla',
  'Bromma',
  'Sundbyberg',
  'Upplands Väsby',
  'Lidingö',
  'Farsta',
  'Danderyd',
  'Ekerö',
  'Haninge',
  'Vällingby',
  'Sigtuna',
  'Hägersten',
  'Saltsjöbaden',
  'Märsta',
  'Knivsta',
  'Uppsala',
  'Enköping',
  'Norrtälje',
  'Nynäshamn',
  'Tumba',
  'Vaxholm',
  'Gustavsberg',
  'Bålsta',
  'Kista',
  'Spånga',
  'Skärholmen',
  'Älvsjö',
  'Enskede',
  'Tullinge',
  'Strängnäs',
];

const FIRST_NAMES = [
  'Ahmed',
  'Sara',
  'Jonas',
  'Elin',
  'Mikael',
  'Fatima',
  'Johan',
  'Emma',
  'Ali',
  'Linnea',
  'Oskar',
  'Maja',
  'Erik',
  'Nora',
  'Karl',
  'Hanna',
  'Daniel',
  'Amina',
  'Viktor',
  'Ida',
  'Samir',
  'Klara',
  'Anton',
  'Lova',
];

/** Fyra sorters firmor, efter vad de mest gör. Vikterna styr hur ofta varje jobbtyp förekommer. */
const PROFILES: Record<string, { label: string; mix: Record<string, number> }> = {
  sol: { label: 'Sol och batteri', mix: { sol: 4, batteri: 3, besok: 3, laddbox: 2, service: 2 } },
  el: { label: 'Elinstallation', mix: { laddbox: 4, central: 3, service: 4, besok: 1, batteri: 1 } },
  vp: { label: 'Värme och el', mix: { vp: 3, service: 3, central: 1, besok: 2, laddbox: 1 } },
  mix: {
    label: 'Allt i ett',
    mix: { sol: 2, batteri: 2, laddbox: 2, central: 1, service: 2, vp: 1, besok: 2 },
  },
};

/**
 * Avvikelser som läggs in med flit, en per firma (index i listan med firmor).
 * Varje rad motsvarar ett fynd som morgonrapporten ska hitta.
 */
/** Demofirmorna planerar två veckor fram, som en firma där kunderna bokar ett par veckor i förväg. */
const HORIZON_DAYS = 14;

export const ANOMALIES: Record<number, string> = {
  1: 'calendar_spike',
  3: 'expired_certificate',
  5: 'imported_overlap',
  7: 'estimate_drift',
  9: 'inactive',
  11: 'checklist_gaps',
  13: 'no_heat_pump_crew',
  15: 'slow_planning',
  17: 'missing_addresses',
  19: 'overbooked',
  21: 'certificate_expiring',
  23: 'idle_techs',
};

/** Liten deterministisk slumpgenerator (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedOf(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

interface Builder {
  rnd: () => number;
  pick: <T>(list: readonly T[]) => T;
  int: (min: number, max: number) => number;
  shuffle: <T>(list: readonly T[]) => T[];
}

function builder(seed: number): Builder {
  const rnd = random(seed);
  return {
    rnd,
    pick: (list) => list[Math.floor(rnd() * list.length)],
    int: (min, max) => min + Math.floor(rnd() * (max - min + 1)),
    // Fisher–Yates. Att sortera med en slumpad jämförelse ger olika resultat i olika webbläsare.
    shuffle: (list) => {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

function weightedType(b: Builder, mix: Record<string, number>): string {
  const total = Object.values(mix).reduce((s, x) => s + x, 0);
  let r = b.rnd() * total;
  for (const [type, w] of Object.entries(mix)) {
    r -= w;
    if (r <= 0) return type;
  }
  return Object.keys(mix)[0];
}

/** Orter inom `km` från orten, närmast först. */
function nearbyTowns(home: string, km = 35): string[] {
  const p = geocodeLocal(home).pos!;
  return DEMO_TOWNS.map((t) => ({ t, d: haversineKm(p, geocodeLocal(t).pos!) }))
    .filter((x) => x.d <= km)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.t);
}

/** Orterna som firman tar jobb i: hemorten och de 1–2 närmaste för en större firma. */
export function serviceArea(home: string, regional: boolean): string[] {
  const near = nearbyTowns(home, 25);
  return regional ? near.slice(0, 3) : near.slice(0, 1);
}

function demoAddress(b: Builder, town: string) {
  const geo = geocodeLocal(town);
  return {
    text: `Demovägen ${b.int(1, 80)}, ${town}`,
    pos: geo.pos,
    precision: 'gata' as const,
    place: town,
  };
}

function makeTechs(
  b: Builder,
  count: number,
  profile: string,
  home: string,
  today: string,
  fromBase: boolean,
): Technician[] {
  const towns = nearbyTowns(home, 25);
  const names = b.shuffle(FIRST_NAMES).slice(0, count);
  return names.map((name, i) => {
    // Montörer har sol och tak, elektriker har el och batteri. Blandningen beror på firmans profil.
    const electrician = profile === 'el' || i % 2 === 0;
    const skills = electrician ? ['el', 'laddbox', 'batteri'] : ['sol', 'tak'];
    if (profile === 'sol' && i % 3 === 0) skills.push('sol', 'tak');
    if ((profile === 'vp' || profile === 'mix') && i % 2 === 1) skills.push('vp', 'el');
    const start = b.pick([420, 420, 450, 480]);
    return {
      id: `t${i + 1}`,
      name,
      color: TECH_COLORS[i % TECH_COLORS.length],
      skills: [...new Set(skills)],
      // Teknikerna bor runt omkring. I en större firma börjar alla dagen vid firmans utgångspunkt.
      home: demoAddress(b, i === 0 ? home : b.pick(towns)),
      fromBase,
      workStart: start,
      workEnd: start + 540,
      workDays: [1, 2, 3, 4, 5],
      // Var sjunde tekniker är ledig en dag nästa vecka.
      absences: b.rnd() < 0.15 ? [addDays(today, b.int(3, 9))] : [],
      active: true,
    };
  });
}

function makeJob(b: Builder, types: JobType[], typeId: string, seq: number, town: string, now: Date): Job {
  const type = types.find((t) => t.id === typeId)!;
  const qty: Record<string, number> = {};
  if (typeId === 'sol') qty.fasten = qty.panel = b.int(10, 24);
  if (typeId === 'laddbox') qty.kabel = b.int(5, 30);
  if (typeId === 'central') qty.grupp = b.int(6, 16);
  const priority = b.rnd() < 0.08 ? 1 : b.rnd() < 0.15 ? 3 : 2;
  return {
    id: `j${seq}`,
    ref: `J-${1000 + seq}`,
    typeId,
    customer: { name: `Kund ${seq}` },
    address: demoAddress(b, town),
    tasks: tasksFromType(type, qty),
    crew: type.crew,
    priority,
    status: 'ny',
    checklist: {},
    log: [],
    // Bokat någon gång de senaste tre veckorna, några stycken det senaste dygnet.
    createdAt: new Date(now.getTime() - b.int(2, 21 * 24) * 3600000).toISOString(),
  };
}

/** En avslutad historik med verklig tid, för tidsuppskattning och egenkontroll. */
function addHistory(
  b: Builder,
  state: AppState,
  today: string,
  now: Date,
  drift: Record<string, number>,
  checklistMiss: number,
) {
  const towns = nearbyTowns(state.techs[0].home.place!, 15);
  const mix = Object.keys(PROFILES.mix.mix);
  const drifting = Object.keys(drift);
  for (let i = 0; i < 40; i++) {
    const seq = state.seq + 1;
    state.seq = seq;
    // Var tredje avslutat jobb är av den typ som har fel tidsuppskattning, så att det syns i statistiken.
    const typeId = drifting.length && i % 3 === 0 ? drifting[0] : b.pick(mix);
    const job = makeJob(b, state.jobTypes, typeId, seq, b.pick(towns), now);
    const daysAgo = b.int(1, 20);
    const minutes = estimateMinutes(job) * (drift[typeId] ?? 1) * (0.9 + b.rnd() * 0.2);
    const finished = new Date(now.getTime() - daysAgo * 86400000);
    const started = new Date(finished.getTime() - minutes * 60000);
    const type = state.jobTypes.find((t) => t.id === typeId)!;
    const complete = b.rnd() >= checklistMiss;
    state.jobs.push({
      ...job,
      status: 'klar',
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      checklist: Object.fromEntries(type.checklist.map((c, k) => [c, complete || k > 0])),
      assignment: {
        visits: [
          {
            techIds: [state.techs[0].id],
            date: addDays(today, -daysAgo),
            start: 480,
            end: 480 + Math.round(minutes),
            travelBefore: 0,
            kmBefore: 0,
            part: 0,
            parts: 1,
          },
        ],
        plannedAt: started.toISOString(),
      },
    });
  }
}

function makeEvents(b: Builder, now: Date, baselinePerDay: number): AppEvent[] {
  const codes = ['routing_timeout', 'calendar_sync_failed', 'save_failed', 'js_error'];
  const events: AppEvent[] = [];
  for (let day = 0; day < 14; day++) {
    const n = b.rnd() < baselinePerDay ? 1 : 0;
    for (let k = 0; k < n; k++) {
      const at = new Date(now.getTime() - day * 86400000 - b.int(1, 20) * 3600000);
      events.push({
        at: at.toISOString(),
        level: 'error',
        code: b.pick(codes),
        message: 'Tillfälligt fel',
        version: '1.4.1',
      });
    }
  }
  return events;
}

function makePlanRuns(b: Builder, now: Date, ms: number): PlanRun[] {
  return Array.from({ length: 12 }, (_, i) => ({
    at: new Date(now.getTime() - i * 2 * 3600000).toISOString(),
    ms: Math.round(ms * (0.8 + b.rnd() * 0.4)),
    planned: 20,
    unplanned: 0,
    travelMin: 300,
  }));
}

const isWorkday = (d: string) => weekday(d) <= 5 && !holidayName(d);

const ACCESS_BY_ANOMALY: Record<string, Settings['supportAccess']> = {
  inactive: 'av',
  imported_overlap: 'alltid',
  estimate_drift: 'alltid',
  missing_addresses: 'alltid',
  certificate_expiring: 'alltid',
};

const CONTACTS = ['Sara', 'Johan', 'Lina', 'Mikael', 'Emma', 'Peter', 'Hanna', 'Anders', 'Maria', 'Erik'];

/** Firmans id, namn och kontaktperson. Billigt att räkna fram, utan att skapa hela firman. */
export function demoOrgInfo(index: number) {
  const letter = String.fromCharCode(65 + index);
  const home = DEMO_TOWNS[(index * 7) % DEMO_TOWNS.length];
  // Var tredje firma är större och tar jobb i 2–3 kommuner från en gemensam utgångspunkt.
  const regional = index % 3 === 2;
  const service: Settings['service'] =
    index % 3 === 0 && ANOMALIES[index] !== 'inactive' ? 'planering' : 'program';
  return {
    id: `demo-${letter.toLowerCase()}`,
    letter,
    home,
    regional,
    area: serviceArea(home, regional),
    name: `Firma ${letter} (${home})`,
    contactName: CONTACTS[index % CONTACTS.length],
    // 070-174 06 05 till 06 99 är reserverade av PTS för exempel, så ingen riktig person blir uppringd.
    contactPhone: `070-174 06 ${60 + index}`,
    // Var tredje firma köper planeringen som tjänst. Då har planerarna alltid tillgång.
    service,
    // De flesta andra öppnar för supporten vid ärende. Några har valt alltid, en vill aldrig.
    supportAccess:
      service === 'planering' ? ('alltid' as const) : (ACCESS_BY_ANOMALY[ANOMALIES[index]] ?? 'vid-arende'),
  };
}

/** Skapar en påhittad firma. `index` styr storlek, profil och eventuell avvikelse. */
export function demoOrg(index: number, today: string, now: Date): OrgData {
  const info = demoOrgInfo(index);
  const b = builder(seedOf(`${today}:${index}`));
  const anomaly = ANOMALIES[index];
  const home = info.home;
  const profile = (['sol', 'el', 'vp', 'mix'] as const)[index % 4];
  // 10–20 tekniker och elektriker per firma. De större ligger i övre delen.
  const techCount = info.regional ? b.int(15, 20) : b.int(10, 16);
  const types = structuredClone(DEFAULT_JOB_TYPES) as JobType[];

  const state: AppState = {
    version: 1,
    settings: {
      ...DEFAULT_SETTINGS,
      companyName: info.name,
      horizonDays: HORIZON_DAYS,
      base: info.regional
        ? { ...geocodeLocal(home), text: `Lagervägen ${b.int(2, 40)}, ${home}`, precision: 'gata' as const }
        : undefined,
      supportAccess: info.supportAccess,
      service: info.service,
      contactName: info.contactName,
      contactPhone: info.contactPhone,
    },
    techs: makeTechs(b, techCount, profile, home, today, info.regional),
    jobTypes: types,
    jobs: [],
    partners: [],
    seq: 0,
  };
  if (anomaly === 'no_heat_pump_crew')
    state.techs.forEach((t) => (t.skills = t.skills.filter((s) => s !== 'vp')));

  // Öppna jobb: de flesta firmor har 55–75 % av tiden bokad. Den överbokade har mer än som ryms,
  // och firman med lediga tekniker har för lite.
  const towns = info.area;
  const load = anomaly === 'overbooked' ? 1.1 : anomaly === 'idle_techs' ? 0.15 : 0.45 + b.rnd() * 0.15;
  const workdays = Array.from({ length: HORIZON_DAYS }, (_, i) => addDays(today, i)).filter(isWorkday).length;
  const capacity = techCount * workdays * 420;
  let booked = 0;
  while (booked < capacity * load) {
    const typeId = weightedType(b, PROFILES[profile].mix);
    state.seq++;
    const job = makeJob(b, types, typeId, state.seq, b.pick(towns), now);
    if (b.rnd() < 0.3) job.earliest = addDays(today, b.int(1, 10));
    state.jobs.push(job);
    booked += estimateMinutes(job) * job.crew;
  }
  // Jobb som avvikelsen bygger på, så att den inte hänger på slumpen.
  const extra: Record<string, string> = { no_heat_pump_crew: 'vp', expired_certificate: 'batteri' };
  if (extra[anomaly]) {
    for (let k = 0; k < 3; k++) {
      state.seq++;
      state.jobs.push(makeJob(b, types, extra[anomaly], state.seq, b.pick(towns), now));
    }
  }
  if (anomaly === 'missing_addresses') {
    state.jobs.slice(0, 3).forEach((j) => (j.address = { text: 'Okänd adress', precision: 'saknas' }));
  }

  addHistory(
    b,
    state,
    today,
    now,
    anomaly === 'estimate_drift' ? { batteri: 1.35 } : {},
    anomaly === 'checklist_gaps' ? 0.45 : 0,
  );

  // Planera som appen gör, utan förbättringsvarv så att demon laddar snabbt.
  const planned = applyPlan(state, { from: today, rounds: 0 }).state;

  if (anomaly === 'expired_certificate' || anomaly === 'certificate_expiring') {
    const tech = planned.techs.find((t) => t.skills.includes('batteri'))!;
    tech.skillExpiry = { batteri: addDays(today, anomaly === 'expired_certificate' ? -3 : 12) };
  }
  if (anomaly === 'expired_certificate') {
    // Teknikern hade redan fått batterijobb innan behörigheten gick ut. Ett av dem är låst hos hen.
    const tech = planned.techs.find((t) => t.skillExpiry?.batteri)!;
    const own = planned.jobs.find(
      (j) => j.typeId === 'batteri' && j.assignment?.visits[0].techIds.includes(tech.id),
    );
    const other = planned.jobs.find((j) => j.typeId === 'batteri' && j.status === 'planerad' && j.crew === 1);
    const job = own ?? other;
    if (job?.assignment) {
      job.assignment.visits = job.assignment.visits.map((v) => ({ ...v, techIds: [tech.id] }));
      job.locked = true;
    }
  }
  if (anomaly === 'imported_overlap') {
    // Två jobb fick samma tid vid en import från ett äldre system.
    const single = planned.jobs.filter(
      (j) => j.status === 'planerad' && j.crew === 1 && j.assignment?.visits.length === 1,
    );
    const [first, second] = single;
    if (first && second) {
      const v = first.assignment!.visits[0];
      const start = v.start + 30;
      second.assignment = {
        visits: [
          {
            ...second.assignment!.visits[0],
            techIds: v.techIds,
            date: v.date,
            start,
            end: start + estimateMinutes(second),
          },
        ],
        plannedAt: now.toISOString(),
      };
      second.locked = true;
    }
  }

  const events = makeEvents(b, now, anomaly === 'calendar_spike' ? 0.15 : 0.25);
  if (anomaly === 'calendar_spike') {
    for (let k = 0; k < 18; k++) {
      events.push({
        at: new Date(now.getTime() - k * 45 * 60000).toISOString(),
        level: 'error',
        code: 'calendar_sync_failed',
        message: 'Google svarade 401: token har gått ut',
        version: '1.4.2',
      });
    }
  }

  // Planeringen körs när någon använder appen, så de senaste körningarna slutar när aktiviteten gör det.
  const lastActive = new Date(now.getTime() - (anomaly === 'inactive' ? 12 : b.rnd() * 0.5) * 86400000);
  return {
    id: info.id,
    name: state.settings.companyName,
    state: planned,
    events,
    planRuns: makePlanRuns(b, lastActive, anomaly === 'slow_planning' ? 3100 : 60 + techCount * 15),
    lastActiveAt: lastActive.toISOString(),
  };
}

export const DEMO_ORG_COUNT = 25;

/** Genererar firmorna en i taget, så att webbläsaren hinner rita mellan. */
export async function demoPlatform(
  today: string,
  now: Date,
  onProgress?: (done: number) => void,
): Promise<OrgData[]> {
  const orgs: OrgData[] = [];
  for (let i = 0; i < DEMO_ORG_COUNT; i++) {
    orgs.push(demoOrg(i, today, now));
    onProgress?.(i + 1);
    await new Promise((r) => setTimeout(r, 0));
  }
  return orgs;
}
