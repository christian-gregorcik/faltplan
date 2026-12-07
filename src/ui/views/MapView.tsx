import { useMemo, useState } from 'react';
import { fmtDuration, fmtTime } from '../../core/dates';
import { haversineKm, mapsDirUrl } from '../../core/geo';
import { roadGeometry } from '../../core/routing';
import { buildRoutes, startOf } from '../../core/scheduler';
import type { ISODate, LatLng } from '../../core/types';
import { DayStrip } from '../components/DayStrip';
import { dayEnd, jobsOn, jobTitle } from '../lib/jobInfo';
import type { Store } from '../store';

const W = 1000;
const H = 680;
const PAD = 60;

// Orter som ritas svagt i bakgrunden för orientering.
const LANDMARKS: [string, number, number][] = [
  ['Stockholm', 59.3293, 18.0686],
  ['Uppsala', 59.8586, 17.6389],
  ['Södertälje', 59.1955, 17.6253],
  ['Norrtälje', 59.758, 18.705],
  ['Nynäshamn', 58.9034, 17.9479],
  ['Västerås', 59.6099, 16.5448],
  ['Eskilstuna', 59.3666, 16.5077],
  ['Täby', 59.4439, 18.0687],
  ['Nacka', 59.3105, 18.1637],
  ['Huddinge', 59.237, 17.9819],
  ['Sollentuna', 59.428, 17.951],
  ['Märsta', 59.6216, 17.8548],
  ['Göteborg', 57.7089, 11.9746],
  ['Malmö', 55.605, 13.0038],
  ['Lund', 55.7047, 13.191],
];

