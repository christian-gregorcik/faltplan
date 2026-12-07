import { useState, useSyncExternalStore } from 'react';
import { appUpdate } from '../../data/appUpdate';
import { connectivity } from '../../data/connectivity';
import type { SyncRepo } from '../../data/syncRepo';
import { useOnline, useQueuedTickets, useSyncStatus } from '../hooks';
import { Sheet } from './Sheet';

const fmtClock = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }) : 'aldrig';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Raden under menyn som säger hur det står till med nätet och synken. Syns bara när det finns
 * något att veta: offline, ändringar som väntar, fel eller krockar.
 */
export function ConnectionBar({ repo }: { repo: SyncRepo }) {
  const s = useSyncStatus(repo);
  const online = useOnline();
  const tickets = useQueuedTickets();
  const [showConflicts, setShowConflicts] = useState(false);

  const waiting = [
    s.pending ? plural(s.pending, 'ändring', 'ändringar') : '',
    tickets ? plural(tickets, 'hjälpärende', 'hjälpärenden') : '',
  ]
    .filter(Boolean)
    .join(' och ');

  const update = useSyncExternalStore(appUpdate.subscribe, () => appUpdate.available);

  return (
    <>
      {update && (
        <div className="netbar notice" role="status">
          <span className="grow">
            <b>Ny version av appen.</b> Uppdatera när det passar, inget går förlorat.
          </span>
          <button className="btn small" onClick={() => appUpdate.apply()}>
            Uppdatera
          </button>
        </div>
      )}
      {!online && (
        <div className="netbar offline" role="status">
          <b>Du är offline{connectivity.isSimulated ? ' (låtsas, bara i den här fliken)' : ''}.</b>{' '}
          {waiting
            ? `${waiting} sparas på enheten och skickas när nätet är tillbaka.`
            : 'Allt du gör sparas på enheten och skickas när nätet är tillbaka.'}
        </div>
      )}
      {online && s.error && (
        <div className="netbar error" role="alert">
          <span className="grow">
            {isNetworkError(s.error) ? (
              <>
                <b>Får inte kontakt med servern.</b> {waiting ? `${waiting} väntar. ` : ''}Försöker igen av
                sig själv.
              </>
            ) : (
              <>
                {/* Servern svarade men sa nej. Då hjälper det inte att vänta, så säg vad som hände. */}
                <b>Servern tog inte emot ändringarna.</b> {waiting ? `${waiting} väntar på enheten. ` : ''}
                Inget är förlorat. Kontakta supporten om det inte går över. Felet: {s.error}
              </>
            )}
          </span>
          <button className="btn small" onClick={() => repo.syncNow()}>
            Försök nu
          </button>
        </div>
      )}
      {online && !s.error && s.pending > 0 && (
        <div className="netbar sending" role="status">
          Skickar {plural(s.pending, 'ändring', 'ändringar')} …
        </div>
      )}
      {s.conflicts.length > 0 && (
        <div className="netbar conflict" role="status">
          <div className="row between wrap">
            <span className="grow">
              <b>{plural(s.conflicts.length, 'ändring', 'ändringar')} krockade</b> med det någon annan gjort
              under tiden. Inget är borttappat.
            </span>
            <span className="row">
              <button className="btn small" onClick={() => setShowConflicts((v) => !v)}>
                {showConflicts ? 'Dölj' : 'Visa'}
              </button>
              <button className="btn small" onClick={() => repo.clearConflicts()}>
                Uppfattat
              </button>
            </span>
          </div>
          {showConflicts && (
            <ul className="small m-0">
              {s.conflicts.map((c, i) => (
                <li key={`${c.key}${i}`}>
                  <b>{c.subject}</b> {c.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/** Liten knapp i menyraden som visar nätet. Ett tryck visar detaljerna. */
export function NetButton({ repo }: { repo: SyncRepo }) {
  const s = useSyncStatus(repo);
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const state = !online ? 'offline' : s.error ? 'error' : s.pending || s.syncing ? 'sending' : 'ok';
  const label = { offline: 'Offline', error: 'Ingen kontakt', sending: 'Synkar', ok: 'Online' }[state];
  return (
    <>
      <button
        className={`btn small ghost net ${state}`}
        onClick={() => setOpen(true)}
        aria-label={`Nät: ${label}`}
      >
        <span className="dot" aria-hidden />
        <span className="hide-mobile">{label}</span>
      </button>
      {open && <NetSheet repo={repo} onClose={() => setOpen(false)} />}
    </>
  );
}

function NetSheet({ repo, onClose }: { repo: SyncRepo; onClose: () => void }) {
  const s = useSyncStatus(repo);
  const online = useOnline();
  const tickets = useQueuedTickets();
  const rows: [string, string][] = [
    ['Nät', online ? 'Online' : 'Offline'],
    ['Senast i synk', fmtClock(s.lastSync)],
    ['Ändringar som väntar', String(s.pending)],
    ['Hjälpärenden som väntar', String(tickets)],
    ['Roll', s.role],
    ['Server', repo.kind === 'demo' ? 'Demo (i webbläsaren)' : 'Supabase'],
  ];
  return (
    <Sheet onClose={onClose} label="Nät och synk">
      <div className="sheet-head">
        <h2 className="grow">Nät och synk</h2>
        <button className="btn iconbtn ghost" onClick={onClose} aria-label="Stäng">
          ✕
        </button>
      </div>
      <p className="small muted m-0">
        Appen fungerar utan nät. Allt sparas först på enheten och skickas när nätet finns. Har någon annan
        ändrat samma sak under tiden slås ändringarna ihop: teknikerns arbete på plats går aldrig förlorat,
        och planerarens tider gäller.
      </p>
      <table className="table">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} style={{ cursor: 'default' }}>
              <td className="muted">{k}</td>
              <td className="num">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {s.error && <div className="panel small border-error">Senaste felet: {s.error}</div>}
      <button className="btn" onClick={() => repo.syncNow()} disabled={!online}>
        Synka nu
      </button>
      {repo.kind === 'demo' && (
        <section className="panel stack tight">
          <b>Prova offline i demon</b>
          <label className="row">
            <input
              type="checkbox"
              checked={connectivity.isSimulated}
              onChange={(e) => connectivity.simulateOffline(e.target.checked)}
            />
            Låtsas att nätet är borta i den här fliken
          </label>
          <span className="small muted">
            Varje flik är en egen enhet mot samma demoserver. Öppna demon i en flik till, gör ändringar i båda
            och slå på nätet igen, så ser du hur de slås ihop.
          </span>
        </section>
      )}
    </Sheet>
  );
}

/**
 * Nätfel, eller servern själv nere: då hjälper det att vänta. Allt annat är ett svar där servern
 * sa nej, och då visas felet.
 */
function isNetworkError(message: string): boolean {
  return /failed to fetch|network|timeout|timed out|load failed|aborted|offline|bad gateway|service unavailable|internal server error/i.test(
    message,
  );
}
