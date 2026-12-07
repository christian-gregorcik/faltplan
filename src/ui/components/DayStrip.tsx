import { addDays, dayName, fromISO, holidayName, todayISO } from '../../core/dates';
import type { ISODate } from '../../core/types';

export function DayStrip({
  value,
  onChange,
  days = 10,
  counts,
}: {
  value: ISODate;
  onChange: (d: ISODate) => void;
  days?: number;
  counts?: (d: ISODate) => number;
}) {
  const today = todayISO();
  const list = Array.from({ length: days }, (_, i) => addDays(today, i));
  if (!list.includes(value)) list.unshift(value);
  return (
    <div className="days" role="group" aria-label="Välj dag">
      {list.map((d) => {
        const hol = holidayName(d);
        const wk = fromISO(d).getDay();
        const n = counts?.(d) ?? 0;
        return (
          <button
            key={d}
            aria-pressed={d === value}
            onClick={() => onChange(d)}
            className={hol || wk === 0 || wk === 6 ? 'off' : ''}
            title={hol}
          >
            <small>{d === today ? 'idag' : dayName(d)}</small>
            <b>{fromISO(d).getDate()}</b>
            <i>{hol ? 'helgdag' : n ? `${n} jobb` : '–'}</i>
          </button>
        );
      })}
    </div>
  );
}
