import { describe, expect, it } from 'vitest';
import { jobToRow, techToRow, typeToRow } from '../../data/rows';
import { assembleOrgs, reportSubject, reportToChat } from '../../server/morningReport';
import { DEFAULT_JOB_TYPES, validSkills } from '../catalog';
import { withPosition } from '../geo';
import { applyPlan, createJob, emptyState } from '../jobs';
import type { AppState, Technician } from '../types';
import { checkOrg } from './checks';
import { ANOMALIES, DEMO_ORG_COUNT, demoOrg } from './demoPlatform';
import { buildMorningReport, count, reportToMarkdown } from './report';
import type { OrgData } from './types';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T05:30:00+01:00');

// Demofirmorna är deterministiska: samma datum ger samma firmor.
const orgs: OrgData[] = Array.from({ length: DEMO_ORG_COUNT }, (_, i) => demoOrg(i, TODAY, NOW));
const report = buildMorningReport(orgs, TODAY, NOW);

/** Vad kontrollerna ska hitta i varje firma med en inlagd avvikelse. */
const EXPECTED: Record<string, { code: RegExp; severity?: 'kritisk' | 'varning' }> = {
  calendar_spike: { code: /^error_calendar_sync_failed$/, severity: 'kritisk' },
  expired_certificate: { code: /^schema_unqualified$/, severity: 'kritisk' },
  imported_overlap: { code: /^schema_overlap$/, severity: 'kritisk' },
  estimate_drift: { code: /^estimate_/, severity: 'varning' },
  inactive: { code: /^usage_inactive$/, severity: 'varning' },
  checklist_gaps: { code: /^checklist_incomplete$/, severity: 'varning' },
  no_heat_pump_crew: { code: /^data_no_crew$/, severity: 'kritisk' },
  slow_planning: { code: /^plan_slow$/, severity: 'varning' },
  missing_addresses: { code: /^data_no_position$/, severity: 'varning' },
  overbooked: { code: /^plan_(unplanned|fully_booked)$/ },
  certificate_expiring: { code: /^cert_/, severity: 'varning' },
  idle_techs: { code: /^plan_idle$/, severity: 'varning' },
};

describe('morgonrapportens kontroller', () => {
  for (const [index, anomaly] of Object.entries(ANOMALIES)) {
    it(`hittar avvikelsen ${anomaly}`, () => {
      const org = orgs[Number(index)];
      const { findings } = checkOrg(org, TODAY, NOW);
      const want = EXPECTED[anomaly];
      const hit = findings.find((f) => want.code.test(f.code));
      expect(hit, `${org.name}: ${findings.map((f) => f.code).join(', ')}`).toBeDefined();
      if (want.severity) expect(hit!.severity).toBe(want.severity);
    });
  }

  it('larmar inte kritiskt om firmor utan avvikelse', () => {
    const calm = orgs.filter((_, i) => !ANOMALIES[i]);
    for (const org of calm) {
      const critical = checkOrg(org, TODAY, NOW).findings.filter((f) => f.severity === 'kritisk');
      expect(critical.map((f) => `${org.name}: ${f.code}`)).toEqual([]);
    }
  });

  it('ger högst tre saker att göra idag, kritiska först och högst en per firma', () => {
    expect(report.top.length).toBeLessThanOrEqual(3);
    expect(new Set(report.top.map((f) => f.orgId)).size).toBe(report.top.length);
    const ranks = report.top.map((f) => (f.severity === 'kritisk' ? 0 : 1));
    expect([...ranks].sort()).toEqual(ranks);
    expect(report.top.every((f) => f.severity !== 'info')).toBe(true);
  });

  it('räknar ihop rätt', () => {
    const t = report.totals;
    expect(t.red + t.yellow + t.green).toBe(DEMO_ORG_COUNT);
    expect(report.errorTrend).toHaveLength(14);
    expect(report.errorTrend[report.errorTrend.length - 1].date).toBe(TODAY);
  });

  it('läcker aldrig kunduppgifter i rapporten, mejlet eller chattmeddelandet', () => {
    const secrets = new Set<string>();
    for (const org of orgs)
      for (const j of org.state.jobs) {
        secrets.add(j.customer.name);
        if (j.customer.phone) secrets.add(j.customer.phone);
        if (j.customer.email) secrets.add(j.customer.email);
        secrets.add(j.address.text);
      }
    expect(secrets.size).toBeGreaterThan(100);
    const outputs = [
      JSON.stringify(report),
      reportToMarkdown(report),
      reportToChat(report),
      reportSubject(report),
    ];
    for (const text of outputs) for (const s of secrets) expect(text.includes(s), s).toBe(false);
  });
});

