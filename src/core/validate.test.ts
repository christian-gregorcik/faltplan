import { describe, expect, it } from 'vitest';
import { jobTimesProblem } from './validate';

const techs = [{ active: true, workStart: 420, workEnd: 960 }];
const today = '2026-12-07';

describe('kontroll av jobbets tider', () => {
  it('godtar ett vanligt jobb', () => {
    expect(
      jobTimesProblem(
        { earliest: '2026-12-08', deadline: '2026-12-20', window: { from: 480, to: 600 } },
        today,
        techs,
      ),
    ).toBe('');
  });
  it('sista datum före tidigaste', () => {
    expect(jobTimesProblem({ earliest: '2026-12-10', deadline: '2026-12-09' }, today, techs)).toMatch(
      /före tidigaste/,
    );
  });
  it('sista datum som redan passerat, men bara om det ändrats', () => {
    expect(jobTimesProblem({ deadline: '2026-12-01' }, today, techs)).toMatch(/passerat/);
    expect(jobTimesProblem({ deadline: '2026-12-01' }, today, techs, { deadline: '2026-12-01' })).toBe('');
  });
  it('tidsfönster utanför arbetstiden', () => {
    expect(jobTimesProblem({ window: { from: 18 * 60, to: 20 * 60 } }, today, techs)).toMatch(
      /utanför arbetstiden \(07:00–16:00\)/,
    );
    expect(jobTimesProblem({ window: { from: 5 * 60, to: 6 * 60 } }, today, techs)).toMatch(/utanför/);
    expect(jobTimesProblem({ window: { from: 15 * 60, to: 17 * 60 } }, today, techs)).toBe('');
  });
  it('egen tid: noll och en extra nolla', () => {
    expect(jobTimesProblem({ manualMinutes: 0 }, today, techs)).toMatch(/minst 15/);
    expect(jobTimesProblem({ manualMinutes: 24000 }, today, techs)).toMatch(/orimligt/);
    expect(jobTimesProblem({ manualMinutes: 240 }, today, techs)).toBe('');
  });
});
