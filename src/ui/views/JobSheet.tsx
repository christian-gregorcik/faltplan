import { useEffect, useState } from 'react';
import { fmtDate, fmtDuration, fmtTime, parseTime, todayISO } from '../../core/dates';
import { estimateMinutes, taskMinutes, tasksFromType } from '../../core/estimate';
import { jobTimesProblem } from '../../core/validate';
import { mapsSearchUrl, precisionLabel, withPosition } from '../../core/geo';
import { googleCalendarUrl } from '../../core/ics';
import type { Job, Priority } from '../../core/types';
import { checkPin } from '../../core/jobs';
import { StatusChip, TechDots } from '../components/Chips';
import { Sheet } from '../components/Sheet';
import { Field, Seg, Stepper } from '../components/controls';
import { AddressHint, nearPoints, refineAddress, useAddressLookup } from '../lib/address';
import { jobTitle } from '../lib/jobInfo';
import { planOptions, type Store } from '../store';

/** Fälten som går att ändra i formuläret. Allt annat (status, planering, logg, foton) ägs av andra delar. */
function editable(j: Job) {
  return {
    customer: j.customer,
    address: j.address.text,
    priority: j.priority,
    typeId: j.typeId,
    tasks: j.tasks.map(({ done: _d, ...x }) => x),
    manualMinutes: j.manualMinutes,
    crew: j.crew,
    earliest: j.earliest,
    deadline: j.deadline,
    window: j.window,
    partner: j.partner,
    preferredTechId: j.preferredTechId,
    notes: j.notes,
  };
}

