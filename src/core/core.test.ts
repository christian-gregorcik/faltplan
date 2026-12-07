import { describe, expect, it } from 'vitest';
import { DEFAULT_JOB_TYPES, DEFAULT_SETTINGS } from './catalog';
import { addDays, holidayName, weekday } from './dates';
import { estimateMinutes, tasksFromType } from './estimate';
import { geocodeLocal, streetKey, travel, withPosition } from './geo';
import { travelCache } from './routing';
import { toICS } from './ics';
import { applyPlan, createJob, demoState, emptyState, type NewJobInput } from './jobs';
import { availableOn, buildRoutes, isStale, planAll } from './scheduler';
import type { AppState, Job, Technician } from './types';

const MON = '2026-12-07';
const type = (id: string) => DEFAULT_JOB_TYPES.find((t) => t.id === id)!;

function tech(
  id: string,
  skills: string[],
  home = 'Sundbyberg',
  extra: Partial<Technician> = {},
): Technician {
  return {
    id,
    name: id,
    color: '#000',
    skills,
    home: withPosition(home),
    workStart: 420,
    workEnd: 960,
    workDays: [1, 2, 3, 4, 5],
    absences: [],
    active: true,
    ...extra,
  };
}

function state(techs: Technician[], jobs: NewJobInput[]): AppState {
  let s: AppState = { ...emptyState(), techs };
  for (const j of jobs) {
    const r = createJob(s, j);
    s = { ...s, jobs: [...s.jobs, r.job], seq: r.seq };
  }
  return s;
}

function visitsOf(s: AppState) {
  return s.jobs.flatMap((j) => (j.assignment?.visits ?? []).map((v) => ({ ...v, job: j })));
}

function noOverlaps(s: AppState) {
  const byTech = new Map<string, { start: number; end: number; date: string }[]>();
  for (const v of visitsOf(s))
    for (const t of v.techIds) {
      const list = byTech.get(t) ?? [];
      for (const o of list) if (o.date === v.date) expect(v.start >= o.end || v.end <= o.start).toBe(true);
      list.push(v);
      byTech.set(t, list);
    }
}

describe('datum', () => {
  it('känner till svenska helgdagar', () => {
    expect(holidayName('2026-12-25')).toBe('Juldagen');
    expect(holidayName('2027-03-26')).toBe('Långfredagen');
    expect(holidayName('2027-06-25')).toBe('Midsommarafton');
    expect(holidayName('2026-12-08')).toBeUndefined();
  });
  it('räknar veckodag', () => {
    expect(weekday(MON)).toBe(1);
    expect(weekday('2026-12-13')).toBe(7);
  });
});

describe('tidsuppskattning', () => {
  it('ger standardtider som stämmer med branschens tumregler', () => {
    expect(estimateMinutes({ tasks: tasksFromType(type('batteri')) })).toBe(240);
    expect(estimateMinutes({ tasks: tasksFromType(type('laddbox')) })).toBe(150);
    expect(estimateMinutes({ tasks: tasksFromType(type('sol')) })).toBe(445);
    expect(estimateMinutes({ tasks: tasksFromType(type('central')) })).toBe(240);
  });
  it('skalar med antal enheter', () => {
    expect(estimateMinutes({ tasks: tasksFromType(type('sol'), { fasten: 30, panel: 30 }) })).toBe(585);
  });
  it('låter en egen tid gå före', () => {
    expect(estimateMinutes({ tasks: tasksFromType(type('sol')), manualMinutes: 90 })).toBe(90);
  });
});

describe('geografi', () => {
  it('hittar orten i adressen', () => {
    expect(geocodeLocal('Björkvägen 12, 183 30 Täby').place).toBe('Täby');
    expect(geocodeLocal('Storgatan 1, Upplands Väsby').place).toBe('Upplands Väsby');
  });
  it('tar postnumret när orten saknas', () => {
    const g = geocodeLocal('Okändgatan 3, 753 20');
    expect(g.precision).toBe('postnummer');
  });
  it('ger rimliga restider', () => {
    const a = withPosition('Sundbyberg').pos!;
    const b = withPosition('Södertälje').pos!;
    const t = travel(a, b, DEFAULT_SETTINGS);
    expect(t.km).toBeGreaterThan(30);
    expect(t.min).toBeGreaterThan(30);
    expect(t.min).toBeLessThan(70);
  });
});

