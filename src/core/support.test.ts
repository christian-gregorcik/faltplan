import { describe, expect, it } from 'vitest';
import { checkOrg } from './ops/checks';
import { ANOMALIES, demoOrg } from './ops/demoPlatform';
import type { OrgData } from './ops/types';
import {
  ACTIONS,
  activeGrant,
  describe as describeChanges,
  hasAccess,
  missingParam,
  preview,
  snapshotOf,
  suggestFor,
  undo,
  type Grant,
} from './support';
import { createJob } from './jobs';
import { applyPlan } from './plan';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T05:30:00+01:00');
const CTX = { today: TODAY, nowMin: 330, now: NOW };

const indexOf = (anomaly: string) => Number(Object.entries(ANOMALIES).find(([, a]) => a === anomaly)![0]);

/** Kör det första förslaget för fyndet och kontrollerar firman igen. */
function fix(anomaly: string, code: RegExp, params: Record<string, unknown> = {}) {
  const org = demoOrg(indexOf(anomaly), TODAY, NOW);
  const finding = checkOrg(org, TODAY, NOW).findings.find((f) => code.test(f.code))!;
  expect(finding, anomaly).toBeDefined();
  const [first] = suggestFor(finding, org.state, TODAY);
  expect(first, `inget förslag för ${finding.code}`).toBeDefined();
  const p = preview(org.state, first.action, { ...first.params, ...params }, CTX);
  const after: OrgData = { ...org, state: p.next };
  return { org, p, first, after: checkOrg(after, TODAY, NOW).findings, finding };
}

describe('supportens åtgärder', () => {
  it('rättar ett jobb hos en tekniker vars behörighet har gått ut', () => {
    const { after, first, p } = fix('expired_certificate', /^schema_unqualified$/);
    expect(first.action).toBe('move_jobs');
    expect(after.some((f) => f.code === 'schema_unqualified')).toBe(false);
    expect(p.changes.some((c) => c.includes('upplåst'))).toBe(true);
    // Bara de jobb som gällde fyndet flyttas.
    expect(p.changes.filter((c) => c.includes('→')).length).toBe(first.params.jobIds!.length);
  });

  it('förlänger en behörighet som har förnyats', () => {
    const { after, first } = fix('expired_certificate', /^cert_/);
    expect(first.action).toBe('extend_skill');
    expect(after.some((f) => f.code.startsWith('cert_') || f.code === 'schema_unqualified')).toBe(false);
  });

  it('löser upp en dubbelbokning', () => {
    const { after } = fix('imported_overlap', /^schema_overlap$/);
    expect(after.some((f) => f.code === 'schema_overlap')).toBe(false);
  });

  it('justerar standardtiden när jobben tar längre tid än planerat', () => {
    const { after, p } = fix('estimate_drift', /^estimate_/);
    expect(after.some((f) => f.code.startsWith('estimate_'))).toBe(false);
    expect(p.changes.some((c) => c.includes('standardtid'))).toBe(true);
  });

  it('rättar en adress som saknar position', () => {
    const { after, finding } = fix('missing_addresses', /^data_no_position$/, {
      address: 'Storgatan 1, Sollentuna',
    });
    expect(after.find((f) => f.code === 'data_no_position')?.title ?? '').not.toBe(finding.title);
  });

  it('planerar längre fram när jobben inte får plats', () => {
    const { after, finding } = fix('overbooked', /^plan_unplanned$/);
    const before = Number(finding.title.match(/\d+/)![0]);
    const left = Number(after.find((f) => f.code === 'plan_unplanned')?.title.match(/\d+/)?.[0] ?? 0);
    expect(left).toBeLessThan(before);
  });

  it('flyttar en sjuk teknikers jobb, även de som kunden redan fått tid för', () => {
    const org = demoOrg(2, TODAY, NOW);
    const visit = org.state.jobs.flatMap((j) => j.assignment?.visits ?? []).find((v) => v.date === TODAY);
    expect(visit).toBeDefined();
    const techId = visit!.techIds[0];
    const p = preview(org.state, 'absence', { techId, date: TODAY }, CTX);
    const stillThere = p.next.jobs.filter(
      (j) =>
        j.status === 'planerad' &&
        j.assignment?.visits.some((v) => v.date === TODAY && v.techIds.includes(techId)),
    );
    expect(stillThere).toEqual([]);
    expect(p.changes.some((c) => c.includes('frånvarande'))).toBe(true);
  });

  it('kan ångras, men skriver aldrig över det som ändrats efteråt', () => {
    const org = demoOrg(indexOf('estimate_drift'), TODAY, NOW);
    const p = preview(org.state, 'horizon', { days: 20 }, CTX);
    expect(undo(p.next, p.snapshot).state).toEqual(org.state);

    const later = { ...p.next, jobs: p.next.jobs.map((j, i) => (i === 0 ? { ...j, notes: 'nytt' } : j)) };
    const touched = Object.keys(p.snapshot.jobs).includes(later.jobs[0].id);
    const r = undo(later, p.snapshot);
    expect(r.state.settings.horizonDays).toBe(org.state.settings.horizonDays);
    if (touched) expect(r.skipped).toHaveLength(1);
    expect(r.state.jobs[0].notes).toBe('nytt');
  });

  it('säger vad som saknas innan något körs', () => {
    expect(missingParam(ACTIONS.fix_address, { jobId: 'x', address: '' })).toBe('Skriv adressen');
    expect(missingParam(ACTIONS.extend_skill, { techId: 't1', skill: 'el', date: '2027-01-01' })).toBeNull();
  });

  it('visar aldrig kundens namn eller adress i ändringarna', () => {
    const org = demoOrg(indexOf('overbooked'), TODAY, NOW);
    const p = preview(org.state, 'horizon', { days: 20 }, CTX);
    const text = p.changes.join('\n');
    for (const j of org.state.jobs) {
      expect(text.includes(j.customer.name)).toBe(false);
      expect(text.includes(j.address.text)).toBe(false);
    }
  });
});

