import { useState } from 'react';
import { fmtWhen } from '../../../core/dates';
import { ACCESS_LABEL, activeGrant, undo, type AccessPolicy, type ActionRecord } from '../../../core/support';
import { Field } from '../../components/controls';
import { useOnline, useSupport } from '../../hooks';
import type { Store } from '../../store';

const ORG = 'egen';

/**
 * Firmans sida av supporten: vem man ringer, när supporten får se och rätta planeringen, och
 * allt de har gjort, med en knapp för att ångra.
 */
export function SupportSettings({ store }: { store: Store }) {
  const { state, backend } = store;
  const { data } = useSupport(backend.support);
  const online = useOnline();
  const [message, setMessage] = useState<string | null>(null);
  const s = state.settings;
  const now = new Date();
  const mine = (orgId: string) => backend.kind !== 'demo' || orgId === ORG;
  const grant = activeGrant(data.grants, backend.kind === 'demo' ? ORG : null, now);
  const actions = data.actions.filter((a) => mine(a.orgId));

  const managed = s.service === 'planering';
  const set = (patch: Partial<typeof s>) =>
    store.update((x) => ({ ...x, settings: { ...x.settings, ...patch } }));

  const undoAction = async (a: ActionRecord) => {
    const r = undo(state, a.snapshot);
    store.update(() => r.state);
    await backend.support.markUndone(a.id);
    setMessage(
      r.skipped.length ? `Ångrat, utom: ${r.skipped.join('. ')}.` : `Ångrat: ${a.title.toLowerCase()}.`,
    );
  };

  return (
    <div className="stack">
      <section className="card stack tight">
        <h3>Supporten</h3>
        <div className="row wrap between">
          <span>
            <b>{data.config.name}</b>
            <span className="small muted"> · {data.config.hours}</span>
          </span>
          <a className="btn small" href={`tel:${data.config.phone.replace(/[^\d+]/g, '')}`}>
            📞 {data.config.phone}
          </a>
        </div>
        <span className="small muted">
          Teknikerna når supporten med Hjälp-knappen. Numret fungerar även utan nät.
        </span>
      </section>

      <section className="card stack tight">
        <h3>Er kontaktperson</h3>
        <span className="small muted">Den supporten ringer om de ser att något är fel hos er.</span>
        <div className="grid2">
          <Field label="Namn">
            <input
              className="input"
              value={s.contactName ?? ''}
              onChange={(e) => set({ contactName: e.target.value || undefined })}
            />
          </Field>
          <Field label="Telefon">
            <input
              className="input"
              inputMode="tel"
              value={s.contactPhone ?? ''}
              onChange={(e) => set({ contactPhone: e.target.value || undefined })}
            />
          </Field>
        </div>
      </section>

      <section className="card stack tight">
        <h3>Vem lägger schemat?</h3>
        <div className="stack tight" role="radiogroup" aria-label="Vem lägger schemat">
          <label className="row">
            <input
              type="radio"
              name="service"
              checked={managed === false}
              onChange={() => set({ service: 'program' })}
            />
            Vi planerar själva i appen
          </label>
          <label className="row">
            <input
              type="radio"
              name="service"
              checked={managed}
              onChange={() => set({ service: 'planering', supportAccess: 'alltid' })}
            />
            {data.config.name} planerar åt oss
          </label>
        </div>
        <span className="small muted">
          {managed
            ? `Planerarna hos ${data.config.name} lägger in bokningar, flyttar jobb och fyller luckor. De ser det som behövs för att boka: kundens namn, adress och telefon. Det kräver ett personuppgiftsbiträdesavtal.`
            : 'Ni lägger schemat själva. Supporten hjälper till när ni ber om det.'}
        </span>
      </section>

      <section className="card stack tight">
        <h3>När får supporten se och rätta er planering?</h3>
        {managed && (
          <span className="small">
            Alltid, eftersom de planerar åt er. Välj att planera själva för att ändra.
          </span>
        )}
        <div className="stack tight" role="radiogroup" aria-label="Supportens tillgång">
          {(Object.keys(ACCESS_LABEL) as AccessPolicy[]).map((p) => (
            <label key={p} className="row">
              <input
                type="radio"
                name="support-access"
                checked={s.supportAccess === p}
                disabled={managed}
                onChange={() => set({ supportAccess: p })}
              />
              {ACCESS_LABEL[p]}
            </label>
          ))}
        </div>
        <span className="small muted">
          {managed
            ? 'Allt de ändrar syns nedan och går att ångra.'
            : 'Supporten ser jobbnummer, jobbtyp, tider, tekniker och ort. Inte kundernas namn eller telefonnummer, och allt de ändrar syns nedan.'}
        </span>
        {s.supportAccess !== 'alltid' && (
          <div className="panel row wrap between">
            {grant ? (
              <>
                <span className="small">
                  <b>Supporten har tillgång till {fmtWhen(grant.until)}.</b> {grant.reason}
                </span>
                <button
                  className="btn small"
                  disabled={!online}
                  onClick={() => void backend.support.revoke(grant.id)}
                >
                  Stäng av nu
                </button>
              </>
            ) : (
              <>
                <span className="small">Supporten har ingen tillgång just nu.</span>
                <button
                  className="btn small"
                  disabled={!online}
                  onClick={async () =>
                    void backend.support.grant(await backend.orgId(), 24, 'Gav tillgång själva')
                  }
                >
                  Ge tillgång i 24 timmar
                </button>
              </>
            )}
          </div>
        )}
      </section>

      <section className="stack tight">
        <h3>Det supporten har gjort hos er</h3>
        {message && (
          <div className="panel small" role="status">
            {message}
          </div>
        )}
        {!actions.length && <div className="panel small muted">Inget än.</div>}
        {actions.map((a) => (
          <details key={a.id} className="card">
            <summary className="row between wrap" style={{ cursor: 'pointer' }}>
              <span>
                <b>{a.title}</b>
                <span className="small muted">
                  {' '}
                  · {fmtWhen(a.at)} · {a.by}
                </span>
              </span>
              {a.undoneAt ? (
                <span className="chip">Ångrad</span>
              ) : (
                <button
                  className="btn small"
                  onClick={(e) => {
                    e.preventDefault();
                    void undoAction(a);
                  }}
                >
                  Ångra
                </button>
              )}
            </summary>
            <ul className="small">
              {a.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </details>
        ))}
      </section>
    </div>
  );
}
