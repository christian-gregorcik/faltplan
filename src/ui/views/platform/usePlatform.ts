import { useCallback, useEffect, useMemo, useState } from 'react';
import { todayISO } from '../../../core/dates';
import { demoPlatform } from '../../../core/ops/demoPlatform';
import { buildMorningReport } from '../../../core/ops/report';
import type { MorningReport, OrgData } from '../../../core/ops/types';
import {
  ACTIONS,
  activeGrant,
  hasAccess,
  preview,
  describe,
  snapshotOf,
  undo,
  type AccessPolicy,
  type ActionId,
  type ActionParams,
  type ActionRecord,
  type Grant,
  type Preview,
} from '../../../core/support';
import type { AppState, ID } from '../../../core/types';
import type { OrgEditor } from '../../../data/repo';
import { newId, type OrgEvent, type SupportData } from '../../../data/support';
import { telemetry } from '../../../data/telemetry';
import { useOnline, useSupport } from '../../hooks';
import { nowMinutes, type Store } from '../../store';

export const OWN_ORG_ID = 'egen';

export type RunResult = { ok: true; changes: string[] } | { ok: false; reason: string };

export interface Access {
  has: boolean;
  policy: AccessPolicy;
  grant?: Grant;
}

export interface Platform {
  /** Firmor vars data finns här: demofirmorna och den egna. I drift bara de supporten har öppnat. */
  orgs: OrgData[];
  /** Felloggen för alla firmor, nyast först. */
  events: OrgEvent[];
  report: MorningReport | null;
  /** Antal genererade demofirmor, medan de skapas. */
  progress: number;
  support: SupportData;
  online: boolean;
  backend: Store['backend'];
  access(orgId: ID): Access;
  stateOf(orgId: ID): AppState | undefined;
  /** Hämtar en firmas data från servern (drift). I demon finns den redan. */
  loadOrg(orgId: ID): Promise<void>;
  /** Vad åtgärden skulle ändra, utan att spara något. */
  preview(orgId: ID, action: ActionId, params: ActionParams): Preview | null;
  run(orgId: ID, action: ActionId, params: ActionParams): Promise<RunResult>;
  /**
   * Sparar en ändring som planeraren har gjort direkt i firmans schema. Samma krav som för
   * åtgärderna: nät och tillgång. Ändringen loggas och går att ångra.
   */
  edit(orgId: ID, next: AppState, before?: AppState): Promise<RunResult>;
  undo(record: ActionRecord): Promise<RunResult>;
}

// Demofirmorna genereras en gång per dag och delas mellan vyerna.
let cache: { date: string; orgs: OrgData[] } | null = null;

const OVERRIDES_KEY = 'faltplan:demo-orgs:v1';

/** Demofirmor som supporten har ändrat i. Gäller bara samma dag, sedan skapas firmorna på nytt. */
function readOverrides(today: string): Record<ID, AppState> {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    const v = raw ? (JSON.parse(raw) as { date: string; states: Record<ID, AppState> }) : null;
    return v?.date === today ? v.states : {};
  } catch {
    return {};
  }
}

function writeOverrides(today: string, states: Record<ID, AppState>) {
  try {
    localStorage.setItem(OVERRIDES_KEY, JSON.stringify({ date: today, states }));
  } catch {
    /* gäller tills sidan laddas om */
  }
}

/**
 * Plattformens data: den egna firman (riktig data och felloggen från den här webbläsaren)
 * plus påhittade kundfirmor, och supportens ärenden, tillgångar och logg.
 */
