import { afterEach, describe, expect, it } from 'vitest';
import { todayISO } from '../core/dates';
import { demoState } from '../core/jobs';
import { RoadLegsUnavailable } from '../core/roadLegs';
import { travelCache } from '../core/routing';
import type { AppState, Job } from '../core/types';
import { refreshTrafficLegs, resetTrafficLegs } from './trafficLegs';

const HOME = { lat: 59.4, lng: 17.9 };
const A = { lat: 59.33, lng: 18.06 };

function state(): AppState {
  const s = demoState(todayISO());
  const tech = {
    ...s.techs[0],
    id: 't1',
    active: true,
    fromBase: false,
    home: { text: 'Hem 1, Solna', pos: HOME },
  };
  const job = {
    ...s.jobs[0],
    id: 'j1',
    status: 'planerad',
    address: { text: 'A 1, Stockholm', pos: A },
    assignment: {
      plannedAt: '',
      visits: [
        {
          techIds: ['t1'],
          date: todayISO(),
          start: 600,
          end: 660,
          travelBefore: 20,
          kmBefore: 9,
          part: 0,
          parts: 1,
        },
      ],
    },
  } as Job;
  return { ...s, techs: [tech], jobs: [job] };
}

afterEach(resetTrafficLegs);

describe('Googles restider för dagens rutter', () => {
  it('frågar en gång per sträcka och säger till när dagen bör planeras om', async () => {
    const s = state();
    let calls = 0;
    const fetch = async (legs: unknown[]) => {
      calls++;
      return legs.map(() => ({ min: 55, km: 12 }));
    };
    expect(await refreshTrafficLegs(s, fetch, 480)).toBe(true);
    expect(travelCache.isExact(HOME, A) && travelCache.isExact(A, HOME)).toBe(true);
    // Samma sträckor igen: inget nytt anrop och ingen ny planering.
    expect(await refreshTrafficLegs(s, fetch, 480)).toBe(false);
    expect(calls).toBe(1);
  });

  it('frågar inte om sträckor som redan har körts', async () => {
    let asked = 0;
    await refreshTrafficLegs(state(), async (legs) => ((asked = legs.length), []), 650);
    expect(asked).toBe(1); // kl 10:50 är bara hemresan kl 11:00 kvar
  });

  it('slutar fråga för dagen när Google inte går att få', async () => {
    let calls = 0;
    const fetch = async () => {
      calls++;
      throw new RoadLegsUnavailable('slut');
    };
    expect(await refreshTrafficLegs(state(), fetch, 480)).toBe(false);
    const other = state();
    other.jobs[0].address = { text: 'B 2, Stockholm', pos: { lat: 59.36, lng: 18.0 } };
    expect(await refreshTrafficLegs(other, fetch, 480)).toBe(false);
    expect(calls).toBe(1);
  });
});
