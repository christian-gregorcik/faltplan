import { describe, expect, it } from 'vitest';
import { fromRows, toRows } from '../data/rows';
import { DEFAULT_JOB_TYPES } from './catalog';
import { createJob, emptyState } from './jobs';
import { baseOf, fingerprint, merge, pendingKeys, type Rows } from './sync';
import type { AppState, Job } from './types';

/** En firma med två jobb, i synk med servern. */
function start() {
  let s: AppState = { ...emptyState(), jobTypes: DEFAULT_JOB_TYPES };
  for (const name of ['A', 'B']) {
    const r = createJob(s, { typeId: 'batteri', customerName: name, address: 'Nacka' });
    s = { ...s, jobs: [...s.jobs, r.job], seq: r.seq };
  }
  const rows = toRows(s);
  return { state: s, rows, base: baseOf(rows), a: s.jobs[0], b: s.jobs[1] };
}

const edit = (rows: Rows, job: Job, patch: Partial<Job>): Rows => {
  const s = fromRows(rows);
  return toRows({ ...s, jobs: s.jobs.map((j) => (j.id === job.id ? { ...j, ...patch } : j)) });
};

const jobOf = (rows: Rows, job: Job) => fromRows(rows).jobs.find((j) => j.id === job.id)!;

describe('synken', () => {
  it('skickar det som bara ändrats på enheten', () => {
    const { rows, base, a } = start();
    const local = edit(rows, a, { notes: 'Ring innan' });
    const m = merge(base, local, rows, 'planerare');
    expect(Object.keys(m.upsert)).toEqual([`j:${a.id}`]);
    expect(jobOf(m.rows, a).notes).toBe('Ring innan');
    expect(m.conflicts).toEqual([]);
  });

  it('tar in det som bara ändrats på servern, utan att skicka något', () => {
    const { rows, base, a } = start();
    const remote = edit(rows, a, { priority: 1 });
    const m = merge(base, rows, remote, 'planerare');
    expect(m.upsert).toEqual({});
    expect(jobOf(m.rows, a).priority).toBe(1);
  });

  it('slår ihop olika fält som ändrats på var sitt håll', () => {
    const { rows, base, a } = start();
    const m = merge(base, edit(rows, a, { notes: 'Hund' }), edit(rows, a, { priority: 1 }), 'planerare');
    const job = jobOf(m.rows, a);
    expect([job.notes, job.priority]).toEqual(['Hund', 1]);
    expect(m.upsert[`j:${a.id}`]).toBeDefined();
    expect(m.conflicts).toEqual([]);
  });

  it('behåller varje ikryssad ruta, varje loggrad och varje foto från båda håll', () => {
    const { rows, base, a } = start();
    // Efter att jobbet skapades, vilken dag testet än körs. Fasta klockslag gick sönder när dagen kom.
    const created = Date.parse(a.log[0].at);
    const t1 = new Date(created + 3600_000).toISOString();
    const t2 = new Date(created + 7200_000).toISOString();
    const local = edit(rows, a, {
      checklist: { Jordfelsbrytare: true },
      log: [...a.log, { at: t1, text: 'Påbörjat' }],
      photos: [{ id: 'p1', at: t1, url: 'x' }],
    });
    const remote = edit(rows, a, {
      checklist: { Märkning: true },
      log: [...a.log, { at: t2, text: 'Kunden ringde' }],
      photos: [{ id: 'p2', at: t2, url: 'y' }],
    });
    const job = jobOf(merge(base, local, remote, 'tekniker').rows, a);
    expect(job.checklist).toEqual({ Jordfelsbrytare: true, Märkning: true });
    expect(job.log.map((l) => l.text)).toEqual(['Jobbet skapades', 'Påbörjat', 'Kunden ringde']);
    expect(job.photos!.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('låter utfört arbete gälla även om jobbet avbokades under tiden, och säger till', () => {
    const { rows, base, a } = start();
    const m = merge(
      base,
      edit(rows, a, { status: 'klar' }),
      edit(rows, a, { status: 'avbokad' }),
      'tekniker',
    );
    expect(jobOf(m.rows, a).status).toBe('klar');
    expect(m.conflicts[0].text).toContain('avbokades');
  });

  it('låter planerarens tid gälla över en gammal plan på teknikerns telefon, utan att larma', () => {
    const { rows, base, a } = start();
    const visit = (date: string) => ({
      visits: [
        { techIds: ['t1'], date, start: 480, end: 720, travelBefore: 0, kmBefore: 0, part: 0, parts: 1 },
      ],
      plannedAt: date,
    });
    const local = edit(rows, a, { assignment: visit('2026-12-08'), status: 'pagar' });
    const remote = edit(rows, a, { assignment: visit('2026-12-09') });
    const m = merge(base, local, remote, 'tekniker');
    const job = jobOf(m.rows, a);
    expect(job.assignment!.visits[0].date).toBe('2026-12-09');
    expect(job.status).toBe('pagar');
    expect(m.conflicts).toEqual([]);
    // Bara teknikerns fält skickas.
    expect(m.upsert[`j:${a.id}`].assignment).toEqual(remote[`j:${a.id}`].assignment);
  });

  it('säger till när två planerare har ändrat samma sak', () => {
    const { rows, base, a } = start();
    const m = merge(base, edit(rows, a, { priority: 3 }), edit(rows, a, { priority: 1 }), 'planerare');
    expect(jobOf(m.rows, a).priority).toBe(1);
    expect(m.conflicts).toHaveLength(1);
    expect(m.conflicts[0].subject).toBe(a.ref);
  });

  it('slår ihop olika inställningar som ändrats på två enheter', () => {
    const { state, rows, base } = start();
    const local = toRows({ ...state, settings: { ...state.settings, contactName: 'Sara' } });
    const remote = toRows({ ...state, settings: { ...state.settings, horizonDays: 30 } });
    const m = merge(base, local, remote, 'planerare');
    const s = fromRows(m.rows).settings;
    expect([s.contactName, s.horizonDays]).toEqual(['Sara', 30]);
    expect(m.conflicts).toEqual([]);
    expect(rows.o).toBeDefined();
  });

  it('ger ett nytt nummer när två enheter skapat samma jobbnummer offline', () => {
    const { state, base } = start();
    const mine = createJob(state, { typeId: 'batteri', customerName: 'C', address: 'Täby' });
    const theirs = createJob(state, { typeId: 'batteri', customerName: 'D', address: 'Solna' });
    expect(mine.job.ref).toBe(theirs.job.ref);
    const local = toRows({ ...state, jobs: [...state.jobs, mine.job], seq: mine.seq });
    const remote = toRows({ ...state, jobs: [...state.jobs, theirs.job], seq: theirs.seq });
    const m = merge(base, local, remote, 'planerare');
    const refs = fromRows(m.rows).jobs.map((j) => j.ref);
    expect(new Set(refs).size).toBe(4);
    expect(m.rows.o.seq).toBe(4);
    expect(m.upsert.o).toBeDefined();
    expect(m.conflicts[0].text).toContain('nytt nummer');
  });

  it('tar bort det som någon annan tog bort, och säger till om man själv hade ändrat i det', () => {
    const { rows, base, a, b } = start();
    const remote = { ...rows };
    delete remote[`j:${a.id}`];
    delete remote[`j:${b.id}`];
    const local = edit(rows, b, { notes: 'Ändrad offline' });
    const m = merge(base, local, remote, 'planerare');
    expect(m.rows[`j:${a.id}`]).toBeUndefined();
    expect(m.rows[`j:${b.id}`]).toBeUndefined();
    expect(m.conflicts.map((c) => c.subject)).toEqual([b.ref]);
  });

  it('skickar att något tagits bort på enheten', () => {
    const { rows, base, a } = start();
    const local = { ...rows };
    delete local[`j:${a.id}`];
    expect(merge(base, local, rows, 'planerare').remove).toEqual([`j:${a.id}`]);
  });

  it('räknar bara teknikerns egna ändringar som väntande', () => {
    const { rows, base, a } = start();
    expect(pendingKeys(base, edit(rows, a, { priority: 1 }), 'tekniker')).toEqual([]);
    expect(pendingKeys(base, edit(rows, a, { status: 'pagar' }), 'tekniker')).toEqual([`j:${a.id}`]);
    expect(pendingKeys(base, edit(rows, a, { priority: 1 }), 'planerare')).toEqual([`j:${a.id}`]);
  });

  it('ger samma fingeravtryck oavsett ordningen på fälten', () => {
    expect(fingerprint({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(fingerprint({ b: [1, { d: 3, c: 2 }], a: 1 }));
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
  });

  it('ger tillbaka samma data efter en tur som rader', () => {
    const { state } = start();
    expect(toRows(fromRows(toRows(state), state))).toEqual(toRows(state));
  });
});
