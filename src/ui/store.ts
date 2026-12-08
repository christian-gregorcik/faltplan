import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_JOB_TYPES, DEFAULT_SETTINGS } from '../core/catalog';
import { todayISO } from '../core/dates';
import { demoState } from '../core/jobs';
import { ensureTravel, onRoutingError, travelCache } from '../core/routing';
import { startOf, type PlanResult } from '../core/scheduler';
import type { AppState, ID, Job, JobType, LatLng, Technician } from '../core/types';
import { createBackend, type Backend } from '../data/repo';
import { rebaseState } from '../data/rows';
import { telemetry } from '../data/telemetry';
import { planClient } from './planClient';
import { loadTrafficLegs, refreshTrafficLegs } from './trafficLegs';

// Ruttjänsten ligger i core och känner inte till felloggen, så kopplingen görs här.
onRoutingError((message) => telemetry.log('warning', 'routing_unavailable', message));

export function nowMinutes() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

export function planOptions() {
  return { from: todayISO(), nowMin: nowMinutes() };
}

/** Fyller i fält som saknas i äldre sparade versioner. */
function migrate(s: AppState): AppState {
  return {
    ...s,
    settings: { ...DEFAULT_SETTINGS, ...s.settings },
    jobTypes: s.jobTypes?.length ? s.jobTypes : (structuredClone(DEFAULT_JOB_TYPES) as JobType[]),
    partners: s.partners ?? [],
    techs: Array.isArray(s.techs) ? s.techs : [],
    jobs: (Array.isArray(s.jobs) ? s.jobs : []).map((j) => ({
      ...j,
      log: j.log ?? [],
      checklist: j.checklist ?? {},
      tasks: j.tasks ?? [],
    })),
    seq: s.seq ?? 0,
  };
}

export interface Store {
  state: AppState;
  /** Lagringen, synken och supporten. */
  backend: Backend;
  lastPlan: PlanResult | null;
  /** Räknas upp när användaren har bett om en planering. Styr notisen. */
  planSeq: number;
  /** Sant medan planeraren räknar. Appen går att använda under tiden. */
  planning: boolean;
  saving: boolean;
  error: string | null;
  /** `quiet`: planera om utan notisen om hela planen, när vyn själv visar vad som hände. */
  update: (fn: (s: AppState) => AppState, opts?: { replan?: boolean; quiet?: boolean }) => void;
  replan: () => void;
  patchJob: (
    id: ID,
    patch: Partial<Job> | ((j: Job) => Partial<Job>),
    opts?: { replan?: boolean; log?: string },
  ) => void;
  patchTech: (id: ID, patch: Partial<Technician>, opts?: { replan?: boolean }) => void;
  reset: (s: AppState) => void;
}

/** Ändrar ett jobb och skriver eventuellt en rad i dess logg. Delas av alla Store. */
export function withJobPatch(
  s: AppState,
  id: ID,
  patch: Partial<Job> | ((j: Job) => Partial<Job>),
  log?: string,
): AppState {
  return {
    ...s,
    jobs: s.jobs.map((j) => {
      if (j.id !== id) return j;
      const p = typeof patch === 'function' ? patch(j) : patch;
      return { ...j, ...p, log: log ? [...j.log, { at: new Date().toISOString(), text: log }] : j.log };
    }),
  };
}

