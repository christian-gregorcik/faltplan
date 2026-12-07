// Flera kontor per firma, och förklaringen när en adress hamnat i fel del av landet.
import { expect, it } from 'vitest';
import { createJob, demoState } from './jobs';
import { planAll } from './scheduler';
import { todayISO } from './dates';
import type { Address } from './types';

it('förklarar en adress i fel del av landet i stället för "får inte plats"', () => {
  const s = demoState();
  const far: Address = {
    text: 'Svanvägen 12',
    pos: { lat: 63.1577, lng: 14.7123 },
    precision: 'exakt',
    place: 'Torvalla',
  };
  const { job, seq } = createJob(s, {
    typeId: 'sol',
    customerName: 'Test',
    address: 'Svanvägen 12',
    qty: {},
    priority: 2,
  } as never);
  job.address = far;
  const r = planAll({ ...s, jobs: [...s.jobs, job], seq } as never, { from: todayISO(), nowMin: 540 });
  const u = r.unplanned.find((x) => x.jobId === job.id);
  expect(u?.reason).toMatch(/ligger ca .* bort/);
});

it('kontor: en tekniker med officeId startar där', async () => {
  const { startOf } = await import('./scheduler/timing');
  const s = demoState();
  const esk: Address = {
    text: 'Kungsgatan 1, Eskilstuna',
    pos: { lat: 59.37, lng: 16.51 },
    precision: 'gata',
    place: 'Eskilstuna',
  };
  const settings = { ...s.settings, offices: [{ id: 'esk', address: esk }] };
  const t = { ...s.techs[0], fromBase: true, officeId: 'esk' };
  expect(startOf(t, settings).place).toBe('Eskilstuna');
  expect(startOf({ ...t, officeId: 'borta' }, settings).place).toBe(s.settings.base!.place);
  expect(startOf({ ...t, fromBase: false }, settings)).toBe(t.home);
});

it('ett stort jobb nära som inte får plats får inte förklaringen "för långt bort"', () => {
  const s = demoState();
  // Alla tekniker borta hela perioden: jobbet får inte plats av ett annat skäl än avståndet.
  const days = Array.from({ length: 40 }, (_, i) =>
    new Date(Date.now() + i * 864e5).toISOString().slice(0, 10),
  );
  const techs = s.techs.map((t) => ({ ...t, absences: days }));
  const { job, seq } = createJob(s, {
    typeId: 'sol',
    customerName: 'Test',
    address: 'Storgatan 1, Täby',
    qty: { panel: 40 },
    priority: 2,
  } as never);
  const r = planAll({ ...s, techs, jobs: [job], seq } as never, { from: todayISO(), nowMin: 540 });
  const u = r.unplanned.find((x) => x.jobId === job.id);
  expect(u?.reason).toBeDefined();
  expect(u?.reason).not.toMatch(/bort/);
});
