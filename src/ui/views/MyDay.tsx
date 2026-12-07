import { useMemo, useState } from 'react';
import { fmtDate, fmtDuration, fmtTime, todayISO } from '../../core/dates';
import { taskMinutes } from '../../core/estimate';
import { mapsDirUrl, mapsSearchUrl } from '../../core/geo';
import { toICS } from '../../core/ics';
import { uid } from '../../core/jobs';
import { buildRoutes, startOf, type TimedStop } from '../../core/scheduler';
import type { ISODate, Job } from '../../core/types';
import { prefGet, prefSet } from '../../data/repo';
import { StatusChip } from '../components/Chips';
import { DayStrip } from '../components/DayStrip';
import { download, shrinkPhoto } from '../lib/files';
import { dayEnd, jobTitle } from '../lib/jobInfo';
import { nowMinutes, type Store } from '../store';

/** Fler tekniker än så får en lista i stället för knappar, så att dagen syns utan att scrolla. */
const CHOOSER_BUTTONS = 6;

export function MyDay({
  store,
  date,
  setDate,
  onHelp,
  lockedTechId,
}: {
  store: Store;
  date: ISODate;
  setDate: (d: ISODate) => void;
  /** Öppnar hjälpen, med jobbet ifyllt. */
  onHelp: (jobId?: string) => void;
  /** En inloggad tekniker ser bara sin egen dag. */
  /**
   * En inloggad tekniker ser bara sin egen dag. Tom sträng: kontot är inte kopplat till någon
   * tekniker i firman. Saknas värdet (demon, planerare) väljer man själv.
   */
  lockedTechId?: string;
}) {
  const { state } = store;
  const active = state.techs.filter((t) => t.active);
  const [chosen, setTechIdRaw] = useState<string>(() => prefGet('tech') ?? '');
  const locked = lockedTechId !== undefined;
  const techId = locked ? lockedTechId : active.some((t) => t.id === chosen) ? chosen : (active[0]?.id ?? '');
  const setTechId = (id: string) => {
    setTechIdRaw(id);
    prefSet('tech', id);
  };
  const tech = state.techs.find((t) => t.id === techId);
  const route = useMemo(
    () => buildRoutes(state, date).find((r) => r.techId === techId),
    [state, date, techId],
  );
  const stops = route?.stops ?? [];
  const firstOpen = stops.find((s) => {
    const j = state.jobs.find((x) => x.id === s.stop.jobId);
    return j && j.status !== 'klar';
  });
  const [open, setOpen] = useState<string | null>(null);
  // '' = användaren har stängt alla. Ett öppet kort från en annan dag eller tekniker räknas inte.
  const openKey =
    open === '' ? '' : open && stops.some((s) => s.stop.key === open) ? open : (firstOpen?.stop.key ?? null);

  if (locked && !state.techs.some((t) => t.id === techId))
    return (
      <div className="empty card stack" style={{ maxWidth: 720 }}>
        <b>Ditt konto är inte kopplat till någon tekniker</b>
        <span className="small">
          Be firmans administratör att koppla ditt konto till rätt person under Inställningar, Inloggningar.
        </span>
      </div>
    );

  const counts = (d: ISODate) =>
    state.jobs.filter((j) => j.assignment?.visits.some((v) => v.date === d && v.techIds.includes(techId)))
      .length;

  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <div className="section-title">
        <h1>Min dag</h1>
        <span className="muted small">{fmtDate(date, todayISO())}</span>
      </div>
      {locked ? null : active.length <= CHOOSER_BUTTONS ? (
        <div className="row wrap" role="group" aria-label="Vem är du?">
          {active.map((t) => (
            <button
              key={t.id}
              className="btn small"
              aria-pressed={t.id === techId}
              style={
                t.id === techId
                  ? { borderColor: t.color, boxShadow: `inset 0 0 0 1px ${t.color}` }
                  : undefined
              }
              onClick={() => setTechId(t.id)}
            >
              <span className="dot" style={{ background: t.color }} /> {t.name}
            </button>
          ))}
        </div>
      ) : (
        <label className="row" style={{ gap: 10 }}>
          <span className="dot" style={{ background: tech?.color, width: 12, height: 12 }} />
          <span className="small muted">Vem är du?</span>
          <select className="input grow" value={techId} onChange={(e) => setTechId(e.target.value)}>
            {active.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <DayStrip value={date} onChange={setDate} days={7} counts={counts} />

      {tech && route && stops.length > 0 ? (
        <>
          <div className="panel row wrap between">
            <div>
              <b>{stops.length} jobb</b>{' '}
              <span className="muted">
                · {fmtDuration(route.work)} arbete · {fmtDuration(route.travel)} körning ·{' '}
                {String(route.km).replace('.', ',')} km
              </span>
              <div className="small muted">
                Åk {fmtTime(route.leave)} · {dayEnd(tech, state.settings).at} ca {fmtTime(route.backHome)}
              </div>
            </div>
            <div className="row wrap">
              <a
                className="btn small"
                target="_blank"
                rel="noreferrer"
                href={mapsDirUrl([
                  startOf(tech, state.settings).text,
                  ...stops.map((s) => state.jobs.find((j) => j.id === s.stop.jobId)!.address.text),
                  startOf(tech, state.settings).text,
                ])}
              >
                Hela rutten ↗
              </a>
              <button
                className="btn small"
                onClick={() => download(`${tech.name}-schema.ics`, toICS(state, tech.id), 'text/calendar')}
              >
                Till kalendern
              </button>
            </div>
          </div>
          {stops.map((st, i) => (
            <StopPanel
              key={st.stop.key}
              store={store}
              st={st}
              index={i}
              open={openKey === st.stop.key}
              onToggle={() => setOpen(openKey === st.stop.key ? '' : st.stop.key)}
              onHelp={() => onHelp(st.stop.jobId)}
              isToday={date === todayISO()}
              isFuture={date > todayISO()}
            />
          ))}
        </>
      ) : (
        <div className="empty card">Inga jobb {fmtDate(date, todayISO()).toLowerCase()}.</div>
      )}
    </div>
  );
}

function StopPanel({
  store,
  st,
  index,
  open,
  onToggle,
  onHelp,
  isToday,
  isFuture,
}: {
  store: Store;
  st: TimedStop;
  index: number;
  open: boolean;
  onToggle: () => void;
  onHelp: () => void;
  isToday: boolean;
  /** Dagen har inte kommit än. Ett jobb startas på sin dag, eller senare om det blev missat. */
  isFuture: boolean;
}) {
  const { state } = store;
  const job = state.jobs.find((j) => j.id === st.stop.jobId)!;
  const t = jobTitle(state, job);
  const [confirm, setConfirm] = useState(false);
  const checklist = t.type?.checklist ?? [];
  const missing = checklist.filter((c) => !job.checklist[c]).length;
  const lastPart = st.stop.part === st.stop.parts - 1;
  const minsToStart = st.start - nowMinutes();

  const setStatus = (patch: Partial<Job>, log: string) => store.patchJob(job.id, patch, { log });

  async function addPhotos(files: FileList | null) {
    if (!files) return;
    const urls: { id: string; at: string; url: string }[] = [];
    for (const f of Array.from(files).slice(0, 6)) {
      try {
        urls.push({ id: uid(), at: new Date().toISOString(), url: await shrinkPhoto(f) });
      } catch {
        /* hoppa över bilder som inte går att läsa */
      }
    }
    store.patchJob(job.id, (j) => ({ photos: [...(j.photos ?? []), ...urls].slice(-12) }), {
      log: `${urls.length} foto tillagda`,
    });
  }

  const smsBody = encodeURIComponent(
    `Hej! Det är ${state.techs.find((x) => st.stop.crew.includes(x.id))?.name ?? 'teknikern'} från ${state.settings.companyName}. Jag är på väg och är framme ca ${fmtTime(st.start)}.`,
  );

  return (
    <div
      className="card stack"
      style={{ padding: 0, overflow: 'hidden', borderLeft: `4px solid ${t.color}` }}
    >
      <button
        onClick={onToggle}
        aria-expanded={open}
        style={{ all: 'unset', cursor: 'pointer', padding: 14, display: 'grid', gap: 4 }}
      >
        <span className="row between">
          <span className="row">
            <span className="chip num">{index + 1}</span>
            <b className="num">
              {fmtTime(st.start)}–{fmtTime(st.end)}
            </b>
          </span>
          <StatusChip job={job} />
        </span>
        <span style={{ fontSize: 17, fontWeight: 600 }}>
          {t.icon} {job.customer.name}
        </span>
        <span className="muted">{job.address.text}</span>
        <span className="small muted">
          {t.type?.name}
          {st.stop.parts > 1 ? ` · dag ${st.stop.part + 1} av ${st.stop.parts}` : ''}
          {st.stop.crew.length > 1
            ? ` · med ${state.techs
                .filter((x) => st.stop.crew.includes(x.id))
                .map((x) => x.name)
                .join(' och ')}`
            : ''}
          {st.travel
            ? ` · ${st.estimated ? '≈ ' : ''}${st.travel} min dit${st.traffic ? ' med trafik' : ''}`
            : ''}
        </span>
      </button>

      {open && (
        <div className="stack" style={{ padding: '0 14px 14px' }}>
          <div className="bigactions">
            <a className="btn" href={mapsSearchUrl(job.address.text)} target="_blank" rel="noreferrer">
              <span className="ic">🧭</span>Navigera
            </a>
            <a
              className={`btn ${job.customer.phone ? '' : 'disabled'}`}
              href={job.customer.phone ? `tel:${job.customer.phone.replace(/\s/g, '')}` : undefined}
              aria-disabled={!job.customer.phone}
            >
              <span className="ic">📞</span>Ring kund
            </a>
            <a
              className="btn"
              href={
                job.customer.phone
                  ? `sms:${job.customer.phone.replace(/\s/g, '')}?&body=${smsBody}`
                  : undefined
              }
              aria-disabled={!job.customer.phone}
            >
              <span className="ic">💬</span>Sms: på väg
            </a>
            <button className="btn" onClick={onHelp}>
              <span className="ic">🛟</span>Hjälp med jobbet
            </button>
          </div>

          {job.notes && (
            <div className="panel">
              <b className="small">Anteckning</b>
              <div>{job.notes}</div>
            </div>
          )}

          {job.status === 'planerad' && isFuture && (
            <p className="small muted m-0">Jobbet kan startas den dagen det är planerat.</p>
          )}
          {job.status === 'planerad' && !isFuture && (
            <button
              className="btn red big block"
              onClick={() =>
                setStatus(
                  { status: 'pagar', startedAt: job.startedAt ?? new Date().toISOString() },
                  'Påbörjat',
                )
              }
            >
              Starta jobbet
              {isToday && minsToStart > 30 ? (
                <span className="small" style={{ opacity: 0.8 }}>
                  {' '}
                  (planerat {fmtTime(st.start)})
                </span>
              ) : null}
            </button>
          )}
          {job.status === 'pagar' && !lastPart && (
            <button
              className="btn primary big block"
              onClick={() => setStatus({}, `Dag ${st.stop.part + 1} av ${st.stop.parts} klar`)}
            >
              Klar för idag
            </button>
          )}
          {job.status === 'pagar' && lastPart && (
            <>
              <button
                className="btn ok big block"
                onClick={() => {
                  if (missing && !confirm) return setConfirm(true);
                  setStatus(
                    { status: 'klar', finishedAt: new Date().toISOString() },
                    missing ? `Klart med ${missing} punkter ej ibockade` : 'Klart',
                  );
                  setConfirm(false);
                }}
              >
                {confirm ? `Avsluta ändå (${missing} punkter saknas)` : 'Jobbet är klart'}
              </button>
              {confirm && (
                <span className="small text-warn">
                  Egenkontrollen är inte klar. Bocka av nedan eller tryck igen.
                </span>
              )}
            </>
          )}
          {job.status === 'klar' && (
            <div className="row between panel">
              <span>
                Klart{' '}
                {job.finishedAt
                  ? new Date(job.finishedAt).toLocaleTimeString('sv-SE', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : ''}
              </span>
              <button
                className="btn small"
                onClick={() => setStatus({ status: 'pagar', finishedAt: undefined }, 'Öppnat igen')}
              >
                Öppna igen
              </button>
            </div>
          )}

          <div>
            <h3 className="mb-4">Moment</h3>
            {job.tasks.map((task, i) => (
              <label key={task.id} className={`check ${task.done ? 'done' : ''}`}>
                <input
                  type="checkbox"
                  checked={!!task.done}
                  onChange={(e) =>
                    store.patchJob(job.id, (j) => ({
                      tasks: j.tasks.map((x, k) => (k === i ? { ...x, done: e.target.checked } : x)),
                    }))
                  }
                />
                <span className="grow">
                  {task.label}
                  {task.unit ? ` (${task.qty} ${task.unit})` : ''}
                </span>
                <span className="small muted num">{taskMinutes(task)} min</span>
              </label>
            ))}
          </div>

          {checklist.length > 0 && (
            <div>
              <h3 className="mb-4">Egenkontroll</h3>
              {checklist.map((c) => (
                <label key={c} className={`check ${job.checklist[c] ? 'done' : ''}`}>
                  <input
                    type="checkbox"
                    checked={!!job.checklist[c]}
                    onChange={(e) =>
                      store.patchJob(job.id, (j) => ({
                        checklist: { ...j.checklist, [c]: e.target.checked },
                      }))
                    }
                  />
                  <span>{c}</span>
                </label>
              ))}
            </div>
          )}

          <div className="stack tight">
            <h3>Foton</h3>
            {job.photos?.length ? (
              <div className="photos">
                {job.photos.map((p) => (
                  <img key={p.id} src={p.url} alt="Foto från jobbet" />
                ))}
              </div>
            ) : null}
            <label className="btn">
              📷 Ta foto
              <input
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                className="sr"
                onChange={(e) => addPhotos(e.target.files)}
              />
            </label>
          </div>

          <NoteBox
            job={job}
            onSave={(text) =>
              store.patchJob(job.id, (j) => ({ notes: j.notes ? `${j.notes}\n${text}` : text }), {
                log: 'Anteckning',
              })
            }
          />
        </div>
      )}
    </div>
  );
}

function NoteBox({ job, onSave }: { job: Job; onSave: (t: string) => void }) {
  const [t, setT] = useState('');
  return (
    <div className="stack tight">
      <h3>Lägg till anteckning</h3>
      <textarea
        className="input"
        value={t}
        onChange={(e) => setT(e.target.value)}
        placeholder={`Till exempel: material saknas, kunden vill ha offert på batteri ... (${job.ref})`}
      />
      <button
        className="btn"
        disabled={!t.trim()}
        onClick={() => {
          onSave(t.trim());
          setT('');
        }}
      >
        Spara anteckning
      </button>
    </div>
  );
}
