import { addDays, fmtDate, fmtTime, holidayName, todayISO } from '../../../core/dates';
import { availableOn } from '../../../core/scheduler';
import type { ID, ISODate } from '../../../core/types';
import { jobTitle } from '../../lib/jobInfo';
import type { Store } from '../../store';

export function WeekView({
  store,
  from,
  onOpen,
}: {
  store: Store;
  from: ISODate;
  onOpen: (id: string) => void;
}) {
  const { state } = store;
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const techs = state.techs.filter((t) => t.active);
  return (
    <div className="week" style={{ gridTemplateColumns: `110px repeat(${days.length}, minmax(130px, 1fr))` }}>
      <div className="h" />
      {days.map((d) => (
        <div key={d} className="h">
          {fmtDate(d, todayISO())}
          {holidayName(d) ? ` · ${holidayName(d)}` : ''}
        </div>
      ))}
      {techs.map((t) => (
        <WeekRow
          key={t.id}
          techId={t.id}
          name={t.name}
          color={t.color}
          days={days}
          store={store}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

function WeekRow({
  techId,
  name,
  color,
  days,
  store,
  onOpen,
}: {
  techId: ID;
  name: string;
  color: string;
  days: ISODate[];
  store: Store;
  onOpen: (id: string) => void;
}) {
  const { state } = store;
  const tech = state.techs.find((t) => t.id === techId)!;
  return (
    <>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <span className="dot" style={{ background: color, marginTop: 5 }} />
        <b>{name}</b>
      </div>
      {days.map((d) => {
        const visits = state.jobs
          .flatMap((j) =>
            j.status === 'avbokad'
              ? []
              : (j.assignment?.visits ?? [])
                  .filter((v) => v.date === d && v.techIds.includes(techId))
                  .map((v) => ({ v, j })),
          )
          .sort((a, b) => a.v.start - b.v.start);
        const work = visits.reduce((s, x) => s + (x.v.dur ?? x.v.end - x.v.start), 0);
        const cap = tech.workEnd - tech.workStart - state.settings.lunchMin;
        return (
          <div key={d} style={{ opacity: availableOn(tech, d) ? 1 : 0.5 }}>
            {visits.map(({ v, j }) => {
              const ti = jobTitle(state, j);
              return (
                <button
                  key={`${j.id}${v.part}`}
                  className="mini"
                  style={{ borderLeftColor: ti.color }}
                  onClick={() => onOpen(j.id)}
                >
                  <b className="num">{fmtTime(v.start)}</b> {ti.icon} {j.customer.name}
                </button>
              );
            })}
            {availableOn(tech, d) && (
              <div className="meter" title={`${Math.round((work / cap) * 100)} % belagd`}>
                <i style={{ width: `${Math.min(100, (work / cap) * 100)}%` }} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
