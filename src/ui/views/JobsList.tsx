import { useMemo, useState } from 'react';
import { fmtDate, fmtDuration, fmtTime, todayISO } from '../../core/dates';
import { estimateMinutes } from '../../core/estimate';
import { toICS } from '../../core/ics';
import type { JobStatus } from '../../core/types';
import { PrioChip, STATUS, StatusChip, TechDots } from '../components/Chips';
import { download } from '../lib/files';
import { jobTitle, placeOf } from '../lib/jobInfo';
import type { Store } from '../store';

export function JobsList({ store, onOpen }: { store: Store; onOpen: (id: string) => void }) {
  const { state } = store;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<JobStatus | 'aktiva' | ''>('aktiva');
  const [type, setType] = useState('');
  const [tech, setTech] = useState('');
  const [partner, setPartner] = useState('');

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return state.jobs
      .filter((j) =>
        status === 'aktiva' ? j.status !== 'klar' && j.status !== 'avbokad' : !status || j.status === status,
      )
      .filter((j) => !type || j.typeId === type)
      .filter((j) => !partner || j.partner === partner)
      .filter((j) => !tech || j.assignment?.visits.some((v) => v.techIds.includes(tech)))
      .filter(
        (j) =>
          !s ||
          `${j.ref} ${j.customer.name} ${j.address.text} ${j.partner ?? ''} ${j.customer.phone ?? ''}`
            .toLowerCase()
            .includes(s),
      )
      .sort((a, b) => {
        const da = a.assignment?.visits[0],
          db = b.assignment?.visits[0];
        if (!da && db) return -1;
        if (da && !db) return 1;
        if (!da || !db) return a.priority - b.priority;
        return da.date.localeCompare(db.date) || da.start - db.start;
      });
  }, [state.jobs, q, status, type, tech, partner]);

  return (
    <div className="stack">
      <div className="section-title">
        <h1>Jobb</h1>
        <div className="row">
          <button
            className="btn small"
            onClick={() => download('faltplan.ics', toICS(state), 'text/calendar')}
          >
            Exportera kalender
          </button>
        </div>
      </div>
      <div className="grid3">
        <input
          className="input"
          placeholder="Sök kund, adress, ref ..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Sök"
        />
        <select
          className="input"
          value={status}
          onChange={(e) => setStatus(e.target.value as JobStatus | 'aktiva' | '')}
          aria-label="Status"
        >
          <option value="aktiva">Aktiva</option>
          <option value="">Alla</option>
          {Object.entries(STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <select className="input" value={type} onChange={(e) => setType(e.target.value)} aria-label="Typ">
          <option value="">Alla typer</option>
          {state.jobTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={tech}
          onChange={(e) => setTech(e.target.value)}
          aria-label="Tekniker"
        >
          <option value="">Alla tekniker</option>
          {state.techs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={partner}
          onChange={(e) => setPartner(e.target.value)}
          aria-label="Partner"
        >
          <option value="">Alla partner</option>
          {state.partners.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <div className="row small muted">{list.length} jobb</div>
      </div>

      <table className="table hide-mobile">
        <thead>
          <tr>
            <th>Ref</th>
            <th>Kund</th>
            <th>Typ</th>
            <th>Ort</th>
            <th>Tid</th>
            <th>När</th>
            <th>Vem</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {list.map((j) => {
            const t = jobTitle(state, j);
            const v = j.assignment?.visits[0];
            return (
              <tr key={j.id} onClick={() => onOpen(j.id)}>
                <td className="num muted">{j.ref}</td>
                <td>
                  <b>{j.customer.name}</b>
                  {j.partner ? <div className="tiny muted">{j.partner}</div> : null}
                </td>
                <td>
                  {t.icon} {t.name}
                </td>
                <td>{placeOf(j)}</td>
                <td className="num">{fmtDuration(estimateMinutes(j))}</td>
                <td className="num">
                  {v ? (
                    `${fmtDate(v.date, todayISO())} ${fmtTime(v.start)}`
                  ) : (
                    <span className="text-warn">–</span>
                  )}
                  {j.assignment && j.assignment.visits.length > 1 ? (
                    <div className="tiny muted">{j.assignment.visits.length} dagar</div>
                  ) : null}
                </td>
                <td>{v ? <TechDots ids={v.techIds} techs={state.techs} /> : null}</td>
                <td>
                  <span className="row wrap gap-4">
                    <StatusChip job={j} />
                    <PrioChip job={j} />
                    {j.locked && <span className="chip">🔒</span>}
                    {j.assignment?.late && <span className="chip red">Efter sista datum</span>}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="stack tight only-mobile">
        {list.map((j) => {
          const t = jobTitle(state, j);
          const v = j.assignment?.visits[0];
          return (
            <button key={j.id} className="stop" onClick={() => onOpen(j.id)}>
              <span className="bar" style={{ background: t.color }} />
              <span className="stack tight min-w-0">
                <span className="row between">
                  <b>
                    {t.icon} {j.customer.name}
                  </b>
                  <StatusChip job={j} />
                </span>
                <span className="small muted">
                  {placeOf(j)} · {fmtDuration(estimateMinutes(j))} · {j.ref}
                </span>
                <span className="small">
                  {v ? (
                    <>
                      {fmtDate(v.date, todayISO())} {fmtTime(v.start)} ·{' '}
                      <TechDots ids={v.techIds} techs={state.techs} />
                    </>
                  ) : (
                    <span className="text-warn">{j.unplannedReason ?? 'Inte planerad'}</span>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {!list.length && <div className="empty card">Inga jobb matchar.</div>}
    </div>
  );
}
