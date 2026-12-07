import { useState } from 'react';
import { skillLabel } from '../../../core/catalog';
import { fmtDate, fmtTime, todayISO } from '../../../core/dates';
import { ACTIONS, missingParam, type ActionId, type ActionParams, type Preview } from '../../../core/support';
import type { AppState, ID } from '../../../core/types';
import { Field, Stepper } from '../../components/controls';
import { Sheet } from '../../components/Sheet';
import type { Platform } from './usePlatform';

/** Jobbets plats i schemat, för listor. Bara jobbnummer, typ och tid, aldrig kundens namn. */
function jobLabel(state: AppState, id: ID): string {
  const j = state.jobs.find((x) => x.id === id);
  if (!j) return id;
  const type = state.jobTypes.find((t) => t.id === j.typeId)?.short ?? j.typeId;
  const v = j.assignment?.visits[0];
  return `${j.ref} · ${type}${v ? ` · ${fmtDate(v.date, todayISO())} ${fmtTime(v.start)}` : ' · ej planerad'}${j.locked ? ' · låst' : ''}`;
}

/**
 * En åtgärd i en firma. Supporten fyller i det som behövs, ser exakt vad som kommer att ändras
 * och genomför sedan. Inget sparas förrän man trycker Genomför.
 */
export function ActionDialog({
  platform,
  orgId,
  initial,
  onDone,
  onClose,
}: {
  platform: Platform;
  orgId: ID;
  initial: { action: ActionId; params: ActionParams };
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const state = platform.stateOf(orgId)!;
  const [action, setAction] = useState<ActionId>(initial.action);
  const [params, setParamsRaw] = useState<ActionParams>(() => {
    const p = { ...initial.params };
    // Rätta adress: börja med den adress som står nu.
    if (initial.action === 'fix_address' && p.jobId && !p.address) {
      p.address = state.jobs.find((j) => j.id === p.jobId)?.address.text ?? '';
    }
    return p;
  });
  const [result, setResult] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const def = ACTIONS[action];
  const missing = missingParam(def, params);
  const access = platform.access(orgId);
  const blocked = !platform.online
    ? 'Kräver nät.'
    : !access.has
      ? 'Firman har inte gett supporten tillgång.'
      : null;

  const setParams = (patch: Partial<ActionParams>) => {
    setParamsRaw((p) => ({ ...p, ...patch }));
    setResult(null);
  };
  const tech = state.techs.find((t) => t.id === params.techId);
  const openJobs = state.jobs.filter((j) => j.status === 'ny' || j.status === 'planerad');

  const show = () => {
    setError(null);
    setResult(platform.preview(orgId, action, params));
  };
  const apply = async () => {
    setBusy(true);
    const r = await platform.run(orgId, action, params);
    setBusy(false);
    if (r.ok) onDone(`${def.label}: ${r.changes.length} ändringar. Syns i firmans logg och går att ångra.`);
    else setError(r.reason);
  };

  return (
    <Sheet onClose={onClose} label={def.label}>
      <div className="sheet-head">
        <div className="grow">
          <h2>{def.label}</h2>
          <div className="small muted">{state.settings.companyName}</div>
        </div>
        <button className="btn iconbtn ghost" onClick={onClose} aria-label="Stäng">
          ✕
        </button>
      </div>

      <Field label="Åtgärd">
        <select
          className="input"
          value={action}
          onChange={(e) => {
            setAction(e.target.value as ActionId);
            setResult(null);
          }}
        >
          {Object.values(ACTIONS)
            .filter((a) => a.id !== 'plan_edit')
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
        </select>
      </Field>
      <p className="small muted m-0">{def.help}</p>

      {def.fields.includes('job') && (
        <Field label="Jobb">
          <select
            className="input"
            value={params.jobId ?? ''}
            onChange={(e) => setParams({ jobId: e.target.value })}
          >
            <option value="">Välj jobb</option>
            {openJobs.map((j) => (
              <option key={j.id} value={j.id}>
                {jobLabel(state, j.id)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.fields.includes('jobs') && (
        <div className="stack tight">
          <span className="small muted">Jobb som flyttas</span>
          {(params.jobIds ?? []).map((id) => (
            <span key={id} className="small">
              {jobLabel(state, id)}
            </span>
          ))}
        </div>
      )}
      {def.fields.includes('tech') && (
        <Field label="Tekniker">
          <select
            className="input"
            value={params.techId ?? ''}
            onChange={(e) => setParams({ techId: e.target.value, skill: undefined })}
          >
            <option value="">Välj tekniker</option>
            {state.techs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.active ? '' : ' (inaktiv)'}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.fields.includes('skill') && (
        <Field label="Behörighet">
          <select
            className="input"
            value={params.skill ?? ''}
            onChange={(e) => setParams({ skill: e.target.value })}
          >
            <option value="">Välj behörighet</option>
            {(tech?.skills ?? []).map((s) => (
              <option key={s} value={s}>
                {skillLabel(s)}
                {tech?.skillExpiry?.[s] ? ` (till ${fmtDate(tech.skillExpiry[s])})` : ''}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.fields.includes('date') && (
        <Field label={action === 'extend_skill' ? 'Giltig till och med' : 'Datum'}>
          <input
            className="input"
            type="date"
            value={params.date ?? ''}
            onChange={(e) => setParams({ date: e.target.value })}
          />
        </Field>
      )}
      {def.fields.includes('address') && (
        <Field label="Adress" hint="Gatuadress och ort, t.ex. Storgatan 1, Sollentuna">
          <input
            className="input"
            value={params.address ?? ''}
            onChange={(e) => setParams({ address: e.target.value })}
            autoComplete="off"
          />
        </Field>
      )}
      {def.fields.includes('type') && (
        <Field label="Jobbtyp">
          <select
            className="input"
            value={params.typeId ?? ''}
            onChange={(e) => setParams({ typeId: e.target.value })}
          >
            <option value="">Välj jobbtyp</option>
            {state.jobTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.fields.includes('days') && (
        <Field label="Dagar framåt">
          <Stepper
            value={params.days ?? state.settings.horizonDays}
            min={1}
            max={60}
            onChange={(days) => setParams({ days })}
            label="dagar framåt"
          />
        </Field>
      )}

      {!result && (
        <button className="btn" onClick={show} disabled={!!missing}>
          {missing ?? 'Visa vad som ändras'}
        </button>
      )}
      {result && (
        <section className="stack tight">
          <h3>Det här ändras</h3>
          {result.changes.length ? (
            <ul className="small m-0">
              {result.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          ) : (
            <div className="panel small">
              Ingenting ändras. Planeraren hittade ingen bättre plats, eller så är det redan rätt.
            </div>
          )}
          {blocked && <div className="panel small border-warn">{blocked}</div>}
          {error && <div className="panel small border-error">{error}</div>}
          <div className="row wrap">
            <button
              className="btn primary"
              onClick={() => void apply()}
              disabled={busy || !!blocked || !result.changes.length}
            >
              {busy ? 'Sparar …' : 'Genomför'}
            </button>
            <button className="btn ghost" onClick={() => setResult(null)}>
              Ändra
            </button>
          </div>
        </section>
      )}
    </Sheet>
  );
}