describe('planeraren', () => {
  it('planerar ett enkelt jobb på första lediga dag', () => {
    const s = state(
      [tech('a', ['el', 'laddbox'])],
      [{ typeId: 'laddbox', customerName: 'K', address: 'Solna' }],
    );
    const { state: out, result } = applyPlan(s, { from: MON });
    expect(result.unplanned).toEqual([]);
    const v = out.jobs[0].assignment!.visits[0];
    expect(v.date).toBe(MON);
    expect(v.start).toBeGreaterThanOrEqual(420);
    expect(v.end - v.start).toBe(150);
  });

  it('kräver rätt behörighet', () => {
    const s = state(
      [tech('a', ['el']), tech('b', ['el', 'batteri'])],
      [{ typeId: 'batteri', customerName: 'K', address: 'Nacka' }],
    );
    const out = applyPlan(s, { from: MON }).state;
    expect(out.jobs[0].assignment!.visits[0].techIds).toEqual(['b']);
  });

  it('förklarar varför ett jobb inte går att planera', () => {
    const s = state([tech('a', ['el'])], [{ typeId: 'vp', customerName: 'K', address: 'Nacka' }]);
    const r = applyPlan(s, { from: MON }).result;
    expect(r.unplanned[0].reason).toMatch(/två tekniker/);
  });

  it('ger två tekniker samma starttid', () => {
    const s = state(
      [tech('a', ['sol', 'tak', 'el']), tech('b', ['sol', 'tak'], 'Täby'), tech('c', ['el'])],
      [
        { typeId: 'service', customerName: 'Först', address: 'Täby' },
        { typeId: 'sol', customerName: 'Sol', address: 'Vallentuna' },
      ],
    );
    const out = applyPlan(s, { from: MON }).state;
    const v = out.jobs[1].assignment!.visits[0];
    expect(v.techIds.sort()).toEqual(['a', 'b']);
    const routes = buildRoutes(out, v.date);
    const starts = routes.flatMap((r) =>
      r.stops.filter((st) => st.stop.jobId === out.jobs[1].id).map((st) => st.start),
    );
    expect(new Set(starts).size).toBe(1);
  });

  it('respekterar kundens tidsfönster', () => {
    const s = state(
      [tech('a', ['el', 'laddbox'])],
      [
        {
          typeId: 'laddbox',
          customerName: 'Fönster',
          address: 'Bromma',
          window: { from: 13 * 60, to: 14 * 60 },
        },
        { typeId: 'laddbox', customerName: 'Annan', address: 'Solna' },
      ],
    );
    const out = applyPlan(s, { from: MON }).state;
    const v = out.jobs[0].assignment!.visits[0];
    expect(v.start).toBeGreaterThanOrEqual(13 * 60);
    expect(v.start).toBeLessThanOrEqual(14 * 60);
  });

  it('delar långa jobb på följande arbetsdagar och hoppar över helgen', () => {
    const s = state(
      [tech('a', ['sol', 'tak', 'el']), tech('b', ['sol', 'tak', 'el'])],
      [{ typeId: 'sol', customerName: 'Brf', address: 'Sollentuna', qty: { fasten: 60, panel: 60 } }],
    );
    const out = applyPlan(s, { from: '2026-12-10' }).state; // torsdag
    const vs = out.jobs[0].assignment!.visits;
    expect(vs.length).toBeGreaterThan(1);
    expect(vs.map((v) => v.date)).toEqual(['2026-12-10', '2026-12-11', '2026-12-14'].slice(0, vs.length));
    for (const v of vs) expect(v.techIds.length).toBe(2);
  });

  it('planerar inte på helgdagar eller frånvarodagar', () => {
    const a = tech('a', ['el'], 'Sundbyberg', { absences: ['2026-12-23'] });
    expect(availableOn(a, '2026-12-23')).toBe(false);
    expect(availableOn(a, '2026-12-24')).toBe(false);
    expect(availableOn(a, '2026-12-28')).toBe(true);
    const s = state(
      [a],
      [{ typeId: 'service', customerName: 'K', address: 'Solna', earliest: '2026-12-23' }],
    );
    const out = applyPlan(s, { from: '2026-12-21' }).state;
    expect(out.jobs[0].assignment!.visits[0].date).toBe('2026-12-28');
  });

  it('flyttar inte låsta jobb', () => {
    const s = state(
      [tech('a', ['el']), tech('b', ['el'])],
      [
        { typeId: 'service', customerName: 'Låst', address: 'Nacka' },
        { typeId: 'service', customerName: 'Fri', address: 'Nacka' },
      ],
    );
    s.jobs[0] = {
      ...s.jobs[0],
      locked: true,
      pin: { techIds: ['b'], date: addDays(MON, 2), start: 13 * 60 },
    };
    const out = applyPlan(s, { from: MON }).state;
    const v = out.jobs[0].assignment!.visits[0];
    expect(v).toMatchObject({ techIds: ['b'], date: addDays(MON, 2), start: 13 * 60 });
  });

  it('håller frysta dagar orörda när nya jobb kommer in', () => {
    let s = state([tech('a', ['el'])], [{ typeId: 'service', customerName: 'Lovad', address: 'Solna' }]);
    s = applyPlan(s, { from: MON }).state;
    const before = s.jobs[0].assignment!.visits[0];
    const r = createJob(s, { typeId: 'service', customerName: 'Akut', address: 'Solna', priority: 1 });
    s = { ...s, jobs: [...s.jobs, r.job], seq: r.seq };
    const out = applyPlan(s, { from: MON }).state;
    const after = out.jobs[0].assignment!.visits[0];
    expect(after.date).toBe(before.date);
    expect(Math.abs(after.start - before.start)).toBeLessThanOrEqual(15);
  });

  it('lägger akuta jobb före andra', () => {
    const jobs: NewJobInput[] = Array.from({ length: 8 }, (_, i) => ({
      typeId: 'batteri',
      customerName: `N${i}`,
      address: 'Nacka',
    }));
    jobs.push({ typeId: 'batteri', customerName: 'AKUT', address: 'Nacka', priority: 1 });
    const out = applyPlan(state([tech('a', ['el', 'batteri'])], jobs), { from: MON }).state;
    const akut = out.jobs.find((j) => j.customer.name === 'AKUT')!;
    expect(akut.assignment!.visits[0].date).toBe(MON);
  });

  it('håller arbetsdagen och överlappar aldrig, även med många jobb', () => {
    const s = demoState(MON);
    noOverlaps(s);
    for (const d of Array.from({ length: 14 }, (_, i) => addDays(MON, i))) {
      for (const r of buildRoutes(s, d)) {
        const t = s.techs.find((x) => x.id === r.techId)!;
        expect(r.backHome).toBeLessThanOrEqual(t.workEnd + s.settings.overtimeMin + 1);
        expect(r.stops[0]?.start ?? t.workStart).toBeGreaterThanOrEqual(t.workStart);
      }
    }
    const planned = s.jobs.filter((j) => j.assignment).length;
    expect(planned).toBeGreaterThanOrEqual(24);
  });

  it('håller en handflyttad tid och flyttar andra jobb runt den', () => {
    let s = demoState(MON);
    const besok = s.jobs.find((j) => j.typeId === 'besok')!;
    s = {
      ...s,
      jobs: s.jobs.map((j) =>
        j.id === besok.id
          ? { ...j, locked: true, pin: { techIds: ['t3'], date: addDays(MON, 2), start: 13 * 60 } }
          : j,
      ),
    };
    const out = applyPlan(s, { from: MON }).state;
    const v = out.jobs.find((j) => j.id === besok.id)!.assignment!.visits[0];
    expect(v).toMatchObject({ techIds: ['t3'], date: addDays(MON, 2) });
    expect(v.start).toBeLessThanOrEqual(13 * 60 + 5);
    noOverlaps(out);
    for (const r of buildRoutes(out, addDays(MON, 2))) {
      const t = out.techs.find((x) => x.id === r.techId)!;
      expect(r.backHome).toBeLessThanOrEqual(t.workEnd + 1);
    }
  });

  it('planerar inte idag före nu', () => {
    const s = state([tech('a', ['el'])], [{ typeId: 'service', customerName: 'K', address: 'Solna' }]);
    const out = applyPlan(s, { from: MON, nowMin: 12 * 60 }).state;
    const v = out.jobs[0].assignment!.visits[0];
    if (v.date === MON) expect(v.start).toBeGreaterThanOrEqual(12 * 60 + 30);
  });

  it('är snabb nog att köra vid varje ändring', () => {
    const r = planAll(demoState(MON), { from: MON });
    expect(r.stats.ms).toBeLessThan(5000);
  });
});

