// Handflytt: planeraren väljer aldrig en ledig dag, en tekniker på semester eller en som saknar
// behörighet. En flytt för hand får inte heller göra det.
import { describe, expect, it } from 'vitest';
import { checkPin, demoState } from './jobs';
import { addDays, holidayName, todayISO, weekday } from './dates';

describe('handflytt', () => {
  const s = demoState();
  const job = s.jobs.find((j) => j.status !== 'klar' && j.crew === 1 && j.typeId === 'laddbox')!;
  const tech = s.techs.find((t) => t.skills.includes('laddbox'))!;
  let saturday = todayISO();
  while (weekday(saturday) !== 6) saturday = addDays(saturday, 1);
  // En vanlig arbetsdag efter helgen. Inte en helgdag, så att testet håller vilken vecka som helst.
  let monday = addDays(saturday, 2);
  while (weekday(monday) > 5 || holidayName(monday)) monday = addDays(monday, 1);
  const opts = { from: todayISO(), nowMin: 540 };
  const reason = (state: typeof s, techId: string, date: string, start = 600) => {
    const r = checkPin(state, job.id, { techIds: [techId], date, start }, opts);
    return r.ok ? 'ok' : r.reason;
  };

  it('nekar en lördag', () =>
    expect(reason(s, tech.id, saturday)).toMatch(/jobbar inte på lördagar|Ingen arbetar/));
  it('nekar en tekniker som är ledig', () => {
    const away = { ...s, techs: s.techs.map((t) => (t.id === tech.id ? { ...t, absences: [monday] } : t)) };
    expect(reason(away, tech.id, monday)).toMatch(/är ledig/);
  });
  it('nekar en tekniker utan behörighet', () => {
    const other = s.techs.find((t) => !t.skills.includes('laddbox'))!;
    expect(reason(s, other.id, monday)).toMatch(/saknar behörighet/);
  });
  it('nekar en tid före arbetsdagen och en dag som varit', () => {
    expect(reason(s, tech.id, monday, 6 * 60)).toMatch(/börjar sin dag/);
    expect(reason(s, tech.id, addDays(todayISO(), -1))).toMatch(/redan varit/);
  });
});
