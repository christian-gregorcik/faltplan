// Kontroll av en säkerhetskopia innan den ersätter allt i appen.
//
// En fil kan komma från vem som helst. Den ska inte kunna få appen att krascha eller skicka trasiga
// rader till servern, så formen kontrolleras fält för fält innan något läses in.

import type { AppState } from './types';

/** Större filer än så är inte en säkerhetskopia av en firma. */
export const MAX_IMPORT_BYTES = 10_000_000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length <= max;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Returnerar tillståndet, eller en mening om vad som är fel. */
export function parseBackup(text: string): AppState | string {
  if (text.length > MAX_IMPORT_BYTES) return 'Filen är för stor för att vara en säkerhetskopia.';
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return 'Filen är inte en säkerhetskopia från Fältplan.';
  }
  if (!isObj(raw) || raw.version !== 1) return 'Filen är inte en säkerhetskopia från Fältplan.';
  if (!Array.isArray(raw.jobs) || !Array.isArray(raw.techs) || !Array.isArray(raw.jobTypes)) {
    return 'Filen saknar jobb, tekniker eller jobbtyper.';
  }
  if (!isObj(raw.settings)) return 'Filen saknar inställningar.';

  const techIds = new Set<string>();
  for (const [i, t] of raw.techs.entries()) {
    if (!isObj(t) || !isStr(t.id, 64) || !isStr(t.name, 120) || !Array.isArray(t.skills) || !isObj(t.home)) {
      return `Tekniker ${i + 1} i filen är trasig.`;
    }
    if (!isNum(t.workStart) || !isNum(t.workEnd) || !isStr(t.home.text))
      return `Tekniker ${t.name} är trasig.`;
    techIds.add(t.id);
  }
  const typeIds = new Set<string>();
  for (const [i, t] of raw.jobTypes.entries()) {
    if (
      !isObj(t) ||
      !isStr(t.id, 64) ||
      !isStr(t.name, 120) ||
      !Array.isArray(t.skills) ||
      !Array.isArray(t.tasks)
    ) {
      return `Jobbtyp ${i + 1} i filen är trasig.`;
    }
    typeIds.add(t.id);
  }
  const ids = new Set<string>();
  for (const [i, j] of raw.jobs.entries()) {
    if (!isObj(j) || !isStr(j.id, 64) || !isStr(j.ref, 32) || !isStr(j.typeId, 64) || !isStr(j.status, 16)) {
      return `Jobb ${i + 1} i filen är trasigt.`;
    }
    if (!isObj(j.address) || !isStr(j.address.text) || !isObj(j.customer) || !isStr(j.customer.name, 200)) {
      return `Jobb ${j.ref} saknar adress eller kund.`;
    }
    if (!typeIds.has(j.typeId)) return `Jobb ${j.ref} har en jobbtyp som inte finns i filen.`;
    if (ids.has(j.id)) return `Jobb ${j.ref} finns två gånger.`;
    ids.add(j.id);
    const visits = isObj(j.assignment) ? j.assignment.visits : undefined;
    if (visits !== undefined) {
      if (!Array.isArray(visits)) return `Jobb ${j.ref} har en trasig planering.`;
      for (const v of visits) {
        if (
          !isObj(v) ||
          !isStr(v.date, 10) ||
          !isNum(v.start) ||
          !isNum(v.end) ||
          !Array.isArray(v.techIds)
        ) {
          return `Jobb ${j.ref} har en trasig planering.`;
        }
        if (!v.techIds.every((id) => typeof id === 'string' && techIds.has(id))) {
          return `Jobb ${j.ref} är planerat på en tekniker som inte finns i filen.`;
        }
      }
    }
  }
  return raw as unknown as AppState;
}
