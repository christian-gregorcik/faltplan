import { describe, expect, it } from 'vitest';
import { demoState } from '../core/jobs';
import { applyPlan } from '../core/plan';
import { fromRows, rebaseState, toRows } from './rows';

const MON = '2026-12-07';

describe('rebaseState', () => {
  it('ger planen oförändrad när ingen hann ändra något under tiden', () => {
    const before = demoState();
    const planned = applyPlan(before, { from: MON }).state;
    expect(rebaseState(before, before, planned)).toBe(planned);
  });

  it('behåller en ändring som gjordes medan planeraren räknade', () => {
    const before = demoState();
    const planned = applyPlan(before, { from: MON }).state;
    // Användaren skrev en anteckning på ett jobb under tiden.
    const id = before.jobs[0].id;
    const edited = {
      ...before,
      jobs: before.jobs.map((j) => (j.id === id ? { ...j, notes: 'Ring innan' } : j)),
    };
    const merged = rebaseState(before, edited, planned);
    const job = merged.jobs.find((j) => j.id === id)!;
    expect(job.notes).toBe('Ring innan');
    // Och planens tider finns kvar.
    expect(job.assignment).toEqual(planned.jobs.find((j) => j.id === id)!.assignment);
  });

  it('för över om teknikern utgår från firmans adress', () => {
    const s = demoState();
    const back = fromRows(toRows(s), s);
    expect(back.techs.filter((t) => t.fromBase).length).toBe(s.techs.filter((t) => t.fromBase).length);
    expect(back.settings.base?.text).toBe(s.settings.base?.text);
  });
});
