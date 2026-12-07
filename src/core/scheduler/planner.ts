// Planeraren: lägger in jobb ett i taget där de kostar minst, och förbättrar sedan planen.
// Se index.ts för hela flödet och docs/TEKNISK-DOKUMENTATION.md för en genomgång.

import { travelBetween } from '../geo';
import { addDays, diffDays, holidayName, weekday } from '../dates';
import { validSkills } from '../catalog';
import { estimateMinutes } from '../estimate';
import type { AppState, ID, ISODate, Job, JobType, Minutes, Settings, Technician, Visit } from '../types';
import {
  DAY_PENALTY,
  EXTRA_DAY_PENALTY,
  LATE_PENALTY,
  LATE_PENALTY_PER_DAY,
  LOAD_WEIGHT,
  BUMP_DAYS,
  MOVE_DAY_PENALTY,
  MOVE_TECH_PENALTY,
  PINNED_SLACK,
  PREFERRED_TECH_BONUS,
  PROMISED_SLACK,
  SPLIT_THRESHOLD,
  TODAY_MARGIN,
  TRAVEL_ALLOWANCE,
  UNPLANNED_COST,
} from './costs';
import { availableOn, dayCapacity, startOf, timeDay } from './timing';
import type { PlanOptions, PlanResult, Route, Stop, Unplanned } from './types';

/** Var ett jobb hamnade och vad det kostade. */
interface Placement {
  techIds: ID[];
  dates: ISODate[];
  late: boolean;
  cost: number;
}

/** Ett möjligt sätt att lägga in ett jobb: lag, dagar och position i varje rutt. */
interface Candidate {
  cost: number;
  techIds: ID[];
  days: { date: ISODate; positions: number[] }[];
  late: boolean;
}