export function MapView({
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
  const [only, setOnly] = useState<string>('');
  const shown = routes.filter((r) => !only || r.techId === only);

  // Vägens form per sträcka (hem, stopp, hem). Ritas rakt och streckat där formen saknas.
  const lines = new Map<string, { pts: LatLng[]; road: boolean }[]>();
  const pts: LatLng[] = [];
  for (const r of shown) {
    const t = state.techs.find((x) => x.id === r.techId)!;
    const start = startOf(t, state.settings).pos;
    const seq = [start, ...r.stops.map((st) => st.stop.address.pos), start];
    const legs: { pts: LatLng[]; road: boolean }[] = [];
    for (let i = 0; i < seq.length - 1; i++) {
      const a = seq[i];
      const b = seq[i + 1];
      if (!a || !b) continue;
      const g = roadGeometry(a, b);
      legs.push({ pts: g ?? [a, b], road: !!g });
      pts.push(...(g ?? [a, b]));
    }
    lines.set(r.techId, legs);
    if (start) pts.push(start);
  }
  if (!pts.length)
    for (const t of state.techs) {
      const start = startOf(t, state.settings).pos;
      if (start) pts.push(start);
    }
  if (!pts.length) pts.push({ lat: 59.3293, lng: 18.0686 });
  const lat0 = Math.min(...pts.map((p) => p.lat)),
    lat1 = Math.max(...pts.map((p) => p.lat));
  const lng0 = Math.min(...pts.map((p) => p.lng)),
    lng1 = Math.max(...pts.map((p) => p.lng));
  const k = Math.cos(((lat0 + lat1) / 2) * (Math.PI / 180));
  const spanX = Math.max((lng1 - lng0) * k, 0.08);
  const spanY = Math.max(lat1 - lat0, 0.06);
  const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);
  const cx = (lng0 + lng1) / 2,
    cy = (lat0 + lat1) / 2;
  const proj = (p: LatLng) => ({ x: W / 2 + (p.lng - cx) * k * scale, y: H / 2 - (p.lat - cy) * scale });

  // Skalstock: 1, 2, 5, 10, 20 eller 50 km beroende på zoom.
  const kmPerPx = haversineKm({ lat: cy, lng: cx }, { lat: cy, lng: cx + (1 / (k * scale)) * 100 }) / 100;
  const barKm = [1, 2, 5, 10, 20, 50, 100].find((km) => km / kmPerPx > 80) ?? 100;

  // Samma ort kan ha flera stopp. Sprid dem lite så att numren syns.
  const seen = new Map<string, number>();
  const spread = (p: LatLng) => {
    const key = `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const a = proj(p);
    if (!n) return a;
    const ang = n * 2.1;
    return { x: a.x + Math.cos(ang) * 16 * Math.ceil(n / 3), y: a.y + Math.sin(ang) * 16 * Math.ceil(n / 3) };
  };

  const drawn = shown.map((r) => {
    const t = state.techs.find((x) => x.id === r.techId)!;
    const start = startOf(t, state.settings).pos;
    const home = start ? proj(start) : null;
    const stops = r.stops.map((st) => ({ st, p: st.stop.address.pos ? spread(st.stop.address.pos) : null }));
    return { r, t, home, stops };
  });

  return (
    <div className="stack">
      <div className="section-title">
        <h1>Karta</h1>
        <span className="muted small">
          Linjerna följer vägen. Streckad linje = vägens form saknas, restiden är ändå räknad.
        </span>
      </div>
      <DayStrip value={date} onChange={setDate} days={14} counts={(d) => jobsOn(state, d).length} />
      <div className="row wrap">
        <button className="btn small" aria-pressed={!only} onClick={() => setOnly('')}>
          Alla
        </button>
        {routes.map((r) => {
          const t = state.techs.find((x) => x.id === r.techId)!;
          return (
            <button
              key={t.id}
              className="btn small"
              aria-pressed={only === t.id}
              onClick={() => setOnly(only === t.id ? '' : t.id)}
            >
              <span className="dot" style={{ background: t.color }} /> {t.name} · {r.stops.length}
            </button>
          );
        })}
      </div>
      <div className="mapwrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Karta över dagens rutter">
          <rect width={W} height={H} fill="var(--panel2)" />
          {LANDMARKS.map(([n, lat, lng]) => {
            const p = proj({ lat, lng });
            if (p.x < -50 || p.x > W + 50 || p.y < -20 || p.y > H + 20) return null;
            return (
              <g key={n} opacity={0.55}>
                <circle cx={p.x} cy={p.y} r={3} fill="var(--faint)" />
                <text x={p.x + 6} y={p.y + 4} fontSize={13} fill="var(--faint)" fontFamily="var(--sans)">
                  {n}
                </text>
              </g>
            );
          })}
          {drawn.map(({ t }) => {
            const legs = (lines.get(t.id) ?? []).map((l) => ({ road: l.road, pts: l.pts.map(proj) }));
            return (
              <g key={t.id}>
                {legs.map((l, i) => (
                  <polyline
                    key={i}
                    points={l.pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                    fill="none"
                    stroke={t.color}
                    strokeWidth={3}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeOpacity={0.85}
                    strokeDasharray={l.road ? undefined : '6 6'}
                  />
                ))}
              </g>
            );
          })}
          {drawn.map(({ t, home }) =>
            home ? (
              <g key={`h${t.id}`}>
                <rect
                  x={home.x - 9}
                  y={home.y - 9}
                  width={18}
                  height={18}
                  rx={4}
                  fill="var(--bg)"
                  stroke={t.color}
                  strokeWidth={3}
                />
                <text
                  x={home.x}
                  y={home.y + 4}
                  fontSize={11}
                  textAnchor="middle"
                  fill={t.color}
                  fontWeight={700}
                >
                  ⌂
                </text>
              </g>
            ) : null,
          )}
          {drawn.map(({ t, stops }) =>
            stops.map(({ st, p }, i) => {
              if (!p) return null;
              const job = state.jobs.find((j) => j.id === st.stop.jobId)!;
              return (
                <g key={`${t.id}${st.stop.key}`} style={{ cursor: 'pointer' }} onClick={() => onOpen(job.id)}>
                  <title>{`${fmtTime(st.start)} ${jobTitle(state, job).name}: ${job.customer.name}, ${job.address.text}`}</title>
                  <circle cx={p.x} cy={p.y} r={13} fill={t.color} stroke="var(--bg)" strokeWidth={2.5} />
                  <text
                    x={p.x}
                    y={p.y + 4.5}
                    fontSize={13}
                    textAnchor="middle"
                    fill="#fff"
                    fontWeight={700}
                    fontFamily="var(--sans)"
                  >
                    {i + 1}
                  </text>
                </g>
              );
            }),
          )}
          <g transform={`translate(${W - 30 - barKm / kmPerPx}, ${H - 28})`}>
            <rect width={barKm / kmPerPx} height={5} fill="var(--ink)" />
            <text y={-6} fontSize={12} fill="var(--ink)" fontFamily="var(--sans)">
              {barKm} km
            </text>
          </g>
        </svg>
      </div>
      <div className="cols">
        {drawn.map(({ r, t }) => (
          <div key={t.id} className="card stack tight">
            <div className="row between">
              <span className="row">
                <span className="dot" style={{ background: t.color }} />
                <b>{t.name}</b>
              </span>
              <a
                className="btn small ghost"
                target="_blank"
                rel="noreferrer"
                href={mapsDirUrl([
                  startOf(t, state.settings).text,
                  ...r.stops.map((s) => state.jobs.find((j) => j.id === s.stop.jobId)!.address.text),
                  startOf(t, state.settings).text,
                ])}
              >
                Google Maps ↗
              </a>
            </div>
            <span className="small muted">
              {r.km} km · {fmtDuration(r.travel)} körning · {dayEnd(t, state.settings).at}{' '}
              {fmtTime(r.backHome)}
            </span>
            <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>
              {r.stops.map((st) => {
                const job = state.jobs.find((j) => j.id === st.stop.jobId)!;
                return (
                  <li key={st.stop.key}>
                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        onOpen(job.id);
                      }}
                    >
                      {fmtTime(st.start)} {job.customer.name}
                    </a>{' '}
                    <span className="muted">{job.address.place}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
        {!drawn.length && <div className="empty card">Inga rutter den här dagen.</div>}
      </div>
    </div>
  );
}
