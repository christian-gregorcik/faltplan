// Firmor med 10–20 tekniker och en gemensam utgångspunkt: att planeraren räknar från rätt plats,
// att den hinner, och att demofirmorna ser ut som de ska.
import { describe, expect, it } from 'vitest';
import { capacityReport } from './capacity';
import { DEFAULT_JOB_TYPES, DEFAULT_SETTINGS } from './catalog';
import { withPosition } from './geo';
import { createJob, demoState, emptyState } from './jobs';
import { demoOrg, demoOrgInfo, serviceArea } from './ops/demoPlatform';
import { applyPlan } from './plan';
import { buildRoutes, startOf } from './scheduler';
import type { AppState, Technician } from './types';

const MON = '2026-12-07';

function tech(id: string, home: string, extra: Partial<Technician> = {}): Technician {
  return {
    id,
    name: id,
    color: '#000',
    skills: ['el', 'sol'],
    home: withPosition(home),
    workStart: 420,
    workEnd: 960,
    workDays: [1, 2, 3, 4, 5],
    absences: [],
    active: true,
    ...extra,
  };
}

function firm(techs: Technician[], base?: string): AppState {
  return {
    ...emptyState(),
    jobTypes: structuredClone(DEFAULT_JOB_TYPES),
    settings: { ...DEFAULT_SETTINGS, base: base ? withPosition(base) : undefined },
    techs,
  };
}

function withJob(s: AppState, address: string, typeId = 'service'): AppState {
  const { job, seq } = createJob(s, { typeId, customerName: 'Test', address });
  return { ...s, seq, jobs: [...s.jobs, job] };
}

describe('utgångspunkt', () => {
  it('startOf ger utgångspunkten bara när teknikern utgår därifrån och den finns', () => {
    const base = withPosition('Ursviksvägen 2, Sundbyberg');
    const s = { ...DEFAULT_SETTINGS, base };
    const home = tech('a', 'Täby');
    expect(startOf(home, s)).toBe(home.home);
    expect(startOf({ ...home, fromBase: true }, s)).toBe(base);
    // Utan inlagd utgångspunkt åker alla hemifrån, även de som är markerade.
    expect(startOf({ ...home, fromBase: true }, DEFAULT_SETTINGS)).toBe(home.home);
  });

  it('dagen börjar och slutar vid utgångspunkten', () => {
    const s = withJob(firm([tech('a', 'Uppsala', { fromBase: true })], 'Sundbyberg'), 'Ringvägen 3, Solna');
    const planned = applyPlan(s, { from: MON }).state;
    const visit = planned.jobs[0].assignment!.visits[0];
    const route = buildRoutes(planned, visit.date)[0];
    // Från Uppsala hade resan tagit över en timme. Från Sundbyberg till Solna är den kort.
    expect(route.homeTravel).toBeLessThan(40);
    expect(route.stops[0].start - route.leave).toBeLessThan(40);
  });

  it('jobbet går till den som har närmast från sin startpunkt', () => {
    // Båda bor i Uppsala, men b hämtar bilen i Sundbyberg. Jobbet ligger i Solna.
    const s = withJob(
      firm([tech('a', 'Uppsala'), tech('b', 'Uppsala', { fromBase: true })], 'Sundbyberg'),
      'Ringvägen 3, Solna',
    );
    const planned = applyPlan(s, { from: MON }).state;
    expect(planned.jobs[0].assignment!.visits[0].techIds).toEqual(['b']);
  });
});

