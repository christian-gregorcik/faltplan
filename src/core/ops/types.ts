// Drift och övervakning: det plattformen (leverantören) ser om alla sina kundfirmor.
//
// Integritet: inget här får innehålla slutkundens namn, adress eller telefon. Jobb pekas ut med
// referensnummer (J-1012), tekniker med förnamn, firmor med firmanamn.

import type { AppState, ID, ISODate } from '../types';

export type EventLevel = 'error' | 'warning' | 'info';

/** En händelse som appen loggar: ett fel, en misslyckad synk, en långsam planering. */
export interface AppEvent {
  at: string;
  level: EventLevel;
  /** Kort maskinläsbar kod, t.ex. `calendar_sync_failed`. Grupperas i rapporten. */
  code: string;
  message: string;
  /** Appens version, så att ett fel kan kopplas till en release. */
  version?: string;
  context?: Record<string, string | number | boolean>;
}

/** En körning av planeraren. Sparas för att se att planeringen mår bra över tid. */
export interface PlanRun {
  at: string;
  ms: number;
  planned: number;
  unplanned: number;
  travelMin: number;
}

/** Allt rapporten behöver om en firma. */
export interface OrgData {
  id: ID;
  name: string;
  state: AppState;
  events: AppEvent[];
  planRuns: PlanRun[];
  /** Senaste gången någon använde appen. */
  lastActiveAt?: string;
}

export type Severity = 'kritisk' | 'varning' | 'info';

export type Category =
  'fel' | 'schema' | 'planering' | 'data' | 'tidsuppskattning' | 'egenkontroll' | 'behörighet' | 'användning';

/** Ett fynd: något som avviker och vad man bör göra åt det. */
export interface Finding {
  orgId: ID;
  orgName: string;
  severity: Severity;
  category: Category;
  /** Stabil kod för samma sorts fynd, för att kunna följa det över dagar. */
  code: string;
  title: string;
  detail: string;
  action: string;
  /** Hur viktigt fyndet är, för att välja dagens topp tre. Högre är viktigare. */
  weight: number;
  /** Vad fyndet gäller, så att supporten kan föreslå en åtgärd. Bara id:n, aldrig kunduppgifter. */
  subject?: FindingSubject;
}

export interface FindingSubject {
  jobIds?: ID[];
  techIds?: ID[];
  skill?: string;
  typeId?: string;
}

export interface OrgMetrics {
  techs: number;
  activeTechs: number;
  jobsNext5Days: number;
  unplanned: number;
  /** Andel av arbetstiden som är bokad de närmaste fem arbetsdagarna, 0–1. */
  utilization: number;
  /** Andel av dagen som går till körning de närmaste fem arbetsdagarna, 0–1. */
  travelShare: number;
  overtimeDays: number;
  errors24h: number;
  /** Andel avslutade jobb de senaste 7 dagarna med komplett egenkontroll, 0–1. null = inga avslutade jobb. */
  checklistRate: number | null;
  /** Snittid för planeringen de senaste 24 timmarna. */
  planMs: number | null;
  daysSinceActive: number | null;
}

export type OrgStatus = 'röd' | 'gul' | 'grön';

export interface OrgSummary {
  orgId: ID;
  orgName: string;
  status: OrgStatus;
  metrics: OrgMetrics;
  findings: Finding[];
}

export interface MorningReport {
  date: ISODate;
  generatedAt: string;
  orgs: OrgSummary[];
  /** Dagens viktigaste saker att göra, högst tre. */
  top: Finding[];
  totals: {
    orgs: number;
    red: number;
    yellow: number;
    green: number;
    critical: number;
    warnings: number;
    errors24h: number;
    techs: number;
    jobsNext5Days: number;
  };
  /** Antal fel per dag de senaste 14 dagarna, äldst först. */
  errorTrend: { date: ISODate; count: number }[];
}