export function withTechPatch(s: AppState, id: ID, patch: Partial<Technician>): AppState {
  return { ...s, techs: s.techs.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

const TRAVEL_KEY = 'faltplan:travel:v1';

function loadTravel() {
  try {
    const raw = localStorage.getItem(TRAVEL_KEY);
    if (raw) travelCache.load(JSON.parse(raw));
  } catch {
    /* ingen sparad cache */
  }
}

function saveTravel() {
  try {
    localStorage.setItem(TRAVEL_KEY, JSON.stringify(travelCache.toJSON()));
  } catch {
    /* fullt eller blockerat, cachen finns kvar i minnet */
  }
}

/** Alla punkter som planeraren behöver restider mellan. */
function planPoints(s: AppState): LatLng[] {
  const pts: LatLng[] = [];
  for (const t of s.techs) {
    const start = startOf(t, s.settings).pos;
    if (t.active && start) pts.push(start);
  }
  for (const j of s.jobs)
    if (j.status !== 'avbokad' && j.status !== 'klar' && j.address.pos) pts.push(j.address.pos);
  return pts;
}

/**
 * Appens data och allt som ändrar den. `store` är null tills datan är inläst. `loadError` säger varför
 * den inte gick att läsa in, och då visas inte appen alls.
 */
export function useStore(): { store: Store | null; loadError: string | null } {
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastPlan, setLastPlan] = useState<PlanResult | null>(null);
  const [planSeq, setPlanSeq] = useState(0);
  const [planning, setPlanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backend, setBackend] = useState<Backend | null>(null);
  const repoRef = useRef<Backend['repo'] | null>(null);
  const stateRef = useRef<AppState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const fetching = useRef(false);
  const refining = useRef(false);
  const backendRef = useRef<Backend | null>(null);
  const planId = useRef(0);
  const planRef = useRef<(next: AppState, byUser: boolean) => void>(() => {});

  const persist = useCallback((s: AppState) => {
    window.clearTimeout(timer.current);
    setSaving(true);
    timer.current = window.setTimeout(() => {
      repoRef.current
        ?.save(s)
        .then(() => setError(null))
        .catch((e: unknown) => {
          const message = e instanceof Error ? e.message : String(e);
          telemetry.log('error', 'save_failed', message);
          setError(message);
        })
        .finally(() => setSaving(false));
    }, 300);
  }, []);

  const commit = useCallback(
    (next: AppState) => {
      stateRef.current = next;
      setState(next);
      persist(next);
    },
    [persist],
  );

  /** Hämtar saknade restider från vägnätet i bakgrunden och planerar om när de kommit. */
  const fillTravel = useCallback(async () => {
    if (fetching.current || !stateRef.current) return;
    fetching.current = true;
    try {
      const added = await ensureTravel(planPoints(stateRef.current));
      if (added > 0 && stateRef.current) {
        saveTravel();
        planRef.current(stateRef.current, false);
      }
    } finally {
      fetching.current = false;
    }
  }, []);

  /**
   * Googles restider med trafik för dagens färdiga rutter. Planerar om när de ändrar dagen.
   * Bara planerarens enhet frågar: teknikern ser planen som planeraren har lagt.
   */
  const refineTraffic = useCallback(async () => {
    const b = backendRef.current;
    const s = stateRef.current;
    if (!b?.roadLegs || !s || refining.current || b.repo.getStatus().role === 'tekniker') return;
    refining.current = true;
    try {
      const changed = await refreshTrafficLegs(s, b.roadLegs, nowMinutes());
      if (changed && stateRef.current) planRef.current(stateRef.current, false);
    } finally {
      refining.current = false;
    }
  }, []);

  /**
   * Ändringen syns direkt och planeringen räknas i en egen tråd. Hinner användaren ändra något
   * under tiden läggs ändringen ovanpå den nya planen. Kommer en ny planering före svaret slängs
   * det gamla svaret, eftersom det bygger på ett läge som inte längre gäller.
   */
  const plan = useCallback(
    (next: AppState, byUser: boolean) => {
      commit(next);
      const id = ++planId.current;
      setPlanning(true);
      void planClient.plan(next, planOptions()).then((r) => {
        if (id !== planId.current || !stateRef.current) return;
        const current = stateRef.current;
        const planned = current === next ? r.state : rebaseState(next, current, r.state);
        const { ms, planned: count, travel } = r.result.stats;
        telemetry.planRun({ ms, planned: count, unplanned: r.result.unplanned.length, travelMin: travel });
        setLastPlan(r.result);
        if (byUser) setPlanSeq((n) => n + 1);
        setPlanning(false);
        commit(planned);
        void fillTravel().then(refineTraffic);
      });
    },
    [commit, fillTravel, refineTraffic],
  );

  useEffect(() => {
    planRef.current = plan;
  }, [plan]);

  useEffect(() => {
    let off: (() => void) | undefined;
    (async () => {
      loadTravel();
      loadTrafficLegs();
      const b = await createBackend();
      backendRef.current = b;
      const repo = b.repo;
      repoRef.current = repo;
      let s: AppState | null = null;
      try {
        s = await repo.load();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      setBackend(b);
      if (!s && b.kind === 'supabase') {
        // Firmans data gick inte att hämta, oftast för att nätet saknas första gången appen öppnas på
        // enheten. Visa inte en tom firma i stället: den skulle sparas och skickas upp när nätet kom
        // tillbaka, och då skriva över firmans riktiga inställningar.
        setLoadError('Kunde inte hämta firmans data. Kontrollera nätet och försök igen.');
        return;
      }
      // Planera om vid start: gamla dagar faller bort och nya jobb får plats.
      // En tekniker planerar inte, hen ser det planeraren har bestämt.
      const technician = repo.getStatus().role === 'tekniker';
      const initial = s ? migrate(s) : demoState();
      if (technician) commit(initial);
      else plan(initial, false);
      // Någon annan har ändrat något. Det som användaren hunnit ändra under tiden läggs ovanpå.
      off = repo.subscribe(() => {
        if (!stateRef.current) return;
        const rebased = repo.rebase(stateRef.current);
        if (rebased === stateRef.current) return;
        const next = migrate(rebased);
        stateRef.current = next;
        setState(next);
        persist(next);
      });
    })();
    return () => off?.();
  }, [plan, commit, persist]);

  const replan = useCallback(() => plan(stateRef.current!, true), [plan]);

  const update = useCallback<Store['update']>(
    (fn, opts) => {
      telemetry.touch();
      const next = fn(stateRef.current!);
      if (opts?.replan) plan(next, !opts.quiet);
      else commit(next);
    },
    [commit, plan],
  );

  const patchJob = useCallback<Store['patchJob']>(
    (id, patch, opts) => update((s) => withJobPatch(s, id, patch, opts?.log), opts),
    [update],
  );

  const patchTech = useCallback<Store['patchTech']>(
    (id, patch, opts) => update((s) => withTechPatch(s, id, patch), opts),
    [update],
  );

  const reset = useCallback((s: AppState) => void plan(migrate(s), true), [plan]);

  const store = useMemo(
    () =>
      state && backend
        ? {
            state,
            backend,
            lastPlan,
            planSeq,
            planning,
            saving,
            error,
            update,
            replan,
            patchJob,
            patchTech,
            reset,
          }
        : null,
    [state, backend, lastPlan, planSeq, planning, saving, error, update, replan, patchJob, patchTech, reset],
  );
  return { store, loadError };
}
