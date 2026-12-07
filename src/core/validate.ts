// Kontroll av ett jobbs datum, tider och egen tidsuppskattning. Samma regler när ett jobb läggs in
// och när det ändras, så att formulären inte kan tycka olika.

import { fmtTime } from './dates';
import type { ISODate, Minutes, Technician } from './types';

/** Kortare än så är inte ett jobb värt en resa. */
export const MIN_MANUAL_MINUTES = 15;
/** Längre än så är troligen ett skrivfel (en extra nolla). Motsvarar fyra veckors heltid. */
export const MAX_MANUAL_MINUTES = 20 * 8 * 60;

export interface JobTimes {
  earliest?: ISODate;
  deadline?: ISODate;
  window?: { from: Minutes; to: Minutes };
  manualMinutes?: Minutes;
}

/**
 * Det första som är fel med jobbets tider, som en mening till användaren, eller tom sträng.
 * `before` är jobbet som det var sparat: ett sista datum som redan passerat godtas om det inte ändrats.
 */
export function jobTimesProblem(
  input: JobTimes,
  today: ISODate,
  techs: Pick<Technician, 'active' | 'workStart' | 'workEnd'>[],
  before?: JobTimes,
): string {
  const { earliest, deadline, window, manualMinutes } = input;
  if (earliest && deadline && deadline < earliest) return 'Sista datum ligger före tidigaste datum.';
  if (deadline && deadline < today && deadline !== before?.deadline) return 'Sista datum har redan passerat.';
  if (window) {
    if (window.to < window.from) return 'Tidsfönstret ska sluta efter att det börjar.';
    const active = techs.filter((t) => t.active);
    if (active.length) {
      const start = Math.min(...active.map((t) => t.workStart));
      const end = Math.max(...active.map((t) => t.workEnd));
      if (window.to < start || window.from >= end)
        return `Tidsfönstret ligger utanför arbetstiden (${fmtTime(start)}–${fmtTime(end)}).`;
    }
  }
  if (manualMinutes != null) {
    if (manualMinutes < MIN_MANUAL_MINUTES) return `Egen tid ska vara minst ${MIN_MANUAL_MINUTES} minuter.`;
    if (manualMinutes > MAX_MANUAL_MINUTES)
      return 'Egen tid är orimligt lång. Skriv den i minuter, t.ex. 240 för fyra timmar.';
  }
  return '';
}
