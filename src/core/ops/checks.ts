// Kontrollerna som morgonrapporten kör på varje firma.
//
// Varje kontroll är en ren funktion: firmans data in, fynd ut. De delar inget tillstånd och kan
// köras i webbläsaren, i Node eller i en Edge Function. Fynden innehåller aldrig slutkundens
// namn eller adress, bara jobbens referensnummer.

import { skillLabel, validSkills } from '../catalog';
import { addDays, fmtDate, fmtDuration, fmtTime, holidayName, weekday } from '../dates';
import { actualVsEstimate } from '../estimate';
import { haversineKm } from '../geo';
import { availableOn, buildRoutes, isStale, startOf, type TimedRoute } from '../scheduler';
import type { AppState, ISODate, Job, Technician } from '../types';
import type { Category, Finding, FindingSubject, OrgData, OrgMetrics, Severity } from './types';

/** Gränsvärden. Samlade här så att de är lätta att hitta och justera. */
export const LIMITS = {
  /** Så många dagar framåt kontrolleras schemat. */
  scheduleDays: 14,
  /** Så många jobb som inte får plats innan det blir en varning (akuta är alltid kritiska). */
  unplannedWarn: 3,
  /** En tekniker med högre beläggning än så räknas som fullbokad. */
  fullyBooked: 0.95,
  /** En firma med lägre beläggning än så har ont om jobb. */
  lowUtilization: 0.35,
  /** Så många tekniker utan jobb nästa arbetsdag ger en varning i stället för information. */
  idleWarning: 3,
  /** Mer än så här stor del av dagen i bilen är för mycket. */
  highTravelShare: 0.35,
  /** Tidsuppskattningen räknas som fel om den skiljer mer än så här. */
  estimateDrift: 0.15,
  /** Minsta antal avslutade jobb innan tidsuppskattningen bedöms. */
  estimateMinJobs: 5,
  /** Lägsta godtagbara andel avslutade jobb med komplett egenkontroll. */
  checklistRate: 0.9,
  /** Varna så många dagar innan en behörighet går ut. */
  expiryWarnDays: 30,
  /** Ett fel som ökar så här många gånger mot snittet är en ökning. */
  errorSpikeFactor: 3,
  /** En ökning måste vara minst så här många fel för att räknas. */
  errorSpikeMin: 5,
  /** En planering som tar längre än så här är långsam. */
  slowPlanMs: 2000,
  /** Så många dagar utan att någon använt appen innan det flaggas. */
  inactiveDays: 7,
} as const;

const WEIGHT: Record<Severity, number> = { kritisk: 100, varning: 40, info: 10 };
export const SEVERITY_RANK: Record<Severity, number> = { kritisk: 0, varning: 1, info: 2 };

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

interface Context {
  org: OrgData;
  state: AppState;
  today: ISODate;
  now: Date;
  /** Schemat för de närmaste dagarna, tidsatt. */
  routes: Map<ISODate, TimedRoute[]>;
  /** De närmaste fem arbetsdagarna. */
  workdays: ISODate[];
}

type NewFinding = Omit<Finding, 'orgId' | 'orgName' | 'weight'> & { extraWeight?: number };

function finding(ctx: Context, f: NewFinding): Finding {
  const { extraWeight = 0, ...rest } = f;
  return { ...rest, orgId: ctx.org.id, orgName: ctx.org.name, weight: WEIGHT[f.severity] + extraWeight };
}

/** "J-1012, J-1015 och 3 till". */
function refList(refs: string[], max = 3): string {
  const shown = refs.slice(0, max);
  const rest = refs.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} och ${rest} till`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} och ${shown[shown.length - 1]}`;
}

/** Rader till ett fynd, och vilka jobb och tekniker de gäller. */
interface IssueList {
  lines: string[];
  add(line: string, about: { jobIds?: string[]; techId?: string }): void;
  subject(): FindingSubject;
}

