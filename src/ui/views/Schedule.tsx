import { useMemo } from 'react';
import { fmtDuration, fmtTime, holidayName } from '../../core/dates';
import { mapsDirUrl } from '../../core/geo';
import { availableOn, buildRoutes, startOf, type TimedRoute } from '../../core/scheduler';
import type { AppState, ISODate, Job } from '../../core/types';
import { PrioChip, StatusChip } from '../components/Chips';
import { DayStrip } from '../components/DayStrip';
import { dayEnd, jobsOn, jobTitle, placeOf } from '../lib/jobInfo';
import type { Store } from '../store';

export function Unplanned({ state, onOpen }: { state: AppState; onOpen: (id: string) => void }) {
  const list = state.jobs.filter((j) => j.status === 'ny' && !j.assignment);
  if (!list.length) return null;
  return (
    <div className="card border-warn">
      <div className="section-title">
        <h3>Inte planerade ({list.length})</h3>
      </div>
      <div className="stack tight">
        {list.map((j) => {
          const t = jobTitle(state, j);
          return (
            <button
              key={j.id}
              className="btn block"
              style={{ justifyContent: 'flex-start', textAlign: 'left', height: 'auto', padding: '8px 12px' }}
              onClick={() => onOpen(j.id)}
            >
              <span aria-hidden>{t.icon}</span>
              <span className="grow">
                <b>{j.customer.name}</b> <span className="muted">· {placeOf(j)}</span>
                <br />
                <span className="small text-warn">{j.unplannedReason ?? 'Väntar på planering.'}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function StopCard({
  state,
  job,
  start,
  end,
  part,
  parts,
  onOpen,
  late,
}: {
  state: AppState;
  job: Job;
  start: number;
  end: number;
  part: number;
  parts: number;
  onOpen: () => void;
  late?: boolean;
}) {
  const t = jobTitle(state, job);
  return (
    <button className={`stop ${job.status === 'klar' ? 'done' : ''}`} onClick={onOpen}>
      <span className="bar" style={{ background: t.color }} />
      <span className="stack tight min-w-0">
        <span className="row between">
          <span className="when">
            {fmtTime(start)}–{fmtTime(end)}
          </span>
          <span className="row gap-4">
            <PrioChip job={job} />
            {job.status !== 'planerad' && <StatusChip job={job} />}
            {late && <span className="chip red">Sen</span>}
          </span>
        </span>
        <span className="who">
          {t.icon} {t.name}: {job.customer.name}
        </span>
        <span className="small muted ellipsis">
          {job.address.text}
          {parts > 1 && ` · dag ${part + 1} av ${parts}`}
          {job.crew === 2 && ' · 2 pers'}
        </span>
      </span>
    </button>
  );
}

export function RouteList({
  state,
  route,
  onOpen,
}: {
  state: AppState;
  route: TimedRoute;
  onOpen: (id: string) => void;
}) {
  const tech = state.techs.find((t) => t.id === route.techId)!;
  const end = dayEnd(tech, state.settings);
  return (
    <div className="stack tight">
      <div className="leg">
        Start {fmtTime(route.leave)} från{' '}
        {startOf(tech, state.settings).place ?? startOf(tech, state.settings).text}
      </div>
      {route.stops.map((st) => {
        const job = state.jobs.find((j) => j.id === st.stop.jobId)!;
        return (
          <div key={st.stop.key} className="stack tight">
            {st.travel > 0 && (
              <div
                className="leg"
                title={
                  st.estimated
                    ? 'Uppskattad: sträckan saknas i vägnätsdatan'
                    : st.traffic
                      ? 'Körtid med trafik enligt Google'
                      : 'Körtid enligt vägnätet'
                }
              >
                {st.estimated ? '≈ ' : ''}
                {st.travel} min körning{st.traffic ? ' med trafik' : ''}
                {st.km ? ` · ${String(st.km).replace('.', ',')} km` : ''}
                {st.start > st.arrive + 5 ? ` · väntar ${st.start - st.arrive} min` : ''}
              </div>
            )}
            <StopCard
              state={state}
              job={job}
              start={st.start}
              end={st.end}
              part={st.stop.part}
              parts={st.stop.parts}
              late={st.late}
              onOpen={() => onOpen(job.id)}
            />
            {st.lunch === 'efter' && <div className="leg">Lunch {state.settings.lunchMin} min</div>}
            {st.lunch === 'under' && <div className="leg">Lunch ingår ({state.settings.lunchMin} min)</div>}
          </div>
        );
      })}
      <div className="leg">
        {route.homeTravel ? `${route.homeEstimated ? '≈ ' : ''}${route.homeTravel} min ${end.trip} · ` : ''}
        {end.at[0].toUpperCase() + end.at.slice(1)} {fmtTime(route.backHome)}
        {route.overtime > 0 ? ` · ${route.overtime} min övertid` : ''}
      </div>
    </div>
  );
}

export function Schedule({
  store,
  date,
  setDate,
  onOpen,
}: {
  store: Store;
  date: ISODate;
  setDate: (d: ISODate) => void;
  onOpen: (id: string) => void;
}) {
  const { state } = store;
  const routes = useMemo(() => buildRoutes(state, date), [state, date]);
  const hol = holidayName(date);
  const counts = (d: ISODate) => jobsOn(state, d).length;
  // Med 10–20 tekniker blir en kolumn per person en lång sida. De utan jobb samlas på en rad.
  const active = state.techs.filter((t) => t.active);
  const hasStops = (id: string) => routes.some((r) => r.techId === id && r.stops.length > 0);
  const busy = active.filter((t) => hasStops(t.id));
  const idle = active.filter((t) => !hasStops(t.id));

  return (
    <div className="stack">
      <div className="section-title">
        <h1>Schema</h1>
        <button
          className="btn small"
          disabled={store.planning}
          aria-busy={store.planning}
          onClick={() => store.replan()}
        >
          {store.planning ? 'Planerar …' : 'Planera om'}
        </button>
      </div>
      <DayStrip value={date} onChange={setDate} days={14} counts={counts} />
      <Unplanned state={state} onOpen={onOpen} />
      {hol && <div className="panel">{hol}. Ingen planering.</div>}
      <div className="cols">
        {busy.map((t) => {
          const r = routes.find((x) => x.techId === t.id)!;
          return (
            <div key={t.id} className="techcol">
              <div className="techhead">
                <span className="dot" style={{ background: t.color, width: 12, height: 12 }} />
                <h3 className="grow">{t.name}</h3>
                <a
                  className="btn small ghost"
                  href={mapsDirUrl([
                    startOf(t, state.settings).text,
                    ...r.stops.map((s) => state.jobs.find((j) => j.id === s.stop.jobId)!.address.text),
                    startOf(t, state.settings).text,
                  ])}
                  target="_blank"
                  rel="noreferrer"
                >
                  Karta ↗
                </a>
              </div>
              <div className="small muted">
                {r.stops.length} jobb · {fmtDuration(r.work)} arbete · {fmtDuration(r.travel)} körning
              </div>
              <RouteList state={state} route={r} onOpen={onOpen} />
            </div>
          );
        })}
      </div>
      {idle.length > 0 && (
        <div className="panel small">
          <strong>Utan jobb den här dagen:</strong>{' '}
          {idle.map((t, i) => (
            <span key={t.id} className="nowrap">
              <span className="dot" style={{ background: t.color }} /> {t.name}
              {!availableOn(t, date) && <span className="muted"> (ledig)</span>}
              {i < idle.length - 1 ? ', ' : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
