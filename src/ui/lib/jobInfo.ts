import { officeOf } from '../../core/scheduler/timing';
import type { AppState, ISODate, Job, Settings, Technician } from '../../core/types';

export function jobTitle(state: AppState, job: Job) {
  const t = state.jobTypes.find((x) => x.id === job.typeId);
  return { type: t, icon: t?.icon ?? '🧰', name: t?.short ?? 'Jobb', color: t?.color ?? '#555' };
}

export function jobsOn(state: AppState, date: ISODate) {
  return state.jobs.filter(
    (j) => j.status !== 'avbokad' && j.assignment?.visits.some((v) => v.date === date),
  );
}

export function placeOf(job: Job) {
  return job.address.place ?? job.address.text.split(',').pop()?.trim() ?? '';
}

/**
 * Hur dagens slut beskrivs. Den som utgår från firmans lager åker tillbaka dit, inte hem.
 * `trip` står efter restiden ("25 min hem"), `at` före klockslaget ("hemma 15:40").
 */
export function dayEnd(tech: Technician, settings: Settings): { trip: string; at: string } {
  const office = officeOf(tech, settings);
  if (office) return { trip: 'tillbaka', at: `tillbaka i ${office.place ?? 'lagret'}` };
  return { trip: 'hem', at: 'hemma' };
}