describe('serverns morgonrapport', () => {
  it('ger samma rapport från databasens rader som appen ger från sin egen data', () => {
    const uuid = (i: number) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
    const rows = {
      organizations: [] as Record<string, unknown>[],
      technicians: [] as Record<string, unknown>[],
      jobTypes: [] as Record<string, unknown>[],
      jobs: [] as Record<string, unknown>[],
      appEvents: [] as Record<string, unknown>[],
      planRuns: [] as Record<string, unknown>[],
      travelLegs: [],
    };
    orgs.forEach((o, i) => {
      const id = uuid(i);
      const { companyName: _name, ...settings } = o.state.settings;
      rows.organizations.push({ id, name: o.name, settings, partners: o.state.partners, seq: o.state.seq });
      o.state.techs.forEach((t) => rows.technicians.push(techToRow(id, t)));
      o.state.jobTypes.forEach((t, k) => rows.jobTypes.push(typeToRow(id, t, k)));
      o.state.jobs.forEach((j) => rows.jobs.push({ ...jobToRow(id, j), updated_at: o.lastActiveAt }));
      o.events.forEach((e) => rows.appEvents.push({ org_id: id, ...e }));
      o.planRuns.forEach((r) => rows.planRuns.push({ org_id: id, ...r, travel_min: r.travelMin }));
    });

    const server = buildMorningReport(assembleOrgs(rows), TODAY, NOW);
    const summary = (r: typeof report) =>
      r.orgs.map((o) => `${o.orgName} ${o.status} ${o.findings.map((f) => f.code).join(',')}`).sort();
    expect(summary(server)).toEqual(summary(report));
    expect(server.top.map((f) => f.code)).toEqual(report.top.map((f) => f.code));
  });

  it('skriver ämnesraden efter det allvarligaste', () => {
    expect(reportSubject(report)).toMatch(
      /^Fältplan morgonrapport 2026-12-07: \d+ (kritiskt fynd|kritiska fynd)$/,
    );
  });

  it('skriver ental och flertal rätt', () => {
    const one = { ...report, totals: { ...report.totals, critical: 0, warnings: 1 } };
    expect(reportSubject(one)).toBe('Fältplan morgonrapport 2026-12-07: 1 varning');
    expect(count(2, 'varning', 'varningar')).toBe('2 varningar');
    expect(count(1, 'firma', 'firmor')).toBe('1 firma');
  });
});

describe('behörigheter som går ut', () => {
  const tech = (id: string, extra: Partial<Technician> = {}): Technician => ({
    id,
    name: id,
    color: '#000',
    skills: ['el', 'batteri'],
    home: withPosition('Sundbyberg'),
    workStart: 420,
    workEnd: 960,
    workDays: [1, 2, 3, 4, 5],
    absences: [],
    active: true,
    ...extra,
  });

  function withBatteryJob(techs: Technician[]): AppState {
    const s: AppState = { ...emptyState(), techs, jobTypes: DEFAULT_JOB_TYPES };
    const r = createJob(s, { typeId: 'batteri', customerName: 'K', address: 'Nacka' });
    return { ...s, jobs: [r.job], seq: r.seq };
  }

  it('räknar en behörighet som giltig till och med sista dagen', () => {
    const t = tech('a', { skillExpiry: { batteri: '2026-12-07' } });
    expect(validSkills(t, '2026-12-07')).toEqual(['el', 'batteri']);
    expect(validSkills(t, '2026-12-08')).toEqual(['el']);
  });

  it('ger inte jobb till en tekniker vars behörighet har gått ut', () => {
    const s = withBatteryJob([tech('a', { skillExpiry: { batteri: '2026-12-01' } }), tech('b')]);
    const out = applyPlan(s, { from: TODAY }).state;
    expect(out.jobs[0].assignment!.visits[0].techIds).toEqual(['b']);
  });

  it('lämnar jobbet oplanerat om ingen har giltig behörighet', () => {
    const s = withBatteryJob([tech('a', { skillExpiry: { batteri: '2026-12-01' } })]);
    const out = applyPlan(s, { from: TODAY }).state;
    expect(out.jobs[0].assignment).toBeUndefined();
    expect(out.jobs[0].unplannedReason).toBeTruthy();
  });
});

