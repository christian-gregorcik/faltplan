import type { AppState, Job, JobTask, JobType, Minutes, TaskTemplate } from './types';

export function taskMinutes(t: Pick<JobTask, 'minutes' | 'perUnit' | 'qty'>): Minutes {
  return Math.max(0, t.minutes + (t.perUnit ?? 0) * (t.qty ?? 0));
}

/** Tid på plats (klocktid för hela arbetslaget). Avrundas uppåt till närmaste 5 minuter. */
export function estimateMinutes(job: Pick<Job, 'tasks' | 'manualMinutes'>): Minutes {
  if (job.manualMinutes && job.manualMinutes > 0) return job.manualMinutes;
  const sum = job.tasks.reduce((s, t) => s + taskMinutes(t), 0);
  return Math.max(15, Math.ceil(sum / 5) * 5);
}

export function tasksFromType(type: JobType, qty?: Record<string, number>): JobTask[] {
  return type.tasks.map((t) => ({
    id: t.id,
    label: t.label,
    minutes: t.minutes,
    unit: t.unit,
    perUnit: t.perUnit,
    qty: t.unit ? (qty?.[t.id] ?? t.defaultQty ?? 1) : 0,
  }));
}

/** Första mängdstyrda momentet, t.ex. antal paneler. Används i enkla formulär. */
export interface TypeStats {
  typeId: string;
  n: number;
  avgEstimate: Minutes;
  avgActual: Minutes;
  /** Faktisk tid delat med uppskattad. Över 1 betyder att jobben tar längre tid än planerat. */
  factor: number;
}

/**
 * Jämför uppskattad tid med faktisk tid för avslutade jobb. Har en jobbtyp justerats räknas bara
 * jobb som avslutades efter det, annars skulle gamla jobb fortsätta säga att tiden är fel.
 */
export function actualVsEstimate(jobs: Job[], types: JobType[] = []): TypeStats[] {
  const calibrated = new Map(types.map((t) => [t.id, t.calibratedAt]));
  const by = new Map<string, { e: number; a: number; n: number }>();
  for (const j of jobs) {
    if (j.status !== 'klar' || !j.startedAt || !j.finishedAt) continue;
    const since = calibrated.get(j.typeId);
    if (since && j.finishedAt <= since) continue;
    const actual = (Date.parse(j.finishedAt) - Date.parse(j.startedAt)) / 60000;
    // Flerdagarsjobb och orimliga tider hoppas över.
    if (!(actual > 5 && actual < 14 * 60)) continue;
    const cur = by.get(j.typeId) ?? { e: 0, a: 0, n: 0 };
    cur.e += estimateMinutes(j);
    cur.a += actual;
    cur.n += 1;
    by.set(j.typeId, cur);
  }
  return [...by.entries()].map(([typeId, v]) => ({
    typeId,
    n: v.n,
    avgEstimate: Math.round(v.e / v.n),
    avgActual: Math.round(v.a / v.n),
    factor: Math.round((v.a / v.e) * 100) / 100,
  }));
}

function scale<T extends Pick<TaskTemplate, 'minutes' | 'perUnit'>>(tasks: T[], factor: number): T[] {
  return tasks.map((t) => ({
    ...t,
    minutes: Math.round(t.minutes * factor),
    perUnit: t.perUnit ? Math.round(t.perUnit * factor * 10) / 10 : t.perUnit,
  }));
}

/**
 * Justerar standardtiderna för en jobbtyp med en faktor, t.ex. 1,33 när jobben tar en tredjedel
 * längre tid. Öppna jobb av typen som inte har börjat och inte har en egen tid följer med, så att
 * planeringen räknar rätt direkt.
 */
export function calibrate(state: AppState, typeId: string, factor: number, at: string): AppState {
  return {
    ...state,
    jobTypes: state.jobTypes.map((t) =>
      t.id === typeId ? { ...t, tasks: scale(t.tasks, factor), calibratedAt: at } : t,
    ),
    jobs: state.jobs.map((j) =>
      j.typeId === typeId &&
      (j.status === 'ny' || j.status === 'planerad') &&
      !j.startedAt &&
      !j.manualMinutes
        ? { ...j, tasks: scale(j.tasks, factor) }
        : j,
    ),
  };
}
