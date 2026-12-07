import { useMemo } from 'react';
import { capacityReport, MIN_SLOT, type DayLoad } from '../../../core/capacity';
import { fmtDate, fmtDuration, todayISO } from '../../../core/dates';
import type { ISODate } from '../../../core/types';
import type { Store } from '../../store';

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** Färgsteg: rött när teknikern har lite att göra, grönt när dagen är väl fylld, gult när den är full. */
function level(day: DayLoad): string {
  if (!day.available) return 'off';
  const p = pct(day.work, day.capacity);
  return p < 25 ? 'low' : p < 60 ? 'mid' : p <= 90 ? 'good' : 'full';
}

/**
 * Beläggningen per tekniker de närmaste två veckorna, och var det finns tid över.
 * Planeraren lägger jobben så tidigt det går, så luckorna här är tid firman kan fylla.
 */
export function CapacityView({
  store,
  onDay,
  onOpen,
}: {
  store: Store;
  onDay: (date: ISODate) => void;
  onOpen: (id: string) => void;
}) {
  const { state } = store;
  const today = todayISO();
  const report = useMemo(() => capacityReport(state, today), [state, today]);
  const name = (id: string) => state.techs.find((t) => t.id === id)?.name ?? id;
  const typeName = (id: string) => state.jobTypes.find((t) => t.id === id)?.short ?? id;
  const ref = (id: string) => state.jobs.find((j) => j.id === id)?.ref ?? id;
  const firstWeek = report.days.slice(0, 5);
  const byDay = firstWeek
    .map((d) => [d, report.slots.filter((x) => x.date === d)] as const)
    .filter(([, slots]) => slots.length > 0);
  const freeFirstWeek = report.techs.reduce(
    (sum, t) => sum + t.days.filter((d) => firstWeek.includes(d.date)).reduce((s, d) => s + d.free, 0),
    0,
  );

  return (
    <div className="stack">
      <div className="kpis">
        <div className="kpi">
          <small>Beläggning {report.days.length} arbetsdagar</small>
          <b>{Math.round(report.total.utilization * 100)} %</b>
          <div className="meter">
            <i style={{ width: `${Math.min(100, report.total.utilization * 100)}%` }} />
          </div>
        </div>
        <div className="kpi">
          <small>Ledig tid de närmaste 5 dagarna</small>
          <b>{fmtDuration(freeFirstWeek)}</b>
        </div>
        <div className="kpi">
          <small>Utan jobb {fmtDate(report.days.find((d) => d > today) ?? today, today).toLowerCase()}</small>
          <b className={report.idleNext.length ? 'text-warn' : undefined}>
            {report.idleNext.length} tekniker
          </b>
        </div>
        <div className="kpi">
          <small>Väntar på plats</small>
          <b className={report.waiting.length ? 'text-warn' : undefined}>{report.waiting.length} jobb</b>
        </div>
      </div>

      <div className="heat-wrap">
        <table className="heat">
          <thead>
            <tr>
              <th scope="col">Tekniker</th>
              {report.days.map((d) => (
                <th key={d} scope="col">
                  <button className="link" onClick={() => onDay(d)}>
                    {fmtDate(d)}
                  </button>
                </th>
              ))}
              <th scope="col">Totalt</th>
            </tr>
          </thead>
          <tbody>
            {report.techs.map((load) => {
              const tech = state.techs.find((t) => t.id === load.techId)!;
              return (
                <tr key={load.techId}>
                  <th scope="row">
                    <span className="dot" style={{ background: tech.color }} /> {tech.name}
                  </th>
                  {load.days.map((day) => (
                    <td
                      key={day.date}
                      className={`h-${level(day)}`}
                      title={
                        day.available
                          ? `${fmtDuration(day.work)} arbete, ${fmtDuration(day.travel)} körning, ${fmtDuration(day.free)} ledigt`
                          : 'Jobbar inte'
                      }
                    >
                      {day.available ? `${pct(day.work, day.capacity)} %` : '–'}
                    </td>
                  ))}
                  <td className="h-total">{pct(load.work, load.capacity)} %</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Firman</th>
              {report.days.map((d) => {
                const days = report.techs.map((t) => t.days.find((x) => x.date === d)!);
                const cap = days.reduce((s, x) => s + x.capacity, 0);
                return (
                  <td key={d}>
                    {pct(
                      days.reduce((s, x) => s + x.work, 0),
                      cap,
                    )}{' '}
                    %
                  </td>
                );
              })}
              <td className="h-total">{Math.round(report.total.utilization * 100)} %</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="tiny muted row wrap">
        <span>
          <i className="swatch h-low" /> under 25 %
        </span>
        <span>
          <i className="swatch h-mid" /> 25–60 %
        </span>
        <span>
          <i className="swatch h-good" /> 60–90 %
        </span>
        <span>
          <i className="swatch h-full" /> full
        </span>
        <span>Procenten är arbetstid på plats. Tryck på en dag för att se den på tavlan.</span>
      </div>

      <div className="panel stack">
        <h3>Lediga tider de närmaste 5 arbetsdagarna</h3>
        <p className="small muted m-0">
          Planeraren lägger jobben så tidigt det går, så luckorna är tid firman kan fylla med service, besök
          eller jobb som kunden kan ta tidigare.
        </p>
        {byDay.length === 0 && (
          <p className="small m-0">Inga luckor på {fmtDuration(MIN_SLOT)} eller mer. Alla har fullt.</p>
        )}
        {byDay.map(([date, slots]) => {
          const earlier = [...new Set(slots.flatMap((s) => s.earlier))];
          return (
            <div key={date} className="card stack tight">
              <div className="row wrap between">
                <b>{fmtDate(date, today)}</b>
                <span className="small muted">
                  {slots.length} tekniker, {fmtDuration(slots.reduce((sum, s) => sum + s.free, 0))} ledigt
                </span>
              </div>
              <div className="row wrap small">
                {slots.map((s) => (
                  <span
                    key={s.techId}
                    className="chip"
                    title={`Kan ta: ${s.typeIds.map(typeName).join(', ') || 'inga jobbtyper ensam'}`}
                  >
                    {name(s.techId)} {fmtDuration(s.free)}
                  </span>
                ))}
              </div>
              {earlier.length > 0 && (
                <div className="small">
                  Kunder att fråga om en tidigare tid:{' '}
                  {earlier.slice(0, 8).map((id, i) => (
                    <span key={id}>
                      {i > 0 && ', '}
                      <button className="link" onClick={() => onOpen(id)}>
                        {ref(id)}
                      </button>
                    </span>
                  ))}
                  {earlier.length > 8 ? ` och ${earlier.length - 8} till` : ''}
                </div>
              )}
              <div className="row">
                <button className="btn small ghost" onClick={() => onDay(date)}>
                  Visa dagen på tavlan
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