describe('kontrollerna i detalj', () => {
  const tech = (id: string, skills: string[], extra: Partial<Technician> = {}): Technician => ({
    id,
    name: id,
    color: '#000',
    skills,
    home: withPosition('Sundbyberg'),
    workStart: 420,
    workEnd: 960,
    workDays: [1, 2, 3, 4, 5],
    absences: [],
    active: true,
    ...extra,
  });

  /** En firma med jobb som redan har tider, så att kontrollerna ser exakt det vi lägger in. */
  function orgWith(
    techs: Technician[],
    visits: { type: string; days: string[]; start: number; end: number }[],
  ) {
    let s: AppState = { ...emptyState(), techs, jobTypes: DEFAULT_JOB_TYPES };
    for (const v of visits) {
      const r = createJob(s, { typeId: v.type, customerName: 'K', address: 'Nacka' });
      const job = {
        ...r.job,
        status: 'planerad' as const,
        locked: true,
        assignment: {
          visits: v.days.map((date, part) => ({
            techIds: [techs[0].id],
            date,
            start: v.start,
            end: v.end,
            travelBefore: 0,
            kmBefore: 0,
            part,
            parts: v.days.length,
          })),
          plannedAt: NOW.toISOString(),
        },
      };
      s = { ...s, jobs: [...s.jobs, job], seq: r.seq };
    }
    const org: OrgData = { id: 'x', name: 'Testfirman', state: s, events: [], planRuns: [] };
    return checkOrg(org, TODAY, NOW).findings;
  }

  it('hittar en dubbelbokning som ett långt besök annars döljer', () => {
    // 08–12, 09–10 och 10:30–11. Det tredje krockar bara med det första.
    const findings = orgWith(
      [tech('a', ['el'])],
      [
        { type: 'besok', days: [TODAY], start: 480, end: 720 },
        { type: 'besok', days: [TODAY], start: 540, end: 600 },
        { type: 'besok', days: [TODAY], start: 630, end: 660 },
      ],
    );
    const overlap = findings.find((f) => f.code === 'schema_overlap')!;
    expect(overlap.title).toBe('Dubbelbokning (2)');
    // Överlappet är så långt som det kortare besöket, inte till slutet av det långa.
    expect(overlap.detail).toContain('(60 min)');
    expect(overlap.detail).toContain('(30 min)');
  });

  it('ser att en behörighet går ut mitt i ett flerdagarsjobb', () => {
    const days = [TODAY, '2026-12-08', '2026-12-09'];
    const findings = orgWith(
      [tech('a', ['el', 'batteri'], { skillExpiry: { batteri: '2026-12-08' } })],
      [{ type: 'batteri', days, start: 480, end: 720 }],
    );
    const hit = findings.filter((f) => f.code === 'schema_unqualified');
    expect(hit).toHaveLength(1);
    expect(hit[0].title).toBe('Jobb hos tekniker utan behörighet (1)');
  });

  it('räknar ett eller två jobb som inte får plats som en vanlig kö', () => {
    const s: AppState = { ...emptyState(), techs: [tech('a', ['el'])], jobTypes: DEFAULT_JOB_TYPES };
    const r = createJob(s, { typeId: 'batteri', customerName: 'K', address: 'Nacka' });
    const org: OrgData = {
      id: 'x',
      name: 'Testfirman',
      state: { ...s, jobs: [{ ...r.job, unplannedReason: 'Ingen har behörighet.' }], seq: r.seq },
      events: [],
      planRuns: [],
    };
    expect(checkOrg(org, TODAY, NOW).findings.find((f) => f.code === 'plan_unplanned')!.severity).toBe(
      'info',
    );
  });
});
