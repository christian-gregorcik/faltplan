import { useState } from 'react';
import { fmtDate, fmtTime, fmtWhen, todayISO } from '../../core/dates';
import {
  ACCESS_LABEL,
  TICKET_ACCESS_HOURS,
  TICKET_CATEGORIES,
  type Ticket,
  type TicketCategory,
} from '../../core/support';
import type { ID } from '../../core/types';
import { connectivity } from '../../data/connectivity';
import { outbox } from '../../data/outbox';
import { prefGet } from '../../data/repo';
import { newId } from '../../data/support';
import { telemetry } from '../../data/telemetry';
import { APP_VERSION } from '../../version';
import { Sheet } from '../components/Sheet';
import { useOnline, useSupport } from '../hooks';
import type { Store } from '../store';

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

const STATUS_LABEL: Record<Ticket['status'], { label: string; cls: string }> = {
  öppen: { label: 'Skickat', cls: 'warn' },
  pågår: { label: 'Supporten jobbar med det', cls: 'slate' },
  klar: { label: 'Klart', cls: 'ok' },
};

/**
 * Hjälp för den som står ute hos kund: ring supporten direkt, eller skicka ett ärende med allt
 * supporten behöver veta. Fungerar utan nät: numret finns sparat och ärendet ligger i kön.
 */
export function HelpSheet({ store, jobId, onClose }: { store: Store; jobId?: ID; onClose: () => void }) {
  const { state, backend } = store;
  const { data } = useSupport(backend.support);
  const online = useOnline();
  const config = data.config;
  const techName = state.techs.find((t) => t.id === prefGet('tech'))?.name ?? '';
  const today = todayISO();
  const jobs = state.jobs
    .filter((j) => j.status !== 'avbokad' && j.assignment?.visits.some((v) => v.date >= today))
    .sort((a, b) => {
      const x = a.assignment!.visits[0];
      const y = b.assignment!.visits[0];
      return x.date.localeCompare(y.date) || x.start - y.start;
    })
    .slice(0, 40);

  const [category, setCategory] = useState<TicketCategory>(jobId ? 'jobbet' : 'appen');
  const [job, setJob] = useState<ID>(jobId ?? '');
  const [message, setMessage] = useState('');
  const [from, setFrom] = useState(techName);
  const [sent, setSent] = useState<'online' | 'offline' | null>(null);

  const policy = state.settings.supportAccess;
  // Med Supabase ser firman bara sina egna ärenden. I demon delar alla firmor på samma lagring.
  const mine = data.tickets.filter((t) => backend.kind !== 'demo' || t.orgId === 'egen').slice(0, 5);

  const send = () => {
    const chosen = state.jobs.find((j) => j.id === job);
    const ticket: Ticket = {
      id: newId(),
      orgId: 'egen',
      orgName: state.settings.companyName,
      at: new Date().toISOString(),
      from: from.trim() || undefined,
      category,
      message: message.trim(),
      jobId: chosen?.id,
      jobRef: chosen?.ref,
      // Det supporten annars måste fråga om. Inga kunduppgifter.
      context: {
        version: APP_VERSION,
        mode: prefGet('mode') ?? 'enkel',
        online: connectivity.online,
        pending: backend.repo.getStatus().pending,
        errors: telemetry
          .snapshot()
          .events.filter((e) => e.level === 'error')
          .slice(-5)
          .map((e) => e.code),
      },
      status: 'öppen',
    };
    outbox.add('ticket', { ticket, policy });
    setSent(connectivity.online ? 'online' : 'offline');
    setMessage('');
  };

  return (
    <Sheet onClose={onClose} label="Hjälp">
      <div className="sheet-head">
        <div className="grow">
          <h2>Hjälp</h2>
          <div className="small muted">
            {config.name} · {config.hours}
          </div>
        </div>
        <button className="btn iconbtn ghost" onClick={onClose} aria-label="Stäng">
          ✕
        </button>
      </div>

      <div className="grid2">
        <a className="btn big primary" href={telHref(config.phone)}>
          📞 Ring {config.phone}
        </a>
        <a className="btn big" href={`sms:${config.phone.replace(/[^\d+]/g, '')}`}>
          💬 Skicka sms
        </a>
      </div>
      {!online && (
        <div className="panel small">
          Du är offline. Att ringa fungerar som vanligt. Ett ärende sparas på telefonen och skickas när nätet
          är tillbaka.
        </div>
      )}

      <section className="stack tight">
        <h3>Skicka ett ärende</h3>
        <div className="row wrap" role="group" aria-label="Vad gäller det?">
          {TICKET_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              className="btn small chip-toggle"
              aria-pressed={category === c.id}
              onClick={() => setCategory(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Jobb (valfritt)</span>
          <select className="input" value={job} onChange={(e) => setJob(e.target.value)}>
            <option value="">Inget särskilt jobb</option>
            {jobs.map((j) => {
              const v = j.assignment!.visits[0];
              return (
                <option key={j.id} value={j.id}>
                  {j.ref} · {fmtDate(v.date, today)} {fmtTime(v.start)}
                </option>
              );
            })}
          </select>
        </label>
        <label className="field">
          <span>Vad har hänt?</span>
          <textarea
            className="input"
            rows={4}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="T.ex. jobbet syns inte i min dag, eller kunden vill flytta tiden."
          />
        </label>
        <label className="field">
          <span>Ditt namn</span>
          <input
            className="input"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            autoComplete="name"
          />
        </label>
        <div className="small muted">
          {policy === 'vid-arende'
            ? `När du skickar får supporten se och rätta er planering i ${TICKET_ACCESS_HOURS} timmar. Allt de gör syns i loggen.`
            : policy === 'alltid'
              ? 'Supporten kan se och rätta er planering. Allt de gör syns i loggen.'
              : 'Supporten ser bara ärendet. Behöver de rätta något i planeringen kan er planerare ge dem tillgång.'}{' '}
          Appversion, nätstatus och de senaste felkoderna skickas med. Inga kunduppgifter.
        </div>
        <button className="btn primary" onClick={send} disabled={message.trim().length < 3}>
          Skicka ärendet
        </button>
        {sent && (
          <div className="panel small" role="status">
            {sent === 'online'
              ? 'Skickat. Supporten har fått ärendet.'
              : 'Sparat på telefonen. Ärendet skickas så fort nätet är tillbaka.'}
          </div>
        )}
      </section>

      {mine.length > 0 && (
        <section className="stack tight">
          <h3>Senaste ärendena</h3>
          {mine.map((t) => (
            <div key={t.id} className="card stack tight">
              <div className="row between wrap">
                <span className="small muted">
                  {fmtWhen(t.at)}
                  {t.jobRef ? ` · ${t.jobRef}` : ''}
                </span>
                <span className={`chip ${STATUS_LABEL[t.status].cls}`}>{STATUS_LABEL[t.status].label}</span>
              </div>
              <span className="small">{t.message}</span>
              {t.reply && (
                <span className="small">
                  <b>Svar:</b> {t.reply}
                </span>
              )}
            </div>
          ))}
        </section>
      )}
      <p className="tiny muted m-0">Tillgång för supporten: {ACCESS_LABEL[policy].toLowerCase()}.</p>
    </Sheet>
  );
}
