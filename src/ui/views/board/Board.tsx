import { useMemo, useRef, useState } from 'react';
import { fmtDate, fmtDuration, fmtTime, holidayName, todayISO } from '../../../core/dates';
import { estimateMinutes } from '../../../core/estimate';
import { skillLabel } from '../../../core/catalog';
import { availableOn, buildRoutes } from '../../../core/scheduler';
import type { ID, ISODate, Job } from '../../../core/types';
import { checkPin } from '../../../core/jobs';
import { DayStrip } from '../../components/DayStrip';
import { Seg } from '../../components/controls';
import { jobsOn, jobTitle, placeOf } from '../../lib/jobInfo';
import { useNow } from '../../lib/useNow';
import { planOptions, type Store } from '../../store';
import { CapacityView } from './CapacityView';
import { WeekView } from './WeekView';

const H0 = 6 * 60;
const H1 = 19 * 60;
const SPAN = H1 - H0;
const pct = (m: number) => `${((m - H0) / SPAN) * 100}%`;

interface Drag {
  jobId: ID;
  fromTech?: ID;
  grabMin: number;
  x0: number;
  y0: number;
  moved: boolean;
  tapOnly: boolean;
  target?: { techId: ID; start: number };
}

export function Board({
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
  const [view, setView] = useState<'dag' | 'vecka' | 'belaggning'>('dag');
  const routes = useMemo(() => buildRoutes(state, date), [state, date]);
  const now = useNow();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const techs = state.techs.filter((t) => t.active);
  const unplanned = state.jobs.filter((j) => j.status === 'ny' && !j.assignment);

  const kpi = useMemo(() => {
    let work = 0,
      travel = 0,
      km = 0,
      cap = 0;
    for (const t of techs) if (availableOn(t, date)) cap += t.workEnd - t.workStart - state.settings.lunchMin;
    for (const r of routes) {
      work += r.work;
      travel += r.travel;
      km += r.km;
    }
    return {
      jobs: jobsOn(state, date).length,
      work,
      travel,
      km: Math.round(km),
      util: cap ? Math.round((work / cap) * 100) : 0,
    };
  }, [routes, techs, date, state]);

  function laneAt(x: number, y: number) {
    const el = document.elementFromPoint(x, y)?.closest('[data-lane]') as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const m = H0 + ((x - r.left) / r.width) * SPAN;
    return { techId: el.dataset.lane!, min: m };
  }

  function begin(e: React.PointerEvent, job: Job, fromTech: ID | undefined, startMin: number) {
    const lane = laneAt(e.clientX, e.clientY);
    // Påbörjade och klara jobb flyttas inte. På pekskärm används trycket bara för att öppna jobbet,
    // så att det går att skrolla tavlan. Flytt görs då i jobbets detaljer.
    const tapOnly = job.status === 'klar' || job.status === 'pagar' || e.pointerType === 'touch';
    const d: Drag = {
      jobId: job.id,
      fromTech,
      grabMin: lane ? lane.min - startMin : 0,
      x0: e.clientX,
      y0: e.clientY,
      moved: false,
      tapOnly,
    };
    dragRef.current = d;
    setDrag(d);
    if (!tapOnly) (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  function move(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
    if (d.tapOnly) {
      // Fingret rör sig: det är en skrollning, inte ett tryck.
      dragRef.current = null;
      setDrag(null);
      return;
    }
    const lane = laneAt(e.clientX, e.clientY);
    const next: Drag = {
      ...d,
      moved: true,
      target: lane ? { techId: lane.techId, start: Math.round((lane.min - d.grabMin) / 15) * 15 } : undefined,
    };
    dragRef.current = next;
    setDrag(next);
  }

  function end() {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d) return;
    if (!d.moved) return onOpen(d.jobId);
    if (!d.target) return;
    const job = state.jobs.find((j) => j.id === d.jobId)!;
    const target = d.target.techId;
    const req = state.jobTypes.find((x) => x.id === job.typeId)?.skills ?? [];
    const crewNow = job.assignment?.visits[0]?.techIds ?? [];
    let techIds: ID[];
    if (job.crew === 1) {
      techIds = [target];
    } else if (crewNow.includes(target)) {
      techIds = crewNow; // Bara ny tid, samma lag.
    } else {
      // Byt ut den som jobbet drogs från, eller välj en partner som täcker behörigheterna.
      const keep = crewNow.find((x) => x !== d.fromTech);
      const covers = (ids: ID[]) =>
        req.every((sk) => ids.some((id) => state.techs.find((t) => t.id === id)?.skills.includes(sk)));
      const partner = keep ?? techs.map((t) => t.id).find((id) => id !== target && covers([target, id]));
      techIds = partner ? [target, partner] : [target];
    }
    const names = techIds.map((id) => state.techs.find((t) => t.id === id)?.name ?? '?');
    const missing = req.filter(
      (sk) => !techIds.some((id) => state.techs.find((t) => t.id === id)?.skills.includes(sk)),
    );
    if (missing.length || techIds.length < job.crew) {
      setNotice(
        techIds.length < job.crew
          ? `${job.customer.name} kräver två tekniker, och ingen partner till ${names[0]} har rätt behörighet.`
          : `${names.join(' och ')} saknar behörighet för ${missing.map(skillLabel).join(', ').toLowerCase()}. Jobbet flyttades inte.`,
      );
      return;
    }
    const start = Math.max(H0, Math.min(H1 - 30, d.target.start));
    const check = checkPin(state, job.id, { techIds, date, start }, planOptions());
    if (!check.ok) {
      setNotice(check.reason);
      return;
    }
    setNotice(null);
    store.patchJob(
      job.id,
      { locked: true, pin: { techIds, date, start }, status: job.status === 'ny' ? 'planerad' : job.status },
      { replan: true, log: `Flyttat för hand till ${names.join(' + ')} ${date} ${fmtTime(start)}` },
    );
  }

  const ghost = drag?.moved && drag.target ? drag.target : null;
  const ghostJob = drag ? state.jobs.find((j) => j.id === drag.jobId) : null;

  return (
    <div className="stack">
      <div className="section-title">
        <h1>Tavla</h1>
        <div className="row">
          <Seg
            value={view}
            onChange={setView}
            options={[
              { v: 'dag', label: 'Dag' },
              { v: 'vecka', label: 'Vecka' },
              { v: 'belaggning', label: 'Beläggning' },
            ]}
            label="Vy"
          />
          <button
            className="btn small primary"
            disabled={store.planning}
            aria-busy={store.planning}
            onClick={() => store.replan()}
          >
            {store.planning ? 'Planerar …' : 'Planera om'}
          </button>
        </div>
      </div>
      {view !== 'belaggning' && (
        <DayStrip value={date} onChange={setDate} days={14} counts={(d) => jobsOn(state, d).length} />
      )}

      {view === 'dag' ? (
        <>
          <div className="kpis">
            <div className="kpi">
              <small>Jobb</small>
              <b>{kpi.jobs}</b>
            </div>
            <div className="kpi">
              <small>Arbete</small>
              <b>{fmtDuration(kpi.work)}</b>
            </div>
            <div className="kpi">
              <small>Körning</small>
              <b>{fmtDuration(kpi.travel)}</b>
            </div>
            <div className="kpi">
              <small>Körsträcka</small>
              <b>{kpi.km} km</b>
            </div>
            <div className="kpi">
              <small>Beläggning</small>
              <b>{kpi.util} %</b>
              <div className="meter">
                <i style={{ width: `${Math.min(100, kpi.util)}%` }} />
              </div>
            </div>
          </div>
          {notice && <div className="panel small border-error">{notice}</div>}
          <div className="split">
            <div
              className="board"
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={() => {
                dragRef.current = null;
                setDrag(null);
              }}
            >
              <div className="board-inner">
                <div className="board-hours">
                  <div className="board-name small muted">
                    {holidayName(date) ?? fmtDate(date, todayISO())}
                  </div>
                  <div className="lane">
                    {Array.from({ length: SPAN / 60 - 1 }, (_, i) => H0 + (i + 1) * 60).map((m) => (
                      <span key={m} style={{ left: pct(m) }}>
                        {fmtTime(m).slice(0, 2)}
                      </span>
                    ))}
                  </div>
                </div>
                {techs.map((t) => {
                  const r = routes.find((x) => x.techId === t.id);
                  const off = !availableOn(t, date);
                  return (
                    <div key={t.id} className="board-row">
                      <div className="board-name">
                        <span className="row">
                          <span className="dot" style={{ background: t.color }} />
                          <b>{t.name}</b>
                        </span>
                        <span className="tiny muted">
                          {off ? 'Ledig' : r ? `${fmtDuration(r.work)} · ${r.travel} min kör` : 'Inga jobb'}
                        </span>
                      </div>
                      <div className="board-lane" data-lane={t.id}>
                        <div className="offhours" style={{ left: 0, width: pct(t.workStart) }} />
                        <div className="offhours" style={{ left: pct(t.workEnd), right: 0 }} />
                        {off && <div className="offhours" style={{ left: 0, right: 0 }} />}
                        {Array.from({ length: SPAN / 60 }, (_, i) => H0 + (i + 1) * 60).map((m) => (
                          <div key={m} className="gridline" style={{ left: pct(m) }} />
                        ))}
                        {date === todayISO() && nowMin > H0 && nowMin < H1 && (
                          <div className="nowline" style={{ left: pct(nowMin) }} />
                        )}
                        {r?.stops.map((st) => {
                          const job = state.jobs.find((j) => j.id === st.stop.jobId)!;
                          const ti = jobTitle(state, job);
                          const isDrag = drag?.moved && drag.jobId === job.id;
                          return (
                            <div key={st.stop.key}>
                              {st.travel > 0 && (
                                <div
                                  className="travel"
                                  style={{
                                    left: pct(st.arrive - st.travel),
                                    width: `${(st.travel / SPAN) * 100}%`,
                                  }}
                                  title={`${st.travel} min körning`}
                                />
                              )}
                              <div
                                className={`bk ${job.locked ? 'locked' : ''} ${isDrag ? 'dragging' : ''} ${st.late ? 'late' : ''}`}
                                style={{
                                  left: pct(st.start),
                                  width: `${((st.end - st.start) / SPAN) * 100}%`,
                                  background: ti.color,
                                  opacity: job.status === 'klar' ? 0.55 : undefined,
                                }}
                                onPointerDown={(e) => begin(e, job, t.id, st.start)}
                                title={`${ti.name}: ${job.customer.name}, ${job.address.text}. Dra för att flytta.`}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => e.key === 'Enter' && onOpen(job.id)}
                              >
                                <b>
                                  {ti.icon} {job.customer.name}
                                </b>
                                <span>
                                  {fmtTime(st.start)}–{fmtTime(st.end)} · {placeOf(job)}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                        {ghost && ghost.techId === t.id && ghostJob && (
                          <div
                            className="dropghost"
                            style={{
                              left: pct(ghost.start),
                              width: `${(Math.min(estimateMinutes(ghostJob), 600) / SPAN) * 100}%`,
                            }}
                          >
                            {fmtTime(ghost.start)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <aside className="stack tight">
              <div className="panel stack tight">
                <h3>Inte planerade ({unplanned.length})</h3>
                <span className="tiny muted">
                  Dra ett jobb till en tekniker för att lägga in det för hand. På pekskärm: tryck på jobbet
                  och välj Flytta för hand.
                </span>
                {unplanned.length === 0 && <span className="small muted">Allt är planerat.</span>}
                {unplanned.map((j) => {
                  const ti = jobTitle(state, j);
                  return (
                    <div
                      key={j.id}
                      className="card"
                      style={{ padding: 10, cursor: 'grab', borderLeft: `4px solid ${ti.color}` }}
                      onPointerDown={(e) => begin(e, j, undefined, 0)}
                      onPointerMove={move}
                      onPointerUp={end}
                    >
                      <b className="small">
                        {ti.icon} {j.customer.name}
                      </b>
                      <div className="tiny muted">
                        {placeOf(j)} · {fmtDuration(estimateMinutes(j))}
                      </div>
                      <div className="tiny text-warn">{j.unplannedReason}</div>
                    </div>
                  );
                })}
              </div>
              <div className="tiny muted">
                Ett jobb du flyttar för hand låses 🔒. Lås upp det i jobbets detaljer om planeraren ska få
                flytta det igen.
              </div>
            </aside>
          </div>
        </>
      ) : view === 'vecka' ? (
        <WeekView store={store} from={date} onOpen={onOpen} />
      ) : (
        <CapacityView
          store={store}
          onOpen={onOpen}
          onDay={(d) => {
            setDate(d);
            setView('dag');
          }}
        />
      )}
    </div>
  );
}