describe('större firmor', () => {
  it('den egna demofirman har 14 tekniker och alla jobb får plats', () => {
    const s = demoState(MON);
    expect(s.techs.length).toBe(14);
    expect(s.settings.base?.pos).toBeDefined();
    const r = applyPlan(s, { from: MON, nowMin: 420 });
    expect(r.result.unplanned).toEqual([]);
  });

  it('hinner planera en firma med 14 tekniker och 176 jobb', () => {
    const s = demoState(MON);
    applyPlan(s, { from: MON, nowMin: 420 }); // värmer upp
    const t0 = performance.now();
    applyPlan(s, { from: MON, nowMin: 420 });
    // Uppmätt cirka 0,1 s på en vanlig dator. Gränsen är generös så att testet inte fladdrar.
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('demofirmorna har 10–20 tekniker och var tredje täcker flera kommuner', () => {
    for (let i = 0; i < 6; i++) {
      const info = demoOrgInfo(i);
      expect(info.area.length).toBe(info.regional ? 3 : 1);
      expect(info.area[0]).toBe(info.home);
    }
    const regional = demoOrg(2, MON, new Date(`${MON}T05:30:00+01:00`));
    expect(regional.state.techs.length).toBeGreaterThanOrEqual(15);
    expect(regional.state.techs.length).toBeLessThanOrEqual(20);
    expect(regional.state.settings.base).toBeDefined();
    expect(regional.state.techs.some((t) => t.fromBase)).toBe(true);
  });

  it('serviceområdet är hemorten och de närmaste orterna', () => {
    expect(serviceArea('Farsta', false)).toEqual(['Farsta']);
    const area = serviceArea('Farsta', true);
    expect(area[0]).toBe('Farsta');
    expect(new Set(area).size).toBe(3);
  });
});

describe('stabil plan', () => {
  const key = (j: AppState['jobs'][number]) =>
    JSON.stringify(j.assignment?.visits.map((v) => [v.techIds, v.date]));

  it('ett nytt jobb flyttar inte jobb som redan har en dag', () => {
    let s = applyPlan(demoState(MON), { from: MON, nowMin: 420 }).state;
    const before = new Map(s.jobs.map((j) => [j.id, key(j)]));
    for (const [typeId, address] of [
      ['sol', 'Kungsgatan 5, Täby'],
      ['service', 'Hornsgatan 20, Stockholm'],
      ['laddbox', 'Ringvägen 9, Solna'],
    ]) {
      s = applyPlan(withJob(s, address, typeId), { from: MON, nowMin: 420 }).state;
    }
    const moved = s.jobs.filter((j) => before.has(j.id) && before.get(j.id) !== key(j));
    expect(moved.map((j) => j.ref)).toEqual([]);
  });

  it('ett akut jobb får plats första möjliga dag och knuffar högst ett par andra', () => {
    const s = applyPlan(demoState(MON), { from: MON, nowMin: 420 }).state;
    const before = new Map(s.jobs.map((j) => [j.id, key(j)]));
    const next = withJob(s, 'Vasagatan 10, Stockholm', 'service');
    const urgent = {
      ...next,
      jobs: next.jobs.map((j, i, all) => (i === all.length - 1 ? { ...j, priority: 1 as const } : j)),
    };
    const planned = applyPlan(urgent, { from: MON, nowMin: 420 }).state;
    const job = planned.jobs[planned.jobs.length - 1];
    // Idag är fryst, så första möjliga dag är imorgon.
    expect(job.assignment!.visits[0].date).toBe('2026-12-08');
    const moved = planned.jobs.filter((j) => before.has(j.id) && before.get(j.id) !== key(j));
    expect(moved.length).toBeLessThanOrEqual(3);
  });
});

describe('beläggning', () => {
  it('räknar bokad och ledig tid per tekniker och dag', () => {
    const s = applyPlan(demoState(MON), { from: MON, nowMin: 420 }).state;
    const r = capacityReport(s, MON);
    expect(r.days.length).toBe(10);
    expect(r.days).not.toContain('2026-12-12'); // lördag
    expect(r.techs.length).toBe(14);
    // Första veckan är väl bokad, andra mindre: planeraren lägger jobben tidigt.
    const util = (d: string) => {
      const days = r.techs.map((t) => t.days.find((x) => x.date === d)!);
      return days.reduce((a, x) => a + x.work, 0) / days.reduce((a, x) => a + x.capacity, 0);
    };
    expect(util(MON)).toBeGreaterThan(0.6);
    expect(util(r.days[9])).toBeLessThan(util(MON));
    for (const t of r.techs)
      for (const d of t.days)
        expect(d.work + d.travel + d.free).toBeGreaterThanOrEqual(d.available ? d.capacity : 0);
  });

  it('pekar ut tekniker utan jobb och lediga tider', () => {
    const s = firm([tech('a', 'Solna'), tech('b', 'Solna')]);
    const r = capacityReport(withJob(s, 'Ringvägen 3, Solna'), MON);
    expect(r.idleNext.sort()).toEqual(['a', 'b']);
    expect(r.waiting.length).toBe(1);
    expect(r.slots.length).toBeGreaterThan(0);
    expect(r.slots[0].typeIds).toContain('service');
  });
});
