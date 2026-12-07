import { describe, expect, it } from 'vitest';
import { dayLegs } from './roadLegs';
import { pointKey } from './routing';
import { demoState } from './jobs';
import type { AppState, Job } from './types';

const P = (lat: number, lng: number) => ({ lat, lng });
const HOME = P(59.4, 17.9);
const A = P(59.33, 18.06);
const B = P(59.35, 18.1);

function state(jobs: Partial<Job>[]): AppState {
  const s = demoState('2026-12-07');
  const tech = { ...s.techs[0], id: 't1', active: true, home: { text: 'Hem 1, Solna', pos: HOME } };
  delete (tech as { fromBase?: boolean }).fromBase;
  return {
    ...s,
    techs: [tech],
    jobs: jobs.map((j, i) => ({ ...s.jobs[0], id: `j${i}`, status: 'planerad', ...j }) as Job),
  };
}
const visit = (start: number, end: number, date = '2026-12-08') => ({
  techIds: ['t1'],
  date,
  start,
  end,
  travelBefore: 20,
  kmBefore: 10,
  part: 0,
  parts: 1,
});

describe('dagens sträckor', () => {
  it('hemifrån, mellan jobben och hem, i tidsordning', () => {
    const s = state([
      { address: { text: 'B', pos: B }, assignment: { visits: [visit(600, 660)], plannedAt: '' } },
      { address: { text: 'A', pos: A }, assignment: { visits: [visit(480, 540)], plannedAt: '' } },
    ]);
    const legs = dayLegs(s, '2026-12-08');
    expect(legs.map((l) => `${pointKey(l.from)}>${pointKey(l.to)}@${l.depart}`)).toEqual([
      `${pointKey(HOME)}>${pointKey(A)}@460`,
      `${pointKey(A)}>${pointKey(B)}@540`,
      `${pointKey(B)}>${pointKey(HOME)}@660`,
    ]);
  });

  it('andra dagar, avbokade jobb och jobb utan position räknas inte', () => {
    const s = state([
      {
        address: { text: 'A', pos: A },
        assignment: { visits: [visit(480, 540, '2026-12-09')], plannedAt: '' },
      },
      {
        status: 'avbokad',
        address: { text: 'B', pos: B },
        assignment: { visits: [visit(480, 540)], plannedAt: '' },
      },
      { address: { text: 'Okänd' }, assignment: { visits: [visit(600, 660)], plannedAt: '' } },
    ]);
    expect(dayLegs(s, '2026-12-08')).toEqual([]);
  });
});

describe('Googles restider ovanpå vägnätet', () => {
  it('går före vägnätet och får inget eget trafikpåslag', async () => {
    const { TravelCache } = await import('./routing');
    const c = new TravelCache();
    c.addMatrix([A], [B], { min: [[10]], km: [[5]] });
    expect(c.get(A, B)).toEqual({ min: 10, km: 5 });
    c.setExact(A, B, { min: 17, km: 5.2 });
    expect(c.get(A, B)).toEqual({ min: 17, km: 5.2, traffic: true });
    // Vägnätet skriver inte över Google, och Google syns inte för andra sträckor.
    c.addMatrix([A], [B], { min: [[9]], km: [[5]] });
    expect(c.get(A, B)?.min).toBe(17);
    expect(c.isExact(B, A)).toBe(false);
    // Planeringens tråd får dem som en egen lista.
    const d = new TravelCache();
    d.loadExact(c.exactJSON());
    expect(d.get(A, B)).toEqual({ min: 17, km: 5.2, traffic: true });
  });

  it('restiden räknas utan trafikfaktor men med tid för parkering', async () => {
    const { travel } = await import('./geo');
    const { travelCache } = await import('./routing');
    const settings = { ...demoState('2026-12-07').settings, trafficFactor: 1.5, stopBufferMin: 5 };
    travelCache.loadExact([]);
    travelCache.addMatrix([A], [B], { min: [[10]], km: [[5]] });
    expect(travel(A, B, settings).min).toBe(20);
    travelCache.setExact(A, B, { min: 18, km: 5 });
    expect(travel(A, B, settings)).toEqual({ min: 23, km: 5, traffic: true });
    travelCache.loadExact([]);
  });
});