describe('restider från vägnätet', () => {
  it('har vägdata för alla demo-adresser och teknikernas hem', () => {
    const s = demoState(MON);
    for (const j of s.jobs) expect(j.address.precision).toBe('gata');
    for (const t of s.techs) expect(t.home.precision).toBe('gata');
    for (let i = 0; i < 10; i++)
      for (const r of buildRoutes(s, addDays(MON, i))) {
        for (const st of r.stops) expect(st.estimated).toBe(false);
        expect(r.homeEstimated).toBe(false);
      }
  });
  it('använder vägens körtid, inte fågelvägen', () => {
    const a = geocodeLocal('Ursviksvägen 2, Sundbyberg').pos!;
    const b = geocodeLocal('Forskargatan 4, Södertälje').pos!;
    const road = travelCache.get(a, b)!;
    expect(road.km).toBeGreaterThan(35); // fågelvägen är cirka 27 km
    const leg = travel(a, b, { ...DEFAULT_SETTINGS, stopBufferMin: 0 });
    expect(leg.est).toBeUndefined();
    expect(leg.min).toBe(Math.round(road.min));
    const rush = travel(a, b, { ...DEFAULT_SETTINGS, stopBufferMin: 0, trafficFactor: 1.2 });
    expect(rush.min).toBe(Math.round(road.min * 1.2));
  });
  it('ger orternas körtid till nya adresser på kända orter', () => {
    const a = geocodeLocal('Okänd väg 1, Täby');
    expect(a.precision).toBe('ort');
    const b = geocodeLocal('Annan väg 2, Huddinge');
    expect(travel(a.pos, b.pos, DEFAULT_SETTINGS).est).toBeUndefined();
  });
  it('känner igen gatan oavsett husnummer och postnummer', () => {
    expect(streetKey('Björkvägen 12 B, 187 31 Täby')).toBe('björkvägen|täby');
    expect(streetKey('Stora gatan 2, Sigtuna')).toBe('stora gatan|sigtuna');
    expect(geocodeLocal('Björkvägen 99, Täby').precision).toBe('gata');
  });
});

