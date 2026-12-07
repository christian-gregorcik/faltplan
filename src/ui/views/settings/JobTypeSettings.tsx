import { useState } from 'react';
import { DEFAULT_JOB_TYPES, SKILLS } from '../../../core/catalog';
import { actualVsEstimate, calibrate, estimateMinutes, tasksFromType } from '../../../core/estimate';
import { uid } from '../../../core/jobs';
import type { JobType } from '../../../core/types';
import { Field, Seg } from '../../components/controls';
import type { Store } from '../../store';
import { DecimalInput } from './inputs';

export function JobTypeSettings({ store }: { store: Store }) {
  const { state } = store;
  const [updated, setUpdated] = useState<number | null>(null);
  const stats = actualVsEstimate(state.jobs, state.jobTypes);
  const setType = (id: string, fn: (t: JobType) => JobType) =>
    store.update((s) => ({ ...s, jobTypes: s.jobTypes.map((t) => (t.id === id ? fn(t) : t)) }));
  return (
    <div className="stack">
      <p className="small muted m-0">
        Standardtiderna styr hur långa jobben blir i schemat. Ändra dem så att de stämmer med hur ni jobbar.
        När tekniker startar och avslutar jobb i appen visas den verkliga snittiden här.
      </p>
      {state.jobTypes.map((t) => {
        const st = stats.find((x) => x.typeId === t.id);
        return (
          <details key={t.id} className="card">
            <summary className="row between" style={{ cursor: 'pointer', listStyle: 'none' }}>
              <span className="row">
                <span style={{ fontSize: 22 }}>{t.icon}</span>
                <b>{t.name}</b>
              </span>
              <span className="row small muted">
                {estimateMinutes({ tasks: tasksFromType(t) })} min{t.crew === 2 ? ' · 2 pers' : ''}
                {st && (
                  <span className={`chip ${st.factor > 1.1 ? 'red' : st.factor < 0.9 ? 'ok' : ''}`}>
                    Verkligt snitt {st.avgActual} min ({st.n} st)
                  </span>
                )}
              </span>
            </summary>
            <div className="stack" style={{ marginTop: 12 }}>
              <div className="grid3">
                <Field label="Namn">
                  <input
                    className="input"
                    value={t.name}
                    onChange={(e) => setType(t.id, (x) => ({ ...x, name: e.target.value }))}
                  />
                </Field>
                <Field label="Kort namn">
                  <input
                    className="input"
                    value={t.short}
                    onChange={(e) => setType(t.id, (x) => ({ ...x, short: e.target.value }))}
                  />
                </Field>
                <Field label="Antal tekniker">
                  <Seg
                    value={t.crew}
                    onChange={(v) => setType(t.id, (x) => ({ ...x, crew: v as 1 | 2 }))}
                    options={[
                      { v: 1, label: 'En' },
                      { v: 2, label: 'Två' },
                    ]}
                  />
                </Field>
              </div>
              <Field label="Kräver behörighet">
                <div className="row wrap">
                  {SKILLS.map((s) => (
                    <label key={s.id} className="chip chip-toggle">
                      <input
                        type="checkbox"
                        checked={t.skills.includes(s.id)}
                        onChange={(e) =>
                          setType(t.id, (x) => ({
                            ...x,
                            skills: e.target.checked
                              ? [...x.skills, s.id]
                              : x.skills.filter((y) => y !== s.id),
                          }))
                        }
                      />{' '}
                      {s.label}
                    </label>
                  ))}
                </div>
              </Field>
              <table className="table">
                <thead>
                  <tr>
                    <th>Moment</th>
                    <th>Fast (min)</th>
                    <th>Per enhet</th>
                    <th>Enhet</th>
                  </tr>
                </thead>
                <tbody>
                  {t.tasks.map((task, i) => (
                    <tr key={task.id} style={{ cursor: 'default' }}>
                      <td>
                        <input
                          className="input"
                          value={task.label}
                          onChange={(e) =>
                            setType(t.id, (x) => ({
                              ...x,
                              tasks: x.tasks.map((y, k) => (k === i ? { ...y, label: e.target.value } : y)),
                            }))
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="input num input-narrow"
                          inputMode="numeric"
                          value={task.minutes}
                          onChange={(e) =>
                            setType(t.id, (x) => ({
                              ...x,
                              tasks: x.tasks.map((y, k) =>
                                k === i
                                  ? { ...y, minutes: Number(e.target.value.replace(/\D/g, '')) || 0 }
                                  : y,
                              ),
                            }))
                          }
                        />
                      </td>
                      <td>
                        {task.unit ? (
                          <DecimalInput
                            key={`${t.id}${i}${task.perUnit}`}
                            value={task.perUnit ?? 0}
                            label={`Minuter per ${task.unit}`}
                            onCommit={(n) =>
                              setType(t.id, (x) => ({
                                ...x,
                                tasks: x.tasks.map((y, k) => (k === i ? { ...y, perUnit: n } : y)),
                              }))
                            }
                          />
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                      <td className="muted">
                        {task.unit ? `${task.unit} (standard ${task.defaultQty})` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="row wrap">
                <button
                  className="btn small"
                  onClick={() =>
                    setType(t.id, (x) => ({
                      ...x,
                      tasks: [...x.tasks, { id: uid().slice(0, 8), label: 'Nytt moment', minutes: 15 }],
                    }))
                  }
                >
                  + Moment
                </button>
                {st && Math.abs(st.factor - 1) > 0.05 && (
                  <button
                    className="btn small"
                    onClick={() =>
                      store.update((s) => calibrate(s, t.id, st.factor, new Date().toISOString()), {
                        replan: true,
                      })
                    }
                  >
                    Justera tiderna efter verkligt snitt (×{st.factor})
                  </button>
                )}
                {DEFAULT_JOB_TYPES.some((d) => d.id === t.id) && (
                  <button
                    className="btn small ghost"
                    onClick={() =>
                      setType(t.id, () => structuredClone(DEFAULT_JOB_TYPES.find((d) => d.id === t.id)!))
                    }
                  >
                    Återställ standard
                  </button>
                )}
              </div>
              <Field label="Egenkontroll (en punkt per rad)">
                <textarea
                  className="input"
                  value={t.checklist.join('\n')}
                  onChange={(e) => setType(t.id, (x) => ({ ...x, checklist: e.target.value.split('\n') }))}
                  onBlur={(e) =>
                    setType(t.id, (x) => ({
                      ...x,
                      checklist: e.target.value
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }))
                  }
                />
              </Field>
            </div>
          </details>
        );
      })}
      <div className="panel stack tight">
        <span className="small">
          Nya standardtider gäller jobb som läggs in från och med nu. Vill du att de också ska gälla jobb som
          redan ligger i schemat (inte påbörjade, inte låsta, utan egen tid)?
        </span>
        <button
          className="btn"
          onClick={() => {
            let n = 0;
            store.update(
              (s) => ({
                ...s,
                jobs: s.jobs.map((j) => {
                  if ((j.status !== 'ny' && j.status !== 'planerad') || j.locked || j.manualMinutes) return j;
                  const type = s.jobTypes.find((x) => x.id === j.typeId);
                  if (!type) return j;
                  const qty = Object.fromEntries(j.tasks.map((x) => [x.id, x.qty]));
                  n++;
                  return {
                    ...j,
                    tasks: tasksFromType(type, qty).map((x) => ({
                      ...x,
                      done: j.tasks.find((y) => y.id === x.id)?.done,
                    })),
                  };
                }),
              }),
              { replan: true },
            );
            setUpdated(n);
          }}
        >
          Uppdatera jobben i schemat och planera om
        </button>
        {updated != null && <span className="small muted">{updated} jobb uppdaterade.</span>}
      </div>
    </div>
  );
}