export function usePlatform(store: Store): Platform {
  const today = todayISO();
  const { backend } = store;
  const online = useOnline();
  const { data: support } = useSupport(backend.support);
  const [demo, setDemo] = useState<OrgData[] | null>(cache?.date === today ? cache.orgs : null);
  const [progress, setProgress] = useState(0);
  const [overrides, setOverrides] = useState<Record<ID, AppState>>(() => readOverrides(today));
  // Drift: rapporten från servern, felloggen och de firmor supporten har öppnat.
  const hosted = backend.kind !== 'demo';
  const [hostedReport, setHostedReport] = useState<MorningReport | null>(null);
  const [hostedEvents, setHostedEvents] = useState<OrgEvent[]>([]);
  const [opened, setOpened] = useState<Record<ID, { state: AppState; editor: OrgEditor }>>({});

  useEffect(() => {
    if (!hosted) return;
    void backend.support
      .latestReport()
      .then(setHostedReport)
      .catch(() => undefined);
    void backend.support
      .recentEvents(14)
      .then(setHostedEvents)
      .catch(() => undefined);
  }, [hosted, backend, online]);

  useEffect(() => {
    if (demo || backend.kind !== 'demo') return;
    let cancelled = false;
    demoPlatform(today, new Date(), (n) => !cancelled && setProgress(n)).then((orgs) => {
      cache = { date: today, orgs };
      if (!cancelled) setDemo(orgs);
    });
    return () => {
      cancelled = true;
    };
  }, [demo, today, backend.kind]);

  const own = useMemo<OrgData>(() => {
    const log = telemetry.snapshot();
    return {
      id: OWN_ORG_ID,
      name: `${store.state.settings.companyName} (er firma)`,
      state: store.state,
      events: log.events,
      planRuns: log.planRuns,
      lastActiveAt: log.lastActiveAt,
    };
  }, [store.state]);

  const orgs = useMemo(
    () => [own, ...(demo ?? []).map((o) => (overrides[o.id] ? { ...o, state: overrides[o.id] } : o))],
    [own, demo, overrides],
  );
  const report = useMemo(
    () => (hosted ? hostedReport : demo ? buildMorningReport(orgs, today) : null),
    [hosted, hostedReport, demo, orgs, today],
  );
  const events = useMemo(
    () =>
      hosted
        ? hostedEvents
        : orgs
            .flatMap((o) => o.events.map((e) => ({ ...e, orgId: o.id, orgName: o.name })))
            .sort((a, b) => b.at.localeCompare(a.at)),
    [hosted, hostedEvents, orgs],
  );

  const stateOf = useCallback(
    (orgId: ID) => opened[orgId]?.state ?? orgs.find((o) => o.id === orgId)?.state,
    [orgs, opened],
  );

  const loadOrg = useCallback(
    async (orgId: ID) => {
      if (!hosted || !backend.editOrg || opened[orgId]) return;
      const editor = backend.editOrg(orgId);
      const state = await editor.load();
      setOpened((cur) => ({ ...cur, [orgId]: { state, editor } }));
    },
    [hosted, backend, opened],
  );

  const access = useCallback(
    (orgId: ID): Access => {
      const policy = stateOf(orgId)?.settings.supportAccess ?? 'av';
      const now = new Date();
      return {
        policy,
        has: hasAccess(policy, support.grants, orgId, now),
        grant: activeGrant(support.grants, orgId, now),
      };
    },
    [stateOf, support.grants],
  );

  const ctx = () => ({ today: todayISO(), nowMin: nowMinutes(), now: new Date() });

  const save = useCallback(
    async (orgId: ID, next: AppState) => {
      if (opened[orgId]) {
        await opened[orgId].editor.save(next);
        setOpened((cur) => ({ ...cur, [orgId]: { ...cur[orgId], state: next } }));
        return;
      }
      if (orgId === OWN_ORG_ID) {
        store.update(() => next);
        return;
      }
      setOverrides((cur) => {
        const states = { ...cur, [orgId]: next };
        writeOverrides(today, states);
        return states;
      });
    },
    [store, today, opened],
  );

  const guard = useCallback(
    (orgId: ID): string | null => {
      if (!online) return 'Kräver nät. Supporten ändrar aldrig i en firmas data utifrån en gammal kopia.';
      if (!access(orgId).has) return 'Firman har inte gett supporten tillgång just nu.';
      return null;
    },
    [online, access],
  );

  const previewFor = useCallback(
    (orgId: ID, action: ActionId, params: ActionParams) => {
      const s = stateOf(orgId);
      return s ? preview(s, action, params, ctx()) : null;
    },
    [stateOf],
  );

  const run = useCallback(
    async (orgId: ID, action: ActionId, params: ActionParams): Promise<RunResult> => {
      const blocked = guard(orgId);
      if (blocked) return { ok: false, reason: blocked };
      const s = stateOf(orgId);
      if (!s) return { ok: false, reason: 'Firmans data är inte laddad.' };
      const p = preview(s, action, params, ctx());
      if (!p.changes.length) return { ok: false, reason: 'Åtgärden ändrar ingenting.' };
      try {
        await save(orgId, p.next);
      } catch (e) {
        return { ok: false, reason: `Kunde inte spara: ${e instanceof Error ? e.message : String(e)}` };
      }
      await backend.support.recordAction({
        id: newId(),
        orgId,
        at: new Date().toISOString(),
        by: support.config.name,
        action,
        title: ACTIONS[action].label,
        changes: p.changes,
        snapshot: p.snapshot,
      });
      return { ok: true, changes: p.changes };
    },
    [guard, stateOf, save, backend, support.config.name],
  );

  const edit = useCallback(
    async (orgId: ID, next: AppState, from?: AppState): Promise<RunResult> => {
      const blocked = guard(orgId);
      if (blocked) return { ok: false, reason: blocked };
      // Den som ändrar flera gånger i rad skickar med läget före, eftersom vyn kanske inte har hunnit
      // visa den förra ändringen. Annars hamnar den förra ändringen i loggen två gånger.
      const before = from ?? stateOf(orgId);
      if (!before) return { ok: false, reason: 'Firmans data är inte laddad.' };
      const snapshot = snapshotOf(before, next);
      const changes = describe(snapshot, next);
      try {
        await save(orgId, next);
      } catch (e) {
        return { ok: false, reason: `Kunde inte spara: ${e instanceof Error ? e.message : String(e)}` };
      }
      // Bara ändringar som syns i schemat loggas. En tom ändring (samma plan igen) ger ingen rad.
      if (changes.length) {
        await backend.support.recordAction({
          id: newId(),
          orgId,
          at: new Date().toISOString(),
          by: support.config.name,
          action: 'plan_edit',
          title: changes[0],
          changes,
          snapshot,
        });
      }
      return { ok: true, changes };
    },
    [guard, stateOf, save, backend, support.config.name],
  );

  const undoRecord = useCallback(
    async (rec: ActionRecord): Promise<RunResult> => {
      const blocked = guard(rec.orgId);
      if (blocked) return { ok: false, reason: blocked };
      const s = stateOf(rec.orgId);
      if (!s) return { ok: false, reason: 'Firmans data är inte laddad.' };
      const r = undo(s, rec.snapshot);
      try {
        await save(rec.orgId, r.state);
      } catch (e) {
        return { ok: false, reason: `Kunde inte spara: ${e instanceof Error ? e.message : String(e)}` };
      }
      await backend.support.markUndone(rec.id);
      return { ok: true, changes: r.skipped };
    },
    [guard, stateOf, save, backend],
  );

  return useMemo(
    () => ({
      orgs,
      events,
      report,
      progress,
      support,
      online,
      backend,
      access,
      stateOf,
      loadOrg,
      preview: previewFor,
      run,
      edit,
      undo: undoRecord,
    }),
    [
      orgs,
      events,
      report,
      progress,
      support,
      online,
      backend,
      access,
      stateOf,
      loadOrg,
      previewFor,
      run,
      edit,
      undoRecord,
    ],
  );
}
