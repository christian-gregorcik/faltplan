import { describe, expect, it } from 'vitest';
import { parseBackup } from './importFile';
import { demoState } from './jobs';
import { applyPlan } from './plan';

const backup = () => applyPlan(demoState('2026-12-07'), { from: '2026-12-07' }).state;

describe('säkerhetskopian', () => {
  it('läser in en kopia som appen själv har skrivit', () => {
    const s = backup();
    const r = parseBackup(JSON.stringify(s));
    expect(typeof r).toBe('object');
    expect((r as typeof s).jobs.length).toBe(s.jobs.length);
  });

  it('nekar trasiga och påhittade filer med en begriplig mening', () => {
    expect(parseBackup('inte json')).toMatch(/inte en säkerhetskopia/);
    expect(parseBackup('{"version":2}')).toMatch(/inte en säkerhetskopia/);
    const s = backup();
    const noType = { ...s, jobs: s.jobs.map((j, i) => (i === 0 ? { ...j, typeId: 'finns-inte' } : j)) };
    expect(parseBackup(JSON.stringify(noType))).toMatch(/jobbtyp som inte finns/);
    const planned = s.jobs.find((j) => j.assignment)!;
    const ghost = {
      ...s,
      jobs: s.jobs.map((j) =>
        j.id === planned.id
          ? {
              ...j,
              assignment: { ...j.assignment!, visits: [{ ...j.assignment!.visits[0], techIds: ['spöke'] }] },
            }
          : j,
      ),
    };
    expect(parseBackup(JSON.stringify(ghost))).toMatch(/tekniker som inte finns/);
    const twice = { ...s, jobs: [...s.jobs, s.jobs[0]] };
    expect(parseBackup(JSON.stringify(twice))).toMatch(/två gånger/);
  });
});