export function JobSheet({
  store,
  id,
  pro,
  onClose,
}: {
  store: Store;
  id: string;
  pro: boolean;
  onClose: () => void;
}) {
  const { state } = store;
  const job = state.jobs.find((j) => j.id === id);
  const [draft, setDraft] = useState<Job | null>(job ? structuredClone(job) : null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const firstVisit = job?.assignment?.visits[0];
  const [mvTechs, setMvTechs] = useState<string[]>(firstVisit?.techIds ?? []);
  const [mvDate, setMvDate] = useState(firstVisit?.date ?? todayISO());
  const [mvTime, setMvTime] = useState(firstVisit ? fmtTime(firstVisit.start) : '08:00');
  const [moveError, setMoveError] = useState('');
  useEffect(() => setMoveError(''), [mvDate, mvTime, mvTechs]);
  // Sök bara när adressen har ändrats. Den sparade har redan sin position.
  const changedAddress = draft && job && draft.address.text !== job.address.text ? draft.address.text : '';
  const lookup = useAddressLookup(changedAddress, nearPoints(state));

  if (!job || !draft) return null;
  const t = jobTitle(state, job);
  const set = (p: Partial<Job>) => setDraft({ ...draft, ...p });
  const edits = editable(draft);
  const dirty = JSON.stringify(edits) !== JSON.stringify(editable(job));
  const minutes = estimateMinutes(draft);
  const timesError = jobTimesProblem(draft, todayISO(), state.techs, job);

  function save() {
    const { address: _a, tasks: _t, ...rest } = editable(draft!);
    const patch: Partial<Job> = { ...rest };
    // Behåll teknikerns avbockningar av moment som finns kvar.
    patch.tasks = draft!.tasks.map((x) => ({ ...x, done: job!.tasks.find((y) => y.id === x.id)?.done }));
    const addressChanged = draft!.address.text.trim() !== job!.address.text.trim();
    if (addressChanged)
      patch.address = lookup.online
        ? { ...lookup.online, text: draft!.address.text.trim() }
        : withPosition(draft!.address.text.trim());
    if (draft!.typeId !== job!.typeId) patch.checklist = {};
    // Ett låst jobb med ändrat antal tekniker kan inte ligga kvar på sin gamla plats.
    if (draft!.crew !== job!.crew && job!.pin) Object.assign(patch, { locked: false, pin: undefined });
    store.patchJob(job!.id, patch, { replan: true, log: 'Ändrat' });
    if (addressChanged && !lookup.online) refineAddress(store, job!.id, patch.address!.text);
    onClose();
  }

  function moveHere() {
    const start = parseTime(mvTime);
    if (start == null || mvTechs.length < draft!.crew) return;
    const check = checkPin(
      state,
      job!.id,
      { techIds: mvTechs.slice(0, draft!.crew), date: mvDate, start },
      planOptions(),
    );
    if (!check.ok) {
      setMoveError(check.reason);
      return;
    }
    store.patchJob(
      job!.id,
      {
        locked: true,
        pin: { techIds: mvTechs.slice(0, draft!.crew), date: mvDate, start },
        status: job!.status === 'ny' ? 'planerad' : job!.status,
      },
      { replan: true, log: `Flyttat för hand till ${mvDate} ${mvTime}` },
    );
    onClose();
  }

  const typeObj = state.jobTypes.find((x) => x.id === draft.typeId);

  return (
    <Sheet onClose={onClose} label={`Jobb ${job.ref}`}>
      <div className="sheet-head">
        <span style={{ fontSize: 28 }} aria-hidden>
          {t.icon}
        </span>
        <div className="grow">
          <h2>{job.customer.name}</h2>
          <div className="small muted">
            {t.type?.name} · {job.ref} · {fmtDuration(estimateMinutes(job))}
          </div>
        </div>
        <button className="btn iconbtn ghost" onClick={onClose} aria-label="Stäng">
          ✕
        </button>
      </div>

      <div className="row wrap">
        <StatusChip job={job} />
        {job.locked && <span className="chip">🔒 Låst</span>}
        {job.assignment?.late && <span className="chip red">Efter sista datum</span>}
        {job.partner && <span className="chip slate">{job.partner}</span>}
      </div>

      {job.pin &&
        firstVisit &&
        (firstVisit.start > job.pin.start + 5 || firstVisit.date !== job.pin.date) && (
          <div className="panel small border-error">
            Den låsta tiden {fmtTime(job.pin.start)} krockar med ett jobb som redan är lovat eller påbörjat.
            Jobbet ligger därför {fmtDate(firstVisit.date, todayISO()).toLowerCase()}{' '}
            {fmtTime(firstVisit.start)}. Välj en annan tid eller lås upp.
          </div>
        )}

      {job.assignment ? (
        <div className="panel stack tight">
          {job.assignment.visits.map((v) => (
            <div key={v.part} className="row wrap between">
              <span className="row wrap">
                <b>{fmtDate(v.date, todayISO())}</b>
                <span className="num">
                  {fmtTime(v.start)}–{fmtTime(v.end)}
                </span>
                <TechDots ids={v.techIds} techs={state.techs} />
              </span>
              <a
                className="btn small ghost"
                target="_blank"
                rel="noreferrer"
                href={googleCalendarUrl(job, t.type?.name ?? 'Jobb', v.date, v.start, v.end)}
              >
                Google Kalender ↗
              </a>
            </div>
          ))}
          {job.assignment.visits.length > 1 && (
            <span className="tiny muted">
              Jobbet är delat på {job.assignment.visits.length} arbetsdagar i följd.
            </span>
          )}
        </div>
      ) : (
        job.status !== 'avbokad' &&
        job.status !== 'klar' && (
          <div className="panel border-warn">
            <b>Inte planerat.</b> <span className="muted">{job.unplannedReason}</span>
          </div>
        )
      )}

      <div className="row wrap">
        <a className="btn small" target="_blank" rel="noreferrer" href={mapsSearchUrl(job.address.text)}>
          🧭 Visa adressen
        </a>
        {job.customer.phone && (
          <a className="btn small" href={`tel:${job.customer.phone.replace(/\s/g, '')}`}>
            📞 {job.customer.phone}
          </a>
        )}
        {job.locked ? (
          <button
            className="btn small"
            onClick={() => {
              store.patchJob(job.id, { locked: false, pin: undefined }, { replan: true, log: 'Upplåst' });
              onClose();
            }}
          >
            Lås upp
          </button>
        ) : job.assignment ? (
          <button
            className="btn small"
            onClick={() => store.patchJob(job.id, { locked: true }, { log: 'Låst' })}
          >
            🔒 Lås tiden
          </button>
        ) : null}
      </div>

      {job.status !== 'klar' && job.status !== 'avbokad' && (
        <details className="more">
          <summary>Flytta för hand</summary>
          <div className="stack">
            <Field label={draft.crew === 2 ? 'Tekniker (välj två)' : 'Tekniker'}>
              <div className="row wrap">
                {state.techs
                  .filter((x) => x.active)
                  .map((x) => {
                    const on = mvTechs.includes(x.id);
                    return (
                      <button
                        key={x.id}
                        type="button"
                        className="btn small"
                        aria-pressed={on}
                        style={
                          on ? { borderColor: x.color, boxShadow: `inset 0 0 0 1px ${x.color}` } : undefined
                        }
                        onClick={() =>
                          setMvTechs(
                            on
                              ? mvTechs.filter((y) => y !== x.id)
                              : draft.crew === 2
                                ? [...mvTechs, x.id].slice(-2)
                                : [x.id],
                          )
                        }
                      >
                        <span className="dot" style={{ background: x.color }} /> {x.name}
                      </button>
                    );
                  })}
              </div>
            </Field>
            <div className="grid2">
              <Field label="Datum">
                <input
                  className="input"
                  type="date"
                  value={mvDate}
                  onChange={(e) => setMvDate(e.target.value)}
                />
              </Field>
              <Field label="Starttid">
                <input
                  className="input"
                  type="time"
                  value={mvTime}
                  onChange={(e) => setMvTime(e.target.value)}
                />
              </Field>
            </div>
            <button className="btn primary" disabled={mvTechs.length < draft.crew} onClick={moveHere}>
              Lägg här och lås
            </button>
            {moveError ? (
              <span className="small text-error">{moveError}</span>
            ) : (
              <span className="tiny muted">Planeraren lägger övriga jobb runt det här.</span>
            )}
          </div>
        </details>
      )}

      <div className="stack">
        <h3>Kund</h3>
        <div className="grid2">
          <Field label="Namn">
            <input
              className="input"
              value={draft.customer.name}
              onChange={(e) => set({ customer: { ...draft.customer, name: e.target.value } })}
            />
          </Field>
          <Field label="Telefon">
            <input
              className="input"
              type="tel"
              value={draft.customer.phone ?? ''}
              onChange={(e) => set({ customer: { ...draft.customer, phone: e.target.value } })}
            />
          </Field>
        </div>
        <Field
          label="Adress"
          hint={
            changedAddress ? (
              <AddressHint lookup={lookup} />
            ) : job.address.precision === 'saknas' ? (
              <span className="text-warn">Hittar inte adressen. Restiden blir en uppskattning.</span>
            ) : (
              `Position: ${job.address.place} (${precisionLabel(job.address.precision)})`
            )
          }
        >
          <input
            className="input"
            value={draft.address.text}
            onChange={(e) => set({ address: { ...draft.address, text: e.target.value } })}
          />
        </Field>
        <Field label="Hur bråttom?">
          <Seg
            value={draft.priority}
            onChange={(v) => set({ priority: v as Priority })}
            options={[
              { v: 1, label: 'Akut' },
              { v: 2, label: 'Normal' },
              { v: 3, label: 'Kan vänta' },
            ]}
          />
        </Field>
      </div>

      <div className="stack">
        <div className="row between">
          <h3>Arbete</h3>
          <span className="chip num">{fmtDuration(minutes)}</span>
        </div>
        {pro && (
          <Field label="Typ">
            <select
              className="input"
              value={draft.typeId}
              onChange={(e) => {
                const nt = state.jobTypes.find((x) => x.id === e.target.value)!;
                set({ typeId: nt.id, tasks: tasksFromType(nt), crew: nt.crew, checklist: {} });
              }}
            >
              {state.jobTypes.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {draft.tasks.map((task, i) => (
          <div
            key={task.id}
            className="row between"
            style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8 }}
          >
            <div className="grow">
              <div>{task.label}</div>
              <div className="tiny muted num">
                {/* Uträkningen visas bara när tiden beror på antalet, annars bara tiden. */}
                {task.unit
                  ? `${task.qty ?? 0} ${task.unit} × ${task.perUnit} min${task.minutes ? ` + ${task.minutes} min` : ''} = ca ${fmtDuration(taskMinutes(task))}`
                  : `ca ${fmtDuration(taskMinutes(task))}`}
              </div>
            </div>
            {task.unit ? (
              <Stepper
                value={task.qty}
                label={task.unit}
                max={999}
                onChange={(n) => set({ tasks: draft.tasks.map((x, k) => (k === i ? { ...x, qty: n } : x)) })}
              />
            ) : pro ? (
              <input
                className="input num input-narrow"
                inputMode="numeric"
                aria-label={`Minuter för ${task.label}`}
                value={task.minutes}
                onChange={(e) =>
                  set({
                    tasks: draft.tasks.map((x, k) =>
                      k === i ? { ...x, minutes: Number(e.target.value.replace(/\D/g, '')) || 0 } : x,
                    ),
                  })
                }
              />
            ) : null}
          </div>
        ))}
        {pro && (
          <div className="grid2">
            <Field label="Egen tid totalt (min)" hint="Lämna tomt för att använda summan.">
              <input
                className="input"
                inputMode="numeric"
                value={draft.manualMinutes ?? ''}
                onChange={(e) =>
                  set({ manualMinutes: Number(e.target.value.replace(/\D/g, '')) || undefined })
                }
              />
            </Field>
            <Field label="Antal tekniker">
              <Seg
                value={draft.crew}
                onChange={(v) => set({ crew: v as 1 | 2 })}
                options={[
                  { v: 1, label: 'En' },
                  { v: 2, label: 'Två' },
                ]}
              />
            </Field>
          </div>
        )}
      </div>

      <details className="more" open={pro}>
        <summary>Datum, tidsfönster och partner</summary>
        <div className="stack">
          <div className="grid2">
            <Field label="Tidigast">
              <input
                className="input"
                type="date"
                value={draft.earliest ?? ''}
                onChange={(e) => set({ earliest: e.target.value || undefined })}
              />
            </Field>
            <Field label="Senast">
              <input
                className="input"
                type="date"
                value={draft.deadline ?? ''}
                onChange={(e) => set({ deadline: e.target.value || undefined })}
              />
            </Field>
          </div>
          <Field label="Kunden vill att vi kommer mellan">
            <div className="row">
              <input
                className="input"
                type="time"
                value={draft.window ? fmtTime(draft.window.from) : ''}
                aria-label="Från"
                onChange={(e) => {
                  const f = parseTime(e.target.value);
                  set({
                    window: f == null ? undefined : { from: f, to: Math.max(f, draft.window?.to ?? f + 120) },
                  });
                }}
              />
              <span>–</span>
              <input
                className="input"
                type="time"
                value={draft.window ? fmtTime(draft.window.to) : ''}
                aria-label="Till"
                onChange={(e) => {
                  const to = parseTime(e.target.value);
                  set({
                    window:
                      to == null ? undefined : { from: Math.min(draft.window?.from ?? to - 120, to), to },
                  });
                }}
              />
              {draft.window && (
                <button className="btn small ghost" onClick={() => set({ window: undefined })}>
                  Rensa
                </button>
              )}
            </div>
          </Field>
          <div className="grid2">
            <Field label="Partner">
              <input
                className="input"
                list="partners-sheet"
                value={draft.partner ?? ''}
                onChange={(e) => set({ partner: e.target.value || undefined })}
              />
              <datalist id="partners-sheet">
                {state.partners.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </Field>
            <Field label="Önskad tekniker">
              <select
                className="input"
                value={draft.preferredTechId ?? ''}
                onChange={(e) => set({ preferredTechId: e.target.value || undefined })}
              >
                <option value="">Spelar ingen roll</option>
                {state.techs.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>
      </details>

      <Field label="Anteckning">
        <textarea
          className="input"
          value={draft.notes ?? ''}
          onChange={(e) => set({ notes: e.target.value || undefined })}
        />
      </Field>

      {(typeObj?.checklist.length ?? 0) > 0 && (
        <div className="stack tight">
          <h3>Egenkontroll</h3>
          <div className="small">
            {typeObj!.checklist.map((c) => (
              <div key={c}>
                {job.checklist[c] ? '✅' : '⬜️'} {c}
              </div>
            ))}
          </div>
        </div>
      )}
      {job.photos?.length ? (
        <div className="photos">
          {job.photos.map((p) => (
            <img key={p.id} src={p.url} alt="Foto från jobbet" />
          ))}
        </div>
      ) : null}

      {pro && (
        <details className="more">
          <summary>Historik ({job.log.length})</summary>
          <div className="small stack tight">
            {[...job.log].reverse().map((l, i) => (
              <div key={i}>
                <span className="muted num">
                  {new Date(l.at).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}
                </span>{' '}
                {l.text}
              </div>
            ))}
          </div>
        </details>
      )}

      {dirty && timesError && (
        <p className="small text-error m-0" role="alert">
          {timesError}
        </p>
      )}
      <div
        className="row wrap"
        style={{
          position: 'sticky',
          bottom: 0,
          background: 'var(--bg)',
          padding: '10px 0',
          borderTop: '1px solid var(--line)',
        }}
      >
        <button className="btn primary grow" disabled={!dirty || !!timesError} onClick={save}>
          Spara
        </button>
        {job.status !== 'avbokad' ? (
          <button
            className="btn"
            onClick={() => {
              store.patchJob(
                job.id,
                { status: 'avbokad', assignment: undefined, locked: false, pin: undefined },
                { replan: true, log: 'Avbokat' },
              );
              onClose();
            }}
          >
            Avboka
          </button>
        ) : (
          <button
            className="btn"
            onClick={() => {
              store.patchJob(job.id, { status: 'ny' }, { replan: true, log: 'Återställt' });
              onClose();
            }}
          >
            Återställ
          </button>
        )}
        {pro && (
          <button
            className="btn ghost text-error"
            onClick={() => {
              if (!confirmDelete) return setConfirmDelete(true);
              store.update((s) => ({ ...s, jobs: s.jobs.filter((j) => j.id !== job.id) }), { replan: true });
              onClose();
            }}
          >
            {confirmDelete ? 'Tryck igen för att radera' : 'Radera'}
          </button>
        )}
      </div>
    </Sheet>
  );
}
