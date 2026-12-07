// Morgonrapportens kärna för servern. Byggs till en fil (`npm run build:server`) som
// Edge Function `morning-report` importerar, så att servern kör exakt samma kontroller som appen.
//
// Här finns bara ren logik: rader från databasen in, rapport och meddelandetexter ut.
// Hämtning, sparande och utskick sköts av funktionen själv.

import { DEFAULT_SETTINGS } from '../core/catalog';
import { addDays } from '../core/dates';
import { CATEGORY_LABEL } from '../core/ops/checks';
import { buildMorningReport, count, reportToMarkdown } from '../core/ops/report';
import type { AppEvent, MorningReport, OrgData, PlanRun } from '../core/ops/types';
import { travelCache } from '../core/routing';
import { rowToJob, rowToTech, rowToType, type Row } from '../data/rows';

export { buildMorningReport, reportToMarkdown };

/** Allt som hämtas ur databasen, en lista per tabell, för alla firmor. */
export interface PlatformRows {
  organizations: Row[];
  technicians: Row[];
  jobTypes: Row[];
  jobs: Row[];
  appEvents: Row[];
  planRuns: Row[];
  /** Restider som firmornas appar redan har hämtat (tabellen travel_legs). */
  travelLegs: Row[];
}

/** Hur långt bakåt servern behöver data. Rapportens kontroller tittar aldrig längre. */
export const LOOKBACK = {
  /** Avslutade jobb, för tidsuppskattning och egenkontroll. */
  jobsDays: 90,
  /** Felloggen, för 14 dagars trend. */
  eventsDays: 14,
  planRunsDays: 7,
  travelLegsDays: 90,
};

export function since(today: string, days: number): string {
  return `${addDays(today, -days)}T00:00:00Z`;
}

const byOrg = (rows: Row[]) => {
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const id = r.org_id as string;
    const list = map.get(id);
    if (list) list.push(r);
    else map.set(id, [r]);
  }
  return map;
};

const latest = (...dates: (string | undefined)[]) =>
  dates
    .filter((d): d is string => !!d)
    .sort()
    .pop();

/** Gör om databasens rader till det format kontrollerna arbetar med, en post per firma. */
export function assembleOrgs(rows: PlatformRows): OrgData[] {
  // Samma restider som i appen, så att rapporten inte ser övertid som appen inte ser.
  travelCache.load(rows.travelLegs.map((r) => [r.leg as string, r.min as number, r.km as number]));
  const techs = byOrg(rows.technicians);
  const types = byOrg(rows.jobTypes);
  const jobs = byOrg(rows.jobs);
  const events = byOrg(rows.appEvents);
  const runs = byOrg(rows.planRuns);

  return rows.organizations.map((o) => {
    const id = o.id as string;
    const orgJobs = (jobs.get(id) ?? []).map(rowToJob);
    const orgEvents: AppEvent[] = (events.get(id) ?? []).map((e) => ({
      at: e.at as string,
      level: e.level as AppEvent['level'],
      code: e.code as string,
      message: e.message as string,
      version: (e.version as string) ?? undefined,
      context: (e.context as AppEvent['context']) ?? undefined,
    }));
    const orgRuns: PlanRun[] = (runs.get(id) ?? []).map((r) => ({
      at: r.at as string,
      ms: r.ms as number,
      planned: r.planned as number,
      unplanned: r.unplanned as number,
      travelMin: r.travel_min as number,
    }));
    const jobsTouched = (jobs.get(id) ?? []).map((r) => r.updated_at as string | undefined);
    return {
      id,
      name: o.name as string,
      state: {
        version: 1,
        settings: { ...DEFAULT_SETTINGS, ...(o.settings as object), companyName: o.name as string },
        partners: (o.partners as string[]) ?? [],
        seq: (o.seq as number) ?? 0,
        techs: (techs.get(id) ?? []).map(rowToTech),
        jobTypes: (types.get(id) ?? [])
          .sort((a, b) => (a.sort as number) - (b.sort as number))
          .map(rowToType),
        jobs: orgJobs,
      },
      events: orgEvents,
      planRuns: orgRuns,
      // Senast någon gjorde något: ändrade ett jobb eller körde planeringen.
      lastActiveAt: latest(...jobsTouched, ...orgRuns.map((r) => r.at)),
    };
  });
}

/** Kort sammanfattning för Slack eller Teams: siffrorna och dagens topp tre. */
export function reportToChat(report: MorningReport, appUrl?: string): string {
  const t = report.totals;
  const lines = [
    `*Morgonrapport ${report.date}*: ${count(t.orgs, 'firma', 'firmor')}, ${t.red} röda, ${t.yellow} gula, ${t.green} gröna. ` +
      `${count(t.critical, 'kritiskt fynd', 'kritiska fynd')}, ${count(t.warnings, 'varning', 'varningar')}, ` +
      `${t.errors24h} fel senaste dygnet.`,
  ];
  if (!report.top.length) lines.push('Inget som kräver åtgärd idag.');
  report.top.forEach((f, i) => {
    lines.push(
      `${i + 1}. [${f.severity}] ${f.orgName}: ${f.title} (${CATEGORY_LABEL[f.category]}). ${f.action}`,
    );
  });
  if (appUrl) lines.push(`Hela rapporten: ${appUrl}`);
  return lines.join('\n');
}

/** Ämnesraden i mejlet, så att det syns direkt i inkorgen om något är kritiskt. */
export function reportSubject(report: MorningReport): string {
  const t = report.totals;
  const head = t.critical
    ? count(t.critical, 'kritiskt fynd', 'kritiska fynd')
    : t.warnings
      ? count(t.warnings, 'varning', 'varningar')
      : 'allt grönt';
  return `Fältplan morgonrapport ${report.date}: ${head}`;
}
