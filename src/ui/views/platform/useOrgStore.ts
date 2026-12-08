import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlanResult } from '../../../core/scheduler';
import type { AppState, ID } from '../../../core/types';
import { planClient } from '../../planClient';
import { planOptions, withJobPatch, withTechPatch, type Store } from '../../store';
import type { Platform } from './usePlatform';

/**
 * En Store för en kundfirma, så att planeringstjänsten kan använda samma tavla, lista och
 * jobbformulär som firman själv. Varje ändring går via `platform.edit`: den kräver nät och tillgång,
 * loggas hos firman och går att ångra.
 *
 * Ändringarna körs en i taget. Nästa ändring utgår från det som senast sparades, inte från det
 * som råkar visas, så att två snabba ändringar inte skriver över varandra.
 */
export function useOrgStore(platform: Platform, orgId: ID): Store | null {
  const state = platform.stateOf(orgId);
  const [planning, setPlanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPlan, setLastPlan] = useState<PlanResult | null>(null);
  const [planSeq, setPlanSeq] = useState(0);
  const latest = useRef(state);
  const platformRef = useRef(platform);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    latest.current = state;
    platformRef.current = platform;
  }, [state, platform]);

  const update = useCallback<Store['update']>(
    (fn, opts) => {
      queue.current = queue.current.then(async () => {
        const current = latest.current;
        if (!current) return;
        try {
          let next = fn(current);
          if (opts?.replan) {
            setPlanning(true);
            const r = await planClient.plan(next, planOptions());
            next = r.state;
            setLastPlan(r.result);
            if (!opts.quiet) setPlanSeq((n) => n + 1);
          }
          setSaving(true);
          const result = await platformRef.current.edit(orgId, next, current);
          setError(result.ok ? null : result.reason);
          if (result.ok) latest.current = next;
        } catch (e) {
          // Kön får aldrig fastna: nästa ändring ska kunna köras även om den här gick fel.
          setError(e instanceof Error ? e.message : String(e));
        } finally {
          setPlanning(false);
          setSaving(false);
        }
      });
    },
    [orgId],
  );

  const patchJob = useCallback<Store['patchJob']>(
    (id, patch, opts) => update((s) => withJobPatch(s, id, patch, opts?.log), opts),
    [update],
  );
  const patchTech = useCallback<Store['patchTech']>(
    (id, patch, opts) => update((s) => withTechPatch(s, id, patch), opts),
    [update],
  );
  const replan = useCallback(() => update((s) => s, { replan: true }), [update]);
  // Att ersätta en firmas alla data görs aldrig härifrån.
  const reset = useCallback((s: AppState) => void s, []);

  return useMemo(
    () =>
      state
        ? {
            state,
            backend: platform.backend,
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
    [
      state,
      platform.backend,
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
    ],
  );
}