describe('supportens tillgång', () => {
  const grant = (until: string, revokedAt?: string): Grant => ({
    id: 'g',
    orgId: 'o',
    from: '2026-12-07T00:00:00.000Z',
    until,
    reason: 'Ärende',
    revokedAt,
  });

  it('gäller under den tid firman har gett, och aldrig efter', () => {
    expect(hasAccess('vid-arende', [grant('2026-12-08T00:00:00.000Z')], 'o', NOW)).toBe(true);
    expect(hasAccess('vid-arende', [grant('2026-12-07T01:00:00.000Z')], 'o', NOW)).toBe(false);
    expect(
      hasAccess('vid-arende', [grant('2026-12-08T00:00:00.000Z', '2026-12-07T03:00:00.000Z')], 'o', NOW),
    ).toBe(false);
    expect(activeGrant([grant('2026-12-08T00:00:00.000Z')], 'annan', NOW)).toBeUndefined();
  });

  it('gäller alltid om firman har valt det', () => {
    expect(hasAccess('alltid', [], 'o', NOW)).toBe(true);
    expect(hasAccess('av', [], 'o', NOW)).toBe(false);
  });
});

describe('planerarens ändringar', () => {
  it('beskriver ett nytt jobb och ett handflyttat först, och går att ångra', () => {
    const org = demoOrg(0, TODAY, NOW);
    const before = org.state;
    const { job, seq } = createJob(before, {
      typeId: 'service',
      customerName: 'Ny',
      address: 'Storgatan 3, Solna',
    });
    const planned = applyPlan(
      { ...before, seq, jobs: [...before.jobs, job] },
      { from: TODAY, nowMin: 330 },
    ).state;
    const snap = snapshotOf(before, planned);
    const lines = describeChanges(snap, planned);
    expect(lines[0]).toMatch(new RegExp(`^${job.ref}: nytt jobb, `));
    // Rubriken visar aldrig kundens namn.
    expect(lines.join(' ')).not.toContain('Ny ');
    const back = undo(planned, snap).state;
    expect(back.jobs.some((j) => j.id === job.id)).toBe(false);
  });
});
