import type { Address, ID, ISODate, Minutes, Visit } from '../types';

/** Ett besök som planeraren arbetar med: ett jobb (eller en dag av ett flerdagarsjobb) i en rutt. */
export interface Stop {
  /** Unikt per jobb och dag: `jobId#del`. */
  key: string;
  jobId: ID;
  part: number;
  parts: number;
  /** Arbetstid på plats, utan lunch. */
  duration: Minutes;
  address: Address;
  /** Kundens tidsfönster för starttiden. */
  windowFrom?: Minutes;
  windowTo?: Minutes;
  /** Får inte börja tidigare än så här (låst tid, eller "inte före nu" idag). */
  minStart?: Minutes;
  /** Börjar besöket senare än så här räknas det som en överträdelse. */
  maxStart?: Minutes;
  /** Teknikerna som gör besöket. Två tekniker måste börja samtidigt. */
  crew: ID[];
  /** Fasta besök flyttas inte av förbättringsstegen. */
  fixed: boolean;
}

/** En teknikers besök en viss dag, i körordning. */
export interface Route {
  techId: ID;
  date: ISODate;
  stops: Stop[];
}

export interface TimedStop {
  stop: Stop;
  /** Restid hit i minuter, inklusive tid för parkering. */
  travel: Minutes;
  km: number;
  /** Restiden är uppskattad eftersom sträckan saknas i vägnätsdatan. */
  estimated: boolean;
  /** Restiden kommer från Google, med trafik vid den tid sträckan körs. */
  traffic?: boolean;
  arrive: Minutes;
  start: Minutes;
  end: Minutes;
  /** Lunchen tas under besöket eller direkt efter det. */
  lunch?: 'under' | 'efter';
  /** Besöket börjar efter kundens tidsfönster eller efter en lovad tid. */
  late: boolean;
}

export interface TimedRoute {
  techId: ID;
  date: ISODate;
  stops: TimedStop[];
  /** När teknikern åker hemifrån. */
  leave: Minutes;
  /** När teknikern är hemma igen. */
  backHome: Minutes;
  homeTravel: Minutes;
  homeKm: number;
  homeEstimated: boolean;
  /** Total restid och körsträcka för dagen. */
  travel: Minutes;
  km: number;
  /** Total arbetstid på plats. */
  work: Minutes;
  /** Överträdelser i minuter: sena starter plus tid efter arbetsdagens slut. 0 = allt håller. */
  violation: Minutes;
  overtime: Minutes;
}

export interface Unplanned {
  jobId: ID;
  reason: string;
}

export interface PlanResult {
  /** Planerade besök per jobb. */
  assignments: Map<ID, Visit[]>;
  /** Jobb som bara fick plats efter sitt sista datum. */
  late: Set<ID>;
  unplanned: Unplanned[];
  stats: { planned: number; travel: Minutes; km: number; work: Minutes; ms: number };
}

export interface PlanOptions {
  /** Första dagen som planeras, normalt idag. */
  from: ISODate;
  /** Klockan nu i minuter. Nya jobb idag läggs inte före nu plus en marginal. */
  nowMin?: Minutes;
  /** Antal förbättringsvarv efter den första planeringen. */
  rounds?: number;
}