/** Samma tekniker, oavsett ordning. */
const sameCrew = (a: ID[], b: ID[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Varför ett fast jobb ligger fast. Styr hur mycket tiden får glida. */
export type FixedKind = 'handflyttad' | 'lovad' | 'påbörjad';

export class Planner {
  readonly techs: Map<ID, Technician>;
  readonly settings: Settings;
  readonly dates: ISODate[];
  unplanned: Unplanned[] = [];

  private readonly types: Map<string, JobType>;
  private readonly jobs: Map<ID, Job>;
  private readonly from: ISODate;
  private readonly nowMin?: Minutes;
  private readonly fixedIds = new Set<ID>();
  /** Rutterna per dag och tekniker. */
  private byDate = new Map<ISODate, Map<ID, Route>>();
  private placements = new Map<ID, Placement>();
  private stopsOf = new Map<ID, Stop[]>();
  /** Vilken dag varje besök ligger. */
  private dateOf = new Map<Stop, ISODate>();
  /** Dagens körtid, sparad tills någon rutt den dagen ändras. */
  private dayTravel = new Map<ISODate, number>();
  /** Behörigheterna som gäller vid planeringens start, och vilka lag som kan göra en jobbtyp. */
  private skillsOf: Map<ID, string[]>;
  private crewCache = new Map<string, { crews: ID[][]; reason?: string }>();
  /** Var jobben låg vid förra planeringen. Att flytta dem kostar, så att planen inte hoppar runt. */
  private readonly previous = new Map<ID, { date: ISODate; techIds: ID[] }>();
  /** Starttiden för varje besök vid förra planeringen, så att ordningen i rutten kan behållas. */
  private readonly previousStart = new Map<string, Minutes>();

  constructor(state: Pick<AppState, 'techs' | 'jobTypes' | 'settings' | 'jobs'>, options: PlanOptions) {
    this.techs = new Map(state.techs.map((t) => [t.id, t]));
    this.types = new Map(state.jobTypes.map((t) => [t.id, t]));
    this.jobs = new Map(state.jobs.map((j) => [j.id, j]));
    this.settings = state.settings;
    this.from = options.from;
    this.nowMin = options.nowMin;
    const days = Math.max(1, state.settings.horizonDays);
    this.dates = Array.from({ length: days }, (_, i) => addDays(options.from, i));
    // Behörigheter som har gått ut räknas inte.
    this.skillsOf = new Map(state.techs.map((t) => [t.id, validSkills(t, options.from)]));
    for (const job of state.jobs) {
      const first = job.status === 'planerad' ? job.assignment?.visits[0] : undefined;
      if (!first || first.date < options.from) continue;
      this.previous.set(job.id, first);
      for (const v of job.assignment!.visits) this.previousStart.set(`${job.id}#${v.part}`, v.start);
    }
  }

  /** Vad det kostar att flytta ett redan planerat jobb hit. Noll för nya jobb. */
  private movePenalty(jobId: ID, techIds: ID[], date: ISODate): number {
    const before = this.previous.get(jobId);
    if (!before) return 0;
    return (
      (before.date === date ? 0 : MOVE_DAY_PENALTY) +
      (sameCrew(techIds, before.techIds) ? 0 : MOVE_TECH_PENALTY)
    );
  }

  // ---------------------------------------------------------------- Rutter

  private route(techId: ID, date: ISODate): Route {
    let day = this.byDate.get(date);
    if (!day) {
      day = new Map();
      this.byDate.set(date, day);
    }
    let route = day.get(techId);
    if (!route) {
      route = { techId, date, stops: [] };
      day.set(techId, route);
    }
    return route;
  }

  private routesOn(date: ISODate): Route[] {
    return [...(this.byDate.get(date)?.values() ?? [])].filter((r) => r.stops.length);
  }

  private *allRoutes(): Iterable<Route> {
    for (const day of this.byDate.values()) yield* day.values();
  }

  /**
   * Rutterna som hänger ihop med `seed` genom besök med två tekniker. Bara de påverkas när något
   * ändras i `seed`, så bara de behöver tidsättas. Det är det som gör planeraren snabb i stora firmor:
   * med 20 tekniker tidsätts en eller två rutter i stället för tjugo.
   */
  private component(date: ISODate, seed: Route[]): Route[] {
    const out = new Set(seed);
    const queue = [...seed];
    while (queue.length) {
      for (const stop of queue.pop()!.stops) {
        if (stop.crew.length < 2) continue;
        for (const id of stop.crew) {
          const other = this.route(id, date);
          if (!out.has(other)) {
            out.add(other);
            queue.push(other);
          }
        }
      }
    }
    return [...out];
  }

  private time(routes: Route[]) {
    return timeDay(routes, this.techs, this.settings);
  }

  /** Körtiden en dag, för hela firman. Sparas tills något ändras den dagen. */
  private travelOn(date: ISODate): number {
    let travel = this.dayTravel.get(date);
    if (travel == null) {
      travel = this.time(this.routesOn(date)).travel;
      this.dayTravel.set(date, travel);
    }
    return travel;
  }

  private changed(date: ISODate) {
    this.dayTravel.delete(date);
  }

  // ---------------------------------------------------------------- Fasta jobb

  /** Lägger in ett jobb som inte får flyttas: låst, lovat till kund eller redan påbörjat. */
  placeFixed(job: Job, visits: Visit[], kind: FixedKind) {
    const stops: Stop[] = [];
    for (const visit of visits) {
      const crew = visit.techIds.filter((id) => this.techs.has(id));
      if (!crew.length) continue;
      const stop: Stop = {
        key: `${job.id}#${visit.part}`,
        jobId: job.id,
        part: visit.part,
        parts: visit.parts,
        duration: visitDuration(job, visit),
        address: job.address,
        minStart: visit.start,
        maxStart:
          kind === 'handflyttad' && visit.part === 0
            ? visit.start + PINNED_SLACK
            : kind === 'lovad'
              ? visit.start + PROMISED_SLACK
              : undefined,
        crew,
        fixed: true,
      };
      for (const id of crew) {
        const route = this.route(id, visit.date);
        route.stops.push(stop);
        route.stops.sort((a, b) => (a.minStart ?? 0) - (b.minStart ?? 0));
      }
      this.dateOf.set(stop, visit.date);
      this.changed(visit.date);
      stops.push(stop);
    }
    this.stopsOf.set(job.id, stops);
    this.fixedIds.add(job.id);
    this.placements.set(job.id, {
      techIds: visits[0]?.techIds ?? [],
      dates: visits.map((v) => v.date),
      late: false,
      cost: 0,
    });
  }

  // ---------------------------------------------------------------- Insättning

  /**
   * Lägger tillbaka ett jobb hos samma lag samma dag som vid förra planeringen, om det fortfarande
   * går. Ordningen i rutten får ändras. Returnerar false om jobbet måste planeras på nytt.
   */
  keep(job: Job): boolean {
    const before = this.previous.get(job.id);
    if (!before || (job.earliest && before.date < job.earliest)) return false;
    const crew = this.qualifiedCrews(job).crews.find((c) => sameCrew(c, before.techIds));
    if (!crew || !this.crewsToTry([crew], before.date).length) return false;
    const minutes = estimateMinutes(job);
    const found = this.cheapestForCrew(job, crew, before.date, minutes, true);
    if (!found) return false;
    const late = !!job.deadline && before.date > job.deadline;
    const placement = { techIds: crew, dates: found.days.map((d) => d.date), late, cost: 0 };
    this.commit(
      job,
      { ...placement, cost: found.cost + this.penaltyOf(job.id, placement), days: found.days },
      minutes,
    );
    return true;
  }

  /** Planerar ett jobb. Går det inte före sista datum provas det efter. Annars sparas orsaken. */
  plan(job: Job): boolean {
    const placed = this.insert(job) ?? (job.deadline ? this.insert(job, { ignoreDeadline: true }) : null);
    if (!placed) this.unplanned.push({ jobId: job.id, reason: this.explain(job) });
    return !!placed;
  }

  /**
   * Billigaste insättning: provar alla dagar, alla lag som får göra jobbet och alla positioner
   * i deras rutter, och väljer det som kostar minst. Ändrar planen och returnerar valet.
   */
  insert(job: Job, options: { ignoreDeadline?: boolean; until?: ISODate } = {}): Candidate | null {
    const crews = this.qualifiedCrews(job).crews;
    if (!crews.length) return null;
    const minutes = estimateMinutes(job);
    const dayPenalty = DAY_PENALTY[job.priority] ?? DAY_PENALTY[2];
    let best: Candidate | null = null;

    for (let i = 0; i < this.dates.length; i++) {
      const date = this.dates[i];
      if (job.earliest && date < job.earliest) continue;
      if (options.until && date > options.until) break;
      const afterDeadline = !!job.deadline && date > job.deadline;
      if (afterDeadline && !options.ignoreDeadline) break;

      const penalty =
        i * dayPenalty +
        (afterDeadline ? LATE_PENALTY + diffDays(job.deadline!, date) * LATE_PENALTY_PER_DAY : 0);
      // Senare dagar blir bara dyrare. Är straffet redan högre än bästa valet kan vi sluta leta.
      if (best && penalty - PREFERRED_TECH_BONUS > best.cost) break;

      for (const crew of this.crewsToTry(crews, date)) {
        const found = this.cheapestForCrew(job, crew, date, minutes);
        if (!found) continue;
        let cost = penalty + found.cost + this.movePenalty(job.id, crew, date);
        if (job.preferredTechId && crew.includes(job.preferredTechId)) cost -= PREFERRED_TECH_BONUS;
        if (!best || cost < best.cost) best = { cost, techIds: crew, days: found.days, late: afterDeadline };
      }
    }
    if (!best) return null;
    this.commit(job, best, minutes);
    return best;
  }

  /** Lagen där alla jobbar den dagen. */
  private crewsToTry(crews: ID[][], date: ISODate): ID[][] {
    return crews.filter((crew) => crew.every((id) => availableOn(this.techs.get(id)!, date)));
  }

  /** Billigaste sättet för ett visst lag att göra jobbet med start ett visst datum. */
  private cheapestForCrew(job: Job, crew: ID[], date: ISODate, minutes: Minutes, keepOrder = false) {
    const capacity = Math.min(...crew.map((id) => dayCapacity(this.techs.get(id)!, this.settings)));
    const minParts = Math.max(1, Math.ceil(minutes / Math.max(60, capacity)));
    // Ett jobb på nästan en hel dag kanske inte ryms med restiden. Prova då att dela det på en dag till.
    const partOptions = minutes > capacity * SPLIT_THRESHOLD ? [minParts, minParts + 1] : [minParts];

    for (const parts of partOptions) {
      const days = parts === 1 ? [date] : this.consecutiveWorkdays(crew, date, parts);
      if (!days) continue;
      const stops = this.makeStops(job, crew, parts, minutes);
      let cost = (parts - minParts) * EXTRA_DAY_PENALTY;
      const placed: Candidate['days'] = [];
      for (let p = 0; p < parts; p++) {
        const spot = this.cheapestPosition(stops[p], crew, days[p], keepOrder);
        if (!spot) break;
        cost += spot.cost;
        placed.push({ date: days[p], positions: spot.positions });
      }
      if (placed.length === parts) return { cost, days: placed };
    }
    return null;
  }

  /**
   * Billigaste positionen för ett besök i lagets rutter en viss dag.
   * Ett besök med två tekniker provas i alla kombinationer av positioner i båda rutterna.
   * En position godkänns bara om den inte ger nya överträdelser (sena starter eller övertid).
   */
  private cheapestPosition(
    stop: Stop,
    crew: ID[],
    date: ISODate,
    keepOrder = false,
  ): { cost: number; positions: number[] } | null {
    const routes = crew.map((id) => this.route(id, date));

    // Snabb koll innan positionerna provas: ryms arbetet alls?
    for (const route of routes) {
      const tech = this.techs.get(route.techId)!;
      const booked = route.stops.reduce((sum, s) => sum + s.duration, 0);
      const room = tech.workEnd - tech.workStart - this.settings.lunchMin + this.settings.overtimeMin;
      if (booked + stop.duration > room) return null;
    }

    const minStartBefore = stop.minStart;
    if (date === this.from && this.nowMin != null) {
      stop.minStart = Math.max(stop.minStart ?? 0, this.nowMin + TODAY_MARGIN);
    }

    // Bara rutterna som hänger ihop med lagets påverkas, så bara de tidsätts.
    const affected = this.component(date, routes);
    const before = this.time(affected);
    const load = routes.reduce((sum, r) => sum + r.stops.reduce((s, x) => s + x.duration, 0), 0);
    let best: { cost: number; positions: number[] } | null = null;

    const tryPositions = (positions: number[]) => {
      positions.forEach((p, i) => routes[i].stops.splice(p, 0, stop));
      const after = this.time(affected);
      positions.forEach((p, i) => routes[i].stops.splice(p, 1));
      if (after.violation > before.violation + 0.5) return;
      const cost = after.travel - before.travel + load * LOAD_WEIGHT;
      if (!best || cost < best.cost) best = { cost, positions: [...positions] };
    };

    // Ett jobb som läggs tillbaka hamnar i samma ordning som förut, om det går utan nya överträdelser.
    // Då glider inte tiderna som kunderna redan har fått.
    const previous = this.previousStart.get(stop.key);
    if (keepOrder && previous != null) {
      const startOf = (s: Stop) => this.previousStart.get(s.key) ?? s.minStart ?? 0;
      tryPositions(routes.map((r) => r.stops.filter((s) => startOf(s) <= previous).length));
      if (best) return best;
    }

    if (routes.length === 1) {
      for (let i = 0; i <= routes[0].stops.length; i++) tryPositions([i]);
    } else {
      for (let i = 0; i <= routes[0].stops.length; i++)
        for (let k = 0; k <= routes[1].stops.length; k++) tryPositions([i, k]);
    }

    if (!best) stop.minStart = minStartBefore;
    return best;
  }

  /** Lägger in det valda alternativet i rutterna. */
  private commit(job: Job, choice: Candidate, minutes: Minutes) {
    const stops = this.makeStops(job, choice.techIds, choice.days.length, minutes);
    choice.days.forEach((day, p) => {
      if (day.date === this.from && this.nowMin != null) stops[p].minStart = this.nowMin + TODAY_MARGIN;
      choice.techIds.forEach((id, k) => this.route(id, day.date).stops.splice(day.positions[k], 0, stops[p]));
      this.dateOf.set(stops[p], day.date);
      this.changed(day.date);
    });
    this.stopsOf.set(job.id, stops);
    this.placements.set(job.id, {
      techIds: choice.techIds,
      dates: choice.days.map((d) => d.date),
      late: choice.late,
      cost: choice.cost,
    });
  }

  remove(jobId: ID) {
    for (const stop of this.stopsOf.get(jobId) ?? []) {
      const date = this.dateOf.get(stop)!;
      for (const id of stop.crew) {
        const route = this.route(id, date);
        const i = route.stops.indexOf(stop);
        if (i >= 0) route.stops.splice(i, 1);
      }
      this.changed(date);
    }
    this.stopsOf.delete(jobId);
    this.placements.delete(jobId);
  }

  /** Alla lag som får göra jobbet. Ett par räcker om de tillsammans har behörigheterna. */
  private qualifiedCrews(job: Job): { crews: ID[][]; reason?: string } {
    const key = `${job.typeId}|${job.crew}`;
    let cached = this.crewCache.get(key);
    if (!cached) {
      cached = this.findCrews(this.types.get(job.typeId)?.skills ?? [], job.crew);
      this.crewCache.set(key, cached);
    }
    return cached;
  }

  private findCrews(required: string[], size: 1 | 2): { crews: ID[][]; reason?: string } {
    const active = [...this.techs.values()].filter((t) => t.active);
    const has = (t: Technician, skill: string) => this.skillsOf.get(t.id)!.includes(skill);
    const skillCount = (t: Technician) => required.filter((s) => has(t, s)).length;
    const list = required.join(', ');

    if (size === 1) {
      const able = active.filter((t) => skillCount(t) === required.length);
      if (!able.length)
        return { crews: [], reason: `Ingen aktiv tekniker har alla behörigheter som krävs (${list}).` };
      return { crews: able.map((t) => [t.id]) };
    }

    const crews: ID[][] = [];
    for (let i = 0; i < active.length; i++)
      for (let k = i + 1; k < active.length; k++) {
        const pair = [active[i], active[k]];
        const covered = required.every((s) => pair.some((t) => has(t, s)));
        // Den som har flest av behörigheterna står först och leder jobbet.
        if (covered) crews.push(pair.sort((a, b) => skillCount(b) - skillCount(a)).map((t) => t.id));
      }
    if (crews.length) return { crews };
    if (active.length < 2)
      return { crews, reason: 'Jobbet kräver två tekniker, men det finns färre än två aktiva.' };
    return { crews, reason: `Inget par av tekniker täcker behörigheterna (${list}).` };
  }

  private makeStops(job: Job, crew: ID[], parts: number, minutes: Minutes): Stop[] {
    const perDay = parts > 1 ? Math.ceil(minutes / parts / 5) * 5 : minutes;
    return Array.from({ length: parts }, (_, part) => ({
      key: `${job.id}#${part}`,
      jobId: job.id,
      part,
      parts,
      duration: perDay,
      address: job.address,
      windowFrom: part === 0 ? job.window?.from : undefined,
      windowTo: part === 0 ? job.window?.to : undefined,
      crew,
      fixed: false,
    }));
  }

  /** `count` arbetsdagar i följd för hela laget, med start på `date`. Helger och helgdagar hoppas över. */
  private consecutiveWorkdays(crew: ID[], date: ISODate, count: number): ISODate[] | null {
    const days: ISODate[] = [];
    for (let i = this.dates.indexOf(date); i < this.dates.length && days.length < count; i++) {
      const d = this.dates[i];
      if (crew.every((id) => availableOn(this.techs.get(id)!, d))) {
        days.push(d);
        continue;
      }
      // En vanlig arbetsdag då någon i laget är borta bryter följden.
      const ordinaryWorkday =
        crew.every((id) => this.techs.get(id)!.workDays.includes(weekday(d))) && !holidayName(d);
      if (days.length && ordinaryWorkday) return null;
    }
    return days.length === count ? days : null;
  }

  /** En begriplig förklaring till varför ett jobb inte fick plats. */
  private explain(job: Job): string {
    const { reason, crews } = this.qualifiedCrews(job);
    if (reason) return reason;
    // Adressen så långt bort att körningen dit och hem tar nästan hela dagen. Stora jobb delas på
    // flera dagar, så det som avgör är om resan lämnar tid för arbete, inte hur långt jobbet är.
    // Oftast en adress utan ort som hamnat i fel del av landet.
    if (job.address.pos) {
      const crewIds = [...new Set(crews.flat())];
      const nearest = Math.min(
        ...crewIds.map(
          (id) => travelBetween(startOf(this.techs.get(id)!, this.settings), job.address, this.settings).min,
        ),
      );
      const workday = Math.max(
        ...crewIds.map((id) => dayCapacity(this.techs.get(id)!, this.settings) + TRAVEL_ALLOWANCE),
      );
      if (crewIds.length && nearest * 2 + MIN_WORK_ON_SITE > workday) {
        const place = job.address.place ? ` (${job.address.place})` : '';
        return `Adressen${place} ligger ca ${fmtHours(nearest)} bort för närmaste tekniker, enkel väg. Kontrollera adressen och skriv orten sist.`;
      }
    }
    const active = [...this.techs.values()].filter((t) => t.active);
    const days = this.dates.length;
    if (job.window && job.window.to < Math.min(...active.map((t) => t.workStart))) {
      return 'Tidsfönstret slutar innan arbetsdagen börjar.';
    }
    if (job.window && job.window.from >= Math.max(...active.map((t) => t.workEnd))) {
      return 'Tidsfönstret börjar efter att arbetsdagen slutar.';
    }
    const longestDay = Math.max(...active.map((t) => dayCapacity(t, this.settings)));
    if (estimateMinutes(job) > longestDay * days) return 'Jobbet är längre än hela planeringsperioden.';
    if (job.earliest && job.earliest > this.dates[days - 1]) {
      return `Tidigaste datum ligger efter planeringsperioden (${days} dagar).`;
    }
    if (job.window) return `Får inte plats i tidsfönstret inom ${days} dagar.`;
    return `Får inte plats inom ${days} dagar. Lägg till en tekniker, öka planeringsperioden eller tillåt övertid.`;
  }

  // ---------------------------------------------------------------- Förbättring

  /** Det planeraren minimerar: all körning plus straffen för dag, försening och tekniker. */
  private totalCost(): number {
    let sum = 0;
    for (const date of this.dates) sum += this.travelOn(date);
    for (const [id, p] of this.placements) if (!this.fixedIds.has(id)) sum += this.penaltyOf(id, p);
    return sum;
  }

  private penaltyOf(jobId: ID, placement: Placement): number {
    const job = this.jobs.get(jobId);
    if (!job) return 0;
    const first = placement.dates[0];
    let penalty = this.dates.indexOf(first) * (DAY_PENALTY[job.priority] ?? DAY_PENALTY[2]);
    if (job.deadline && first > job.deadline) {
      penalty += LATE_PENALTY + diffDays(job.deadline, first) * LATE_PENALTY_PER_DAY;
    }
    if (job.preferredTechId && placement.techIds.includes(job.preferredTechId))
      penalty -= PREFERRED_TECH_BONUS;
    return penalty + this.movePenalty(jobId, placement.techIds, first);
  }

  /**
   * 2-opt: vänd ordningen på en bit av en rutt om det ger kortare körning utan nya överträdelser.
   * Bitar som innehåller fasta besök rörs inte.
   */
  twoOpt() {
    for (let round = 0, improved = true; improved && round < 50; round++) {
      improved = false;
      for (const route of this.allRoutes()) {
        const n = route.stops.length;
        if (n < 3) continue;
        const affected = this.component(route.date, [route]);
        let before = this.time(affected);
        for (let i = 0; i < n - 1; i++)
          for (let k = i + 1; k < n; k++) {
            const segment = route.stops.slice(i, k + 1);
            if (segment.some((s) => s.fixed)) continue;
            const original = [...route.stops];
            route.stops.splice(i, segment.length, ...segment.reverse());
            const after = this.time(affected);
            if (after.violation <= before.violation && after.travel < before.travel - 0.5) {
              improved = true;
              before = after;
              this.changed(route.date);
            } else route.stops = original;
          }
      }
    }
  }

  /**
   * Ett brådskande jobb som inte fick plats de första dagarna provas på en plats där ett mindre
   * brådskande jobb ligger. Det andra jobbet läggs in igen där det är billigast. Bara ett jobb
   * knuffas, och bara om helheten blir bättre, så att planen inte rasar.
   */
  bump(job: Job) {
    const first = job.earliest && job.earliest > this.from ? job.earliest : this.from;
    const placed = this.placements.get(job.id);
    if (placed && placed.dates[0] <= first) return;
    const crews = this.qualifiedCrews(job).crews;
    const start = this.dates.indexOf(first);
    if (!crews.length || start < 0) return;

    const cost = () =>
      this.totalCost() + this.unplanned.filter((u) => u.jobId === job.id).length * UNPLANNED_COST;
    const victims = new Set<ID>();
    const able = new Set(crews.flat());
    for (const date of this.dates.slice(start, start + BUMP_DAYS)) {
      for (const route of this.routesOn(date)) {
        if (!able.has(route.techId)) continue;
        for (const stop of route.stops) {
          const other = this.jobs.get(stop.jobId);
          if (!stop.fixed && other && other.priority > job.priority && stop.parts === 1)
            victims.add(other.id);
        }
      }
    }

    let best = { cost: cost(), victim: null as ID | null };
    for (const victim of victims) {
      const saved = this.snapshot();
      const unplanned = [...this.unplanned];
      this.remove(job.id);
      this.remove(victim);
      this.unplanned = this.unplanned.filter((u) => u.jobId !== job.id);
      const ok = this.insert(job) && this.insert(this.jobs.get(victim)!);
      const total = ok ? cost() : Infinity;
      if (total < best.cost - 0.5) best = { cost: total, victim };
      this.restore(saved);
      this.unplanned = unplanned;
    }
    if (!best.victim) return;
    this.remove(job.id);
    this.remove(best.victim);
    this.unplanned = this.unplanned.filter((u) => u.jobId !== job.id);
    this.insert(job);
    this.insert(this.jobs.get(best.victim)!);
  }

  /** Lyfter ut ett jobb i taget och lägger in det igen där det är billigast. Behålls bara om totalen blir lägre. */
  relocate(jobs: Job[]) {
    for (const job of jobs) {
      if (this.fixedIds.has(job.id) || !this.placements.has(job.id)) continue;
      const before = this.totalCost();
      const saved = this.snapshot();
      const was = saved.placements.get(job.id)!;
      this.remove(job.id);
      // Bara samma dag eller tidigare. En senare dag kostar minst en dags straff och lönar sig
      // nästan aldrig, och att låta bli att pröva dem gör omplaneringen flera gånger snabbare.
      const placed = this.insert(job, { ignoreDeadline: was.late, until: was.dates[0] });
      if (!placed || this.totalCost() > before - 0.5) this.restore(saved);
    }
  }

  private snapshot() {
    const routes = new Map<Route, Stop[]>();
    for (const route of this.allRoutes()) routes.set(route, [...route.stops]);
    return {
      routes,
      placements: new Map(this.placements),
      stopsOf: new Map(this.stopsOf),
      dateOf: new Map(this.dateOf),
      dayTravel: new Map(this.dayTravel),
    };
  }

  private restore(saved: ReturnType<Planner['snapshot']>) {
    for (const route of this.allRoutes()) route.stops = saved.routes.get(route) ?? [];
    this.placements = saved.placements;
    this.stopsOf = saved.stopsOf;
    this.dateOf = saved.dateOf;
    this.dayTravel = saved.dayTravel;
  }

  // ---------------------------------------------------------------- Resultat

  result(startedAt: number): PlanResult {
    const assignments = new Map<ID, Visit[]>();
    let travel = 0;
    let km = 0;
    let work = 0;
    for (const date of this.dates) {
      for (const route of this.time(this.routesOn(date)).routes) {
        travel += route.travel;
        km += route.km;
        work += route.work;
        for (const ts of route.stops) {
          const visits = assignments.get(ts.stop.jobId) ?? [];
          // Ett besök med två tekniker finns i båda rutterna men ska bara räknas en gång.
          if (!visits.some((v) => v.part === ts.stop.part)) {
            visits.push({
              techIds: ts.stop.crew,
              date,
              start: ts.start,
              end: ts.end,
              dur: ts.stop.duration,
              travelBefore: ts.travel,
              kmBefore: ts.km,
              part: ts.stop.part,
              parts: ts.stop.parts,
            });
          }
          assignments.set(ts.stop.jobId, visits);
        }
      }
    }
    for (const visits of assignments.values()) visits.sort((a, b) => a.part - b.part);
    const late = new Set([...this.placements].filter(([, p]) => p.late).map(([id]) => id));
    return {
      assignments,
      late,
      unplanned: this.unplanned,
      stats: {
        planned: assignments.size,
        travel,
        km: Math.round(km),
        work,
        ms: Math.round(performance.now() - startedAt),
      },
    };
  }
}

/** Arbetstiden för ett sparat besök. Äldre data saknar `dur` och räknas fram. */
export function visitDuration(job: Job, visit: Visit): Minutes {
  if (visit.dur != null) return visit.dur;
  return visit.parts > 1 ? Math.max(15, visit.end - visit.start) : estimateMinutes(job);
}

/** Minsta tid på plats som gör en resa meningsfull, när planeraren förklarar en för lång resa. */
const MIN_WORK_ON_SITE = 60;

/** "4 h 30 min" eller "45 min". */
function fmtHours(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round((min % 60) / 5) * 5;
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}