function issueList(): IssueList {
  const lines: string[] = [];
  const jobs = new Set<string>();
  const techs = new Set<string>();
  return {
    lines,
    add(line, about) {
      lines.push(line);
      about.jobIds?.forEach((id) => jobs.add(id));
      if (about.techId) techs.add(about.techId);
    },
    subject: () => ({ jobIds: [...jobs], techIds: [...techs] }),
  };
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Andel som procent, "37 %". Tomt värde blir ett streck. */
export const pct = (x: number | null) => (x == null ? '–' : `${Math.round(x * 100)} %`);
const isOpen = (j: Job) => j.status === 'ny' || j.status === 'planerad' || j.status === 'pagar';

// ------------------------------------------------------------------ Schemat (buggar)

/**
 * Kontrollerar att det sparade schemat håller samma regler som planeraren lovar.
 * Ett fynd här betyder ett fel i planeraren, i en import eller i en handflytt som slunkit igenom.
 */
function checkScheduleInvariants(ctx: Context): Finding[] {
  const { state } = ctx;
  const out: Finding[] = [];
  const overlaps = issueList();
  const overtime = issueList();
  const unsynced = issueList();
  const offDuty = issueList();
  const unqualified = issueList();
  const outsideWindow = issueList();
  const types = new Map(state.jobTypes.map((t) => [t.id, t]));

  for (const [date, routes] of ctx.routes) {
    const startByKey = new Map<string, number[]>();

    for (const route of routes) {
      const tech = state.techs.find((t) => t.id === route.techId)!;

      const limit = tech.workEnd + state.settings.overtimeMin;
      if (route.backHome > limit) {
        overtime.add(
          `${tech.name} ${fmtDate(date)}: hemma ${fmtTime(route.backHome)}, ${route.backHome - limit} min för sent`,
          { techId: tech.id },
        );
      }

      if (!availableOn(tech, date)) {
        const holiday = holidayName(date);
        const why = !tech.active
          ? 'inaktiv'
          : holiday
            ? holiday.toLowerCase()
            : tech.absences.includes(date)
              ? 'frånvarande'
              : 'ledig veckodag';
        offDuty.add(`${tech.name} ${fmtDate(date)} (${why})`, {
          techId: tech.id,
          jobIds: route.stops.map((ts) => ts.stop.jobId),
        });
      }

      for (const ts of route.stops) {
        if (ts.stop.crew.length > 1) pushTo(startByKey, ts.stop.key, ts.start);
        const job = state.jobs.find((j) => j.id === ts.stop.jobId)!;
        if (job.window && ts.stop.part === 0 && ts.start > job.window.to) {
          outsideWindow.add(
            `${job.ref} ${fmtDate(date)} ${fmtTime(ts.start)}, kunden vill senast ${fmtTime(job.window.to)}`,
            { jobIds: [job.id] },
          );
        }
      }
    }

    for (const [key, starts] of startByKey) {
      if (new Set(starts).size > 1) {
        const job = state.jobs.find((j) => key.startsWith(`${j.id}#`));
        unsynced.add(`${job?.ref ?? key} ${fmtDate(date)}: ${starts.map(fmtTime).join(' och ')}`, {
          jobIds: job ? [job.id] : [],
        });
      }
    }
  }

  // Dubbelbokningar: de sparade tiderna, som är det kunden och teknikern har fått.
  const booked = new Map<string, { id: string; ref: string; start: number; end: number }[]>();
  for (const job of state.jobs) {
    if (job.status === 'avbokad') continue;
    for (const v of job.assignment?.visits ?? []) {
      if (!ctx.routes.has(v.date)) continue;
      for (const id of v.techIds)
        pushTo(booked, `${v.date}|${id}`, { id: job.id, ref: job.ref, start: v.start, end: v.end });
    }
  }
  for (const [key, visits] of booked) {
    const [date, techId] = key.split('|');
    const name = state.techs.find((t) => t.id === techId)?.name ?? techId;
    visits.sort((a, b) => a.start - b.start);
    // Jämför med det besök som slutar senast hittills, så att ett långt besök inte döljer en krock längre fram.
    let last = visits[0];
    for (const b of visits.slice(1)) {
      if (b.start < last.end) {
        overlaps.add(
          `${name} ${fmtDate(date)}: ${last.ref} och ${b.ref} (${Math.min(last.end, b.end) - b.start} min)`,
          // Det senare bokade jobbet är det som bör flyttas, det andra har kunden fått först.
          { techId, jobIds: [b.id] },
        );
      }
      if (b.end > last.end) last = b;
    }
  }

  // Behörighet på varje planerat besök framåt.
  for (const job of state.jobs) {
    if (!isOpen(job) || !job.assignment) continue;
    const required = types.get(job.typeId)?.skills ?? [];
    // Alla dagar räknas, eftersom en behörighet kan gå ut mitt i ett flerdagarsjobb. Ett fynd per jobb.
    for (const visit of job.assignment.visits) {
      if (visit.date < ctx.today) continue;
      const crew = visit.techIds
        .map((id) => state.techs.find((t) => t.id === id))
        .filter((t): t is Technician => !!t);
      const missing = required.filter((s) => !crew.some((t) => validSkills(t, visit.date).includes(s)));
      if (missing.length) {
        unqualified.add(
          `${job.ref} hos ${crew.map((t) => t.name).join(' och ')} saknar ${missing.map(skillLabel).join(', ').toLowerCase()}`,
          { jobIds: [job.id], techId: crew[0]?.id },
        );
        break;
      }
    }
  }

  const add = (list: IssueList, severity: Severity, code: string, title: string, action: string) => {
    const lines = list.lines;
    if (!lines.length) return;
    out.push(
      finding(ctx, {
        severity,
        category: 'schema',
        code,
        title: `${title} (${lines.length})`,
        detail: lines.slice(0, 3).join('. ') + (lines.length > 3 ? `. Och ${lines.length - 3} till.` : '.'),
        action,
        extraWeight: lines.length * 5,
        subject: list.subject(),
      }),
    );
  };
  add(
    overlaps,
    'kritisk',
    'schema_overlap',
    'Dubbelbokning',
    'Planera om firman och undersök hur bokningen uppstod.',
  );
  add(
    unsynced,
    'kritisk',
    'schema_unsynced',
    'Tvåmannajobb börjar inte samtidigt',
    'Planera om. Kvarstår felet är det ett fel i synken i planeraren.',
  );
  add(
    offDuty,
    'kritisk',
    'schema_off_duty',
    'Tekniker bokad när hen är ledig',
    'Flytta jobben eller lås upp dem så att planeraren kan flytta dem.',
  );
  add(
    unqualified,
    'kritisk',
    'schema_unqualified',
    'Jobb hos tekniker utan behörighet',
    'Flytta jobben till någon med behörighet, eller förnya behörigheten.',
  );
  add(
    overtime,
    'varning',
    'schema_overtime',
    'Dagar över arbetstid',
    'Se över handflyttade jobb de dagarna, eller tillåt övertid i inställningarna.',
  );
  add(
    outsideWindow,
    'varning',
    'schema_window',
    'Besök efter kundens tidsfönster',
    'Kontakta kunden eller flytta besöket.',
  );
  return out;
}

// ------------------------------------------------------------------ Planeringen

function checkPlanning(ctx: Context, metrics: OrgMetrics): Finding[] {
  const { state } = ctx;
  const out: Finding[] = [];

  const unplanned = state.jobs.filter((j) => j.status === 'ny' && !j.assignment);
  if (unplanned.length) {
    const urgent = unplanned.filter((j) => j.priority === 1);
    const reasons = new Map<string, string[]>();
    for (const j of unplanned) {
      const r = j.unplannedReason ?? 'Inte planerad än.';
      pushTo(reasons, r, j.ref);
    }
    const detail = [...reasons].map(([reason, refs]) => `${refList(refs)}: ${reason}`).join(' ');
    out.push(
      finding(ctx, {
        // Ett eller två jobb utanför perioden är en vanlig kö. Fler än så, eller något akut, är det inte.
        severity: urgent.length ? 'kritisk' : unplanned.length >= LIMITS.unplannedWarn ? 'varning' : 'info',
        category: 'planering',
        code: 'plan_unplanned',
        title: urgent.length
          ? `${urgent.length} akuta jobb får inte plats`
          : `${unplanned.length} jobb får inte plats`,
        detail,
        action: 'Orsaken står per jobb. Oftast saknas behörighet eller kapacitet.',
        extraWeight: unplanned.length * 3 + urgent.length * 20,
        subject: { jobIds: unplanned.map((j) => j.id) },
      }),
    );
  }

  const late = state.jobs.filter((j) => isOpen(j) && j.assignment?.late);
  if (late.length) {
    out.push(
      finding(ctx, {
        severity: 'varning',
        category: 'planering',
        code: 'plan_late',
        title: `${late.length} jobb hamnar efter sitt sista datum`,
        detail: `${refList(late.map((j) => j.ref))}.`,
        action: 'Prata med kunderna om nytt datum, eller frigör kapacitet.',
        extraWeight: late.length * 3,
        subject: { jobIds: late.map((j) => j.id) },
      }),
    );
  }

  const missed = state.jobs.filter((j) => isStale(j, ctx.today));
  if (missed.length) {
    out.push(
      finding(ctx, {
        severity: 'varning',
        category: 'planering',
        code: 'plan_missed',
        title: `${missed.length} jobb blev inte gjorda på sin dag`,
        detail: `${refList(missed.map((j) => j.ref))}. De planeras om framåt nästa gång appen öppnas.`,
        action: 'Kontrollera om jobben gjordes men inte markerades som klara.',
        extraWeight: missed.length * 2,
        subject: { jobIds: missed.map((j) => j.id) },
      }),
    );
  }

  // Beläggning per tekniker de närmaste fem arbetsdagarna.
  const full: string[] = [];
  for (const tech of state.techs.filter((t) => t.active)) {
    const days = ctx.workdays.filter((d) => availableOn(tech, d));
    if (!days.length) continue;
    const capacity = days.length * (tech.workEnd - tech.workStart - state.settings.lunchMin);
    const work = days.reduce(
      (sum, d) => sum + (ctx.routes.get(d)?.find((r) => r.techId === tech.id)?.work ?? 0),
      0,
    );
    if (work / capacity >= LIMITS.fullyBooked) full.push(`${tech.name} ${pct(work / capacity)}`);
  }
  if (full.length) {
    out.push(
      finding(ctx, {
        severity: 'info',
        category: 'planering',
        code: 'plan_fully_booked',
        title: `${full.length} tekniker fullbokade de närmaste fem dagarna`,
        detail: `${full.join(', ')}.`,
        action: 'Nya jobb hamnar längre fram. Överväg extra personal eller övertid.',
      }),
    );
  }

  // Tekniker som jobbar nästa arbetsdag men inte har något jobb. Firman betalar för tiden ändå.
  const next = ctx.workdays.find((d) => d > ctx.today);
  if (next) {
    const idle = state.techs.filter(
      (t) => availableOn(t, next) && !ctx.routes.get(next)?.some((r) => r.techId === t.id && r.stops.length),
    );
    if (idle.length) {
      // Jobb längre fram som någon av dem får göra ensam. Kunden kanske kan ta en tidigare tid.
      const later = state.jobs.filter((j) => {
        const type = state.jobTypes.find((t) => t.id === j.typeId);
        const first = j.assignment?.visits[0]?.date ?? j.earliest;
        return (
          (j.status === 'ny' || j.status === 'planerad') &&
          j.crew === 1 &&
          !!type &&
          !!first &&
          first > next &&
          idle.some((t) => type.skills.every((s) => validSkills(t, next).includes(s)))
        );
      });
      out.push(
        finding(ctx, {
          severity: idle.length >= LIMITS.idleWarning ? 'varning' : 'info',
          category: 'planering',
          code: 'plan_idle',
          title: `${idle.length} tekniker utan jobb ${fmtDate(next, ctx.today).toLowerCase()}`,
          detail: `${idle.map((t) => t.name).join(', ')}. ${
            later.length
              ? `${later.length} jobb längre fram kan göras av någon av dem.`
              : 'Inga jobb längre fram passar deras behörigheter.'
          }`,
          action: later.length
            ? 'Fråga kunderna om de kan ta en tidigare tid, eller boka service. Se Beläggning på tavlan.'
            : 'Boka service eller besök, eller låna ut teknikern till ett annat lag.',
          extraWeight: idle.length,
          subject: { techIds: idle.map((t) => t.id), jobIds: later.slice(0, 20).map((j) => j.id) },
        }),
      );
    }
  }

  if (metrics.activeTechs && metrics.utilization < LIMITS.lowUtilization && metrics.jobsNext5Days > 0) {
    out.push(
      finding(ctx, {
        severity: 'info',
        category: 'planering',
        code: 'plan_low_utilization',
        title: `Låg beläggning: ${pct(metrics.utilization)}`,
        detail: `${metrics.jobsNext5Days} jobb de närmaste fem arbetsdagarna för ${metrics.activeTechs} tekniker.`,
        action: 'Ett tillfälle att ta in fler jobb eller boka service.',
      }),
    );
  }

  if (metrics.travelShare > LIMITS.highTravelShare) {
    out.push(
      finding(ctx, {
        severity: 'varning',
        category: 'planering',
        code: 'plan_travel',
        title: `${pct(metrics.travelShare)} av tiden går till körning`,
        detail: 'Jobben ligger utspridda i förhållande till var teknikerna utgår från.',
        action: 'Se över teknikernas startadresser eller vilka områden firman tar jobb i.',
      }),
    );
  }

  return out;
}

// ------------------------------------------------------------------ Datakvalitet

function checkData(ctx: Context): Finding[] {
  const { state } = ctx;
  const out: Finding[] = [];
  const open = state.jobs.filter(isOpen);

  const vague = open.filter((j) => j.address.precision === 'ort' || j.address.precision === 'postnummer');
  const missing = open.filter((j) => !j.address.pos);
  if (missing.length) {
    out.push(
      finding(ctx, {
        severity: 'varning',
        category: 'data',
        code: 'data_no_position',
        title: `${missing.length} jobb saknar position`,
        detail: `${refList(missing.map((j) => j.ref))}. Restiden till dem är en grov uppskattning.`,
        action: 'Rätta adressen, oftast saknas ort eller postnummer.',
        extraWeight: missing.length * 3,
        subject: { jobIds: missing.map((j) => j.id) },
      }),
    );
  }
  if (vague.length) {
    out.push(
      finding(ctx, {
        severity: 'info',
        category: 'data',
        code: 'data_vague_position',
        title: `${vague.length} jobb har bara ortens position`,
        detail: `${refList(vague.map((j) => j.ref))}.`,
        action: 'Restiden blir ungefärlig. Kontrollera gatuadressen.',
        subject: { jobIds: vague.map((j) => j.id) },
      }),
    );
  }

  const homeless = state.techs.filter((t) => t.active && !startOf(t, state.settings).pos);
  if (homeless.length) {
    out.push(
      finding(ctx, {
        severity: 'varning',
        category: 'data',
        code: 'data_tech_home',
        title: `${homeless.length} tekniker saknar startadress`,
        detail: `${homeless.map((t) => t.name).join(', ')}.`,
        action: 'Lägg in var dagen börjar, annars blir första och sista körningen fel.',
        subject: { techIds: homeless.map((t) => t.id) },
      }),
    );
  }

  // Jobbtyper med öppna jobb som ingen kan göra.
  const active = state.techs.filter((t) => t.active);
  for (const type of state.jobTypes) {
    const jobs = open.filter((j) => j.typeId === type.id);
    if (!jobs.length) continue;
    const able = (ids: Technician[]) =>
      type.skills.every((s) => ids.some((t) => validSkills(t, ctx.today).includes(s)));
    const possible =
      type.crew === 1
        ? active.some((t) => able([t]))
        : active.some((a, i) => active.slice(i + 1).some((b) => able([a, b])));
    if (!possible) {
      out.push(
        finding(ctx, {
          severity: 'kritisk',
          category: 'data',
          code: 'data_no_crew',
          title: `Ingen kan göra ${type.name.toLowerCase()}`,
          detail: `${jobs.length} öppna jobb kräver ${type.skills.map(skillLabel).join(', ').toLowerCase()}${type.crew === 2 ? ' och två tekniker' : ''}.`,
          action: 'Lägg till behörigheten på en tekniker eller ta in en underentreprenör.',
          extraWeight: jobs.length * 5,
          subject: { typeId: type.id, jobIds: jobs.map((j) => j.id) },
        }),
      );
    }
  }

  // Sträckor utan vägdata. Korta körningar inom samma punkt (olika adresser i samma ort) räknas inte.
  let legs = 0;
  let estimated = 0;
  for (const routes of ctx.routes.values())
    for (const r of routes) {
      const tech = state.techs.find((t) => t.id === r.techId);
      let from = tech && startOf(tech, state.settings).pos;
      for (const st of r.stops) {
        const to = st.stop.address.pos;
        const samePoint = !!from && !!to && haversineKm(from, to) < 0.03;
        if (!samePoint) {
          legs++;
          if (st.estimated) estimated++;
        }
        from = to;
      }
    }
  if (legs >= 10 && estimated / legs > 0.2) {
    out.push(
      finding(ctx, {
        severity: 'info',
        category: 'data',
        code: 'data_estimated_travel',
        title: `${pct(estimated / legs)} av restiderna är uppskattade`,
        detail: 'Vägnätet har inte kunnat nås för de sträckorna.',
        action: 'Kontrollera att ruttjänsten svarar (se fel nedan).',
      }),
    );
  }

  return out;
}

// ------------------------------------------------------------------ Tidsuppskattning

function checkEstimates(ctx: Context): Finding[] {
  const out: Finding[] = [];
  for (const s of actualVsEstimate(ctx.state.jobs, ctx.state.jobTypes)) {
    if (s.n < LIMITS.estimateMinJobs) continue;
    const type = ctx.state.jobTypes.find((t) => t.id === s.typeId);
    const name = type?.name ?? s.typeId;
    const diff = s.factor - 1;
    if (Math.abs(diff) < LIMITS.estimateDrift) continue;
    const longer = diff > 0;
    out.push(
      finding(ctx, {
        severity: longer ? 'varning' : 'info',
        category: 'tidsuppskattning',
        code: `estimate_${s.typeId}`,
        title: `${name} tar ${pct(Math.abs(diff))} ${longer ? 'längre' : 'kortare'} än planerat`,
        detail: `Snitt ${fmtDuration(s.avgActual)} mot planerat ${fmtDuration(s.avgEstimate)}, ${s.n} avslutade jobb.`,
        action: longer
          ? 'Justera standardtiden, annars spricker dagarna. Görs med en knapp under Jobbtyper.'
          : 'Standardtiden kan sänkas, så får fler jobb plats.',
        extraWeight: Math.round(Math.abs(diff) * 50),
        subject: { typeId: s.typeId },
      }),
    );
  }
  return out;
}

// ------------------------------------------------------------------ Egenkontroll

function checkChecklists(ctx: Context): { findings: Finding[]; rate: number | null } {
  const since = ctx.now.getTime() - 7 * DAY;
  const types = new Map(ctx.state.jobTypes.map((t) => [t.id, t]));
  const done = ctx.state.jobs.filter(
    (j) => j.status === 'klar' && j.finishedAt && Date.parse(j.finishedAt) >= since,
  );
  if (!done.length) return { findings: [], rate: null };
  const incomplete = done.filter((j) => (types.get(j.typeId)?.checklist ?? []).some((c) => !j.checklist[c]));
  const rate = 1 - incomplete.length / done.length;
  if (rate >= LIMITS.checklistRate) return { findings: [], rate };
  return {
    rate,
    findings: [
      finding(ctx, {
        severity: 'varning',
        category: 'egenkontroll',
        code: 'checklist_incomplete',
        title: `Egenkontroll saknas på ${incomplete.length} av ${done.length} avslutade jobb`,
        detail: `Senaste 7 dagarna: ${refList(incomplete.map((j) => j.ref))}.`,
        action: 'Egenkontrollen ska dokumenteras. Påminn teknikerna eller komplettera i efterhand.',
        extraWeight: incomplete.length * 2,
      }),
    ],
  };
}

// ------------------------------------------------------------------ Behörigheter

function checkCertificates(ctx: Context): Finding[] {
  const out: Finding[] = [];
  const horizon = addDays(ctx.today, LIMITS.expiryWarnDays);
  for (const tech of ctx.state.techs.filter((t) => t.active)) {
    for (const [skill, expires] of Object.entries(tech.skillExpiry ?? {})) {
      if (!tech.skills.includes(skill) || expires > horizon) continue;
      const expired = expires < ctx.today;
      out.push(
        finding(ctx, {
          severity: expired ? 'kritisk' : 'varning',
          category: 'behörighet',
          code: `cert_${tech.id}_${skill}`,
          title: expired
            ? `${tech.name}s behörighet för ${skillLabel(skill).toLowerCase()} har gått ut`
            : `${tech.name}s behörighet för ${skillLabel(skill).toLowerCase()} går ut ${fmtDate(expires)}`,
          detail: expired
            ? `Gick ut ${fmtDate(expires)}. Planeraren ger inte längre ${tech.name} sådana jobb.`
            : `Om ${Math.round((Date.parse(expires) - Date.parse(ctx.today)) / DAY)} dagar.`,
          action: 'Boka förnyelse av behörigheten.',
          subject: { techIds: [tech.id], skill },
        }),
      );
    }
  }
  return out;
}

// ------------------------------------------------------------------ Tekniska fel

function checkErrors(ctx: Context): Finding[] {
  const out: Finding[] = [];
  const now = ctx.now.getTime();
  const errors = ctx.org.events.filter((e) => e.level === 'error');
  const recent = errors.filter((e) => now - Date.parse(e.at) <= DAY);
  const week = errors.filter((e) => now - Date.parse(e.at) > DAY && now - Date.parse(e.at) <= 8 * DAY);

  const byCode = new Map<string, typeof recent>();
  for (const e of recent) pushTo(byCode, e.code, e);

  for (const [code, list] of byCode) {
    const baseline = week.filter((e) => e.code === code).length / 7;
    const spike =
      list.length >= LIMITS.errorSpikeMin && list.length >= LIMITS.errorSpikeFactor * Math.max(baseline, 0.5);
    const versions = [...new Set(list.map((e) => e.version).filter(Boolean))];
    const latest = list.reduce((a, b) => (b.at > a.at ? b : a));
    // Enstaka fel är vardag. Först flera samma dygn, eller en ökning, är värda att agera på.
    const severity: Severity = spike ? 'kritisk' : list.length >= 3 ? 'varning' : 'info';
    out.push(
      finding(ctx, {
        severity,
        category: 'fel',
        code: `error_${code}`,
        title: spike ? `Ökning av fel: ${code}` : `${list.length} fel: ${code}`,
        detail:
          `${list.length} senaste dygnet (snitt ${baseline.toFixed(1).replace('.', ',')} per dag förra veckan). ` +
          `Senaste: "${latest.message}".` +
          (versions.length === 1 ? ` Alla i version ${versions[0]}.` : ''),
        action: spike
          ? 'Undersök direkt. Hör av er till firman om det påverkar dem.'
          : 'Undersök när tid finns.',
        extraWeight: list.length * (spike ? 4 : 1),
      }),
    );
  }

  const runs = ctx.org.planRuns.filter((r) => now - Date.parse(r.at) <= DAY);
  if (runs.length) {
    const avg = runs.reduce((s, r) => s + r.ms, 0) / runs.length;
    if (avg > LIMITS.slowPlanMs) {
      out.push(
        finding(ctx, {
          severity: 'varning',
          category: 'fel',
          code: 'plan_slow',
          title: `Planeringen tar ${(avg / 1000).toFixed(1).replace('.', ',')} s`,
          detail: `Snitt för ${runs.length} körningar senaste dygnet. Appen känns trög vid varje ändring.`,
          action: 'Firman har vuxit. Flytta planeringen till en bakgrundstråd.',
        }),
      );
    }
  }
  return out;
}

// ------------------------------------------------------------------ Användning

function checkUsage(ctx: Context, daysSinceActive: number | null): Finding[] {
  if (daysSinceActive == null || daysSinceActive < LIMITS.inactiveDays) return [];
  return [
    finding(ctx, {
      severity: 'varning',
      category: 'användning',
      code: 'usage_inactive',
      title: `Ingen har använt appen på ${daysSinceActive} dagar`,
      detail: 'Firman kan ha gått tillbaka till sitt gamla sätt att planera.',
      action: 'Ring kontaktpersonen och fråga hur det går.',
      extraWeight: daysSinceActive,
    }),
  ];
}

// ------------------------------------------------------------------ Samlat

/** De närmaste `count` arbetsdagarna från och med `from` (måndag–fredag, inte helgdag). */
export function nextWorkdays(from: ISODate, count: number): ISODate[] {
  const days: ISODate[] = [];
  for (let d = from; days.length < count; d = addDays(d, 1)) {
    if (weekday(d) <= 5 && !holidayName(d)) days.push(d);
  }
  return days;
}

export function computeMetrics(ctx: Context, checklistRate: number | null): OrgMetrics {
  const { state } = ctx;
  const active = state.techs.filter((t) => t.active);
  let capacity = 0;
  let work = 0;
  let travel = 0;
  let overtimeDays = 0;
  const jobs = new Set<string>();

  for (const day of ctx.workdays) {
    for (const tech of active)
      if (availableOn(tech, day)) capacity += tech.workEnd - tech.workStart - state.settings.lunchMin;
    for (const r of ctx.routes.get(day) ?? []) {
      work += r.work;
      travel += r.travel;
      if (r.overtime > 0) overtimeDays++;
      r.stops.forEach((s) => jobs.add(s.stop.jobId));
    }
  }

  const now = ctx.now.getTime();
  const runs = ctx.org.planRuns.filter((r) => now - Date.parse(r.at) <= DAY);
  return {
    techs: state.techs.length,
    activeTechs: active.length,
    jobsNext5Days: jobs.size,
    unplanned: state.jobs.filter((j) => j.status === 'ny' && !j.assignment).length,
    utilization: capacity ? work / capacity : 0,
    travelShare: work + travel ? travel / (work + travel) : 0,
    overtimeDays,
    errors24h: ctx.org.events.filter((e) => e.level === 'error' && now - Date.parse(e.at) <= DAY).length,
    checklistRate,
    planMs: runs.length ? Math.round(runs.reduce((s, r) => s + r.ms, 0) / runs.length) : null,
    // Aldrig negativt, även om en klocka går före.
    daysSinceActive: ctx.org.lastActiveAt
      ? Math.max(0, Math.floor((now - Date.parse(ctx.org.lastActiveAt)) / DAY))
      : null,
  };
}

/** Kör alla kontroller på en firma. */
export function checkOrg(
  org: OrgData,
  today: ISODate,
  now: Date,
): { findings: Finding[]; metrics: OrgMetrics } {
  const routes = new Map<ISODate, TimedRoute[]>();
  for (let i = 0; i < LIMITS.scheduleDays; i++) {
    const date = addDays(today, i);
    routes.set(date, buildRoutes(org.state, date));
  }
  const ctx: Context = { org, state: org.state, today, now, routes, workdays: nextWorkdays(today, 5) };
  const checklists = checkChecklists(ctx);
  const metrics = computeMetrics(ctx, checklists.rate);
  const findings = [
    ...checkErrors(ctx),
    ...checkScheduleInvariants(ctx),
    ...checkData(ctx),
    ...checkCertificates(ctx),
    ...checkPlanning(ctx, metrics),
    ...checkEstimates(ctx),
    ...checklists.findings,
    ...checkUsage(ctx, metrics.daysSinceActive),
  ].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.weight - a.weight);
  return { findings, metrics };
}

export const CATEGORY_LABEL: Record<Category, string> = {
  fel: 'Tekniska fel',
  schema: 'Fel i schemat',
  planering: 'Planering',
  data: 'Datakvalitet',
  tidsuppskattning: 'Tidsuppskattning',
  egenkontroll: 'Egenkontroll',
  behörighet: 'Behörigheter',
  användning: 'Användning',
};
