import { describe, expect, it, vi } from 'vitest';
import { todayISO } from '../core/dates';
import { demoState } from '../core/jobs';

// I Node finns ingen Web Worker. Tråden låtsas gå sönder direkt, så att reservvägen prövas.
vi.mock('./planWorker?worker&inline', () => ({
  default: class {
    constructor() {
      throw new Error('Worker saknas');
    }
  },
}));

describe('planClient', () => {
  it('planerar i sidan när tråden inte går att starta', async () => {
    const { planClient } = await import('./planClient');
    expect(planClient.threaded).toBe(false);
    const r = await planClient.plan(demoState(), { from: todayISO() });
    expect(r.result.unplanned).toEqual([]);
    expect(r.state.jobs.every((j) => j.assignment)).toBe(true);
  });
});