describe('missade och låsta jobb', () => {
  it('planerar om ett jobb som inte gjordes på sin dag', () => {
    let s = state([tech('a', ['el'])], [{ typeId: 'service', customerName: 'K', address: 'Solna' }]);
    s = applyPlan(s, { from: MON }).state;
    expect(isStale(s.jobs[0], addDays(MON, 3))).toBe(true);
    const out = applyPlan(s, { from: addDays(MON, 3) }).state;
    expect(out.jobs[0].assignment!.visits[0].date).toBe(addDays(MON, 3));
  });
  it('fastnar inte när en låst tekniker är inaktiv', () => {
    const a = tech('a', ['sol', 'tak', 'el']);
    const b = tech('b', ['sol', 'tak', 'el'], 'Sundbyberg', { active: false });
    const s = state(
      [a, b],
      [{ typeId: 'sol', customerName: 'K', address: 'Täby', qty: { fasten: 60, panel: 60 } }],
    );
    s.jobs[0] = { ...s.jobs[0], locked: true, pin: { techIds: ['a', 'b'], date: MON, start: 480 } };
    const r = planAll(s, { from: MON });
    expect(r.stats.ms).toBeLessThan(5000);
  });
  it('behåller tidigare dagar för ett påbörjat flerdagarsjobb', () => {
    let s = state(
      [tech('a', ['sol', 'tak', 'el']), tech('b', ['sol', 'tak', 'el'])],
      [{ typeId: 'sol', customerName: 'Brf', address: 'Sollentuna', qty: { fasten: 60, panel: 60 } }],
    );
    s = applyPlan(s, { from: MON }).state;
    s.jobs[0] = { ...s.jobs[0], status: 'pagar' };
    const out = applyPlan(s, { from: addDays(MON, 1) }).state;
    const vs = out.jobs[0].assignment!.visits;
    expect(vs[0].date).toBe(MON);
    expect(vs.length).toBe(s.jobs[0].assignment!.visits.length);
  });
});

describe('kalenderexport', () => {
  it('skapar giltig iCalendar med en händelse per besök', () => {
    const s = demoState(MON);
    const ics = toICS(s, 't1');
    expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true);
    const n = s.jobs
      .flatMap((j: Job) => j.assignment?.visits ?? [])
      .filter((v) => v.techIds.includes('t1')).length;
    expect(ics.split('BEGIN:VEVENT').length - 1).toBe(n);
    const enc = new TextEncoder();
    for (const line of ics.split('\r\n')) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
    expect(ics).toContain('BEGIN:VTIMEZONE');
  });
});

describe('handflytt', () => {
  it('nekar en tid som krockar med ett lovat jobb och förklarar varför', async () => {
    const { checkPin } = await import('./jobs');
    let s = state(
      [tech('a', ['el']), tech('b', ['el'])],
      [
        { typeId: 'central', customerName: 'Lovad', address: 'Solna' },
        { typeId: 'service', customerName: 'Flyttas', address: 'Nacka', earliest: addDays(MON, 3) },
      ],
    );
    s = applyPlan(s, { from: MON }).state;
    const lovad = s.jobs[0].assignment!.visits[0];
    expect(lovad.date).toBe(MON);
    const r = checkPin(
      s,
      s.jobs[1].id,
      { techIds: lovad.techIds, date: MON, start: lovad.start + 30 },
      { from: MON },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Lovad/);
    const other = lovad.techIds[0] === 'a' ? 'b' : 'a';
    expect(checkPin(s, s.jobs[1].id, { techIds: [other], date: MON, start: 9 * 60 }, { from: MON }).ok).toBe(
      true,
    );
  });
  it('nekar en tid som gör dagen för lång', async () => {
    const { checkPin } = await import('./jobs');
    const s = state([tech('a', ['el'])], [{ typeId: 'central', customerName: 'Sen', address: 'Solna' }]);
    const r = checkPin(s, s.jobs[0].id, { techIds: ['a'], date: MON, start: 14 * 60 }, { from: MON });
    expect(r.ok).toBe(false);
  });
});
