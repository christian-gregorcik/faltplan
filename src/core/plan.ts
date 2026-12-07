// Planera och skriv tillbaka resultatet på jobben. Egen fil utan den inbyggda vägdatan, så att den
// kan köras i en egen tråd (ui/planWorker.ts) utan att dra med sig hela kartdatan.

import { isStale, planAll, type PlanOptions, type PlanResult } from './scheduler';
import type { AppState, Job } from './types';

/** Kör planeraren och skriver tillbaka resultatet i en ny state. */
export function applyPlan(state: AppState, opts: PlanOptions): { state: AppState; result: PlanResult } {
  const result = planAll(state, opts);
  const now = new Date().toISOString();
  const unplanned = new Map(result.unplanned.map((u) => [u.jobId, u.reason]));
  const jobs = state.jobs.map((j): Job => {
    const planned = result.assignments.get(j.id);
    // Ett påbörjat flerdagarsjobb behåller sina dagar före idag som historik.
    const past =
      j.status === 'pagar' || j.status === 'klar'
        ? (j.assignment?.visits ?? []).filter((v) => v.date < opts.from)
        : [];
    const visits = planned
      ? [...past, ...planned.filter((v) => !past.some((p) => p.part === v.part))].sort(
          (a, b) => a.part - b.part,
        )
      : undefined;
    if (visits) {
      const changed =
        JSON.stringify(j.assignment?.visits.map((v) => [v.techIds, v.date, v.start])) !==
        JSON.stringify(visits.map((v) => [v.techIds, v.date, v.start]));
      const stale = isStale(j, opts.from);
      return {
        ...j,
        ...(stale
          ? { locked: false, pin: undefined, log: [...j.log, { at: now, text: 'Missad tid, planerat om' }] }
          : {}),
        status: j.status === 'ny' ? 'planerad' : j.status,
        assignment: {
          visits,
          late: result.late.has(j.id),
          plannedAt: changed ? now : (j.assignment?.plannedAt ?? now),
        },
        unplannedReason: undefined,
      };
    }
    if (unplanned.has(j.id)) {
      return {
        ...j,
        status: j.status === 'planerad' ? 'ny' : j.status,
        assignment: undefined,
        unplannedReason: unplanned.get(j.id),
      };
    }
    // Jobb vars alla besök ligger före idag behåller sin historik.
    return j;
  });
  return { state: { ...state, jobs }, result };
}
