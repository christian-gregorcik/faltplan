import { useCallback, useEffect, useRef, useState } from 'react';
import { supabaseClient, type Access } from '../../../data/auth';
import { takeGoogleCallback } from '../../lib/googleCallback';

interface Link {
  email: string | null;
  connected_at: string;
  last_sync_at: string | null;
  last_error: string | null;
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : 'inte än';

/** Felet i kroppen från serverfunktionen, även när statusen inte är 200. */
async function functionError(error: unknown): Promise<string | undefined> {
  const response = (error as { context?: Response } | null)?.context;
  if (!response || typeof response.json !== 'function') return undefined;
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const c = await supabaseClient();
  const { data, error } = await c.functions.invoke<T>('google-calendar', { body });
  if (error) throw new Error((await functionError(error)) ?? 'Google svarar inte just nu. Försök igen.');
  return data as T;
}

/**
 * Firmans Google Kalender. Administratören kopplar firmans Google-konto en gång, och sedan får
 * varje tekniker en egen kalender där, "Fältplan – namn", som följer planen av sig själv.
 */
export function GoogleSettings({ access }: { access: Access }) {
  const orgId = access.orgId!;
  const admin = access.role === 'admin';
  /** Administratören och planeraren kan synka. En tekniker ser bara läget. */
  const canSync = admin || access.role === 'planerare';
  const [link, setLink] = useState<Link | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  /** Tekniker som har en kalender. Id:t ägs av servern och följer inte med i appens synk. */
  const [calendars, setCalendars] = useState<string[]>([]);
  const handled = useRef(false);

  const load = useCallback(async () => {
    try {
      const c = await supabaseClient();
      const { data, error } = await c
        .from('google_links')
        .select('email, connected_at, last_sync_at, last_error')
        .eq('org_id', orgId)
        .maybeSingle();
      if (error) throw error;
      setLink((data as Link | null) ?? null);
      const techs = await c
        .from('technicians')
        .select('name')
        .eq('org_id', orgId)
        .not('google_calendar_id', 'is', null)
        .order('name');
      setCalendars(((techs.data ?? []) as { name: string }[]).map((t) => t.name));
    } catch (e) {
      // Utan nät eller utan svar: visa felet i stället för att ladda för alltid.
      setLink(null);
      setMessage({ text: `Kopplingen kunde inte läsas: ${(e as Error).message}`, error: true });
    }
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Tillbaka från Google: slutför kopplingen.
  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const cb = takeGoogleCallback();
    if (!cb) return;
    if (cb.error || !cb.code || !cb.state) {
      setMessage({ text: 'Kopplingen avbröts hos Google. Inget ändrades.', error: true });
      return;
    }
    setBusy('finish');
    call<{ email: string | null }>({ action: 'finish', code: cb.code, state: cb.state })
      .then((r) => {
        setMessage({
          text: `Kopplat${r.email ? ` till ${r.email}` : ''}. Teknikernas kalendrar fylls nu på, det tar någon minut första gången.`,
        });
        void load();
        // Kalendrarna skapas på servern. Visa dem när det är klart.
        window.setTimeout(() => void load(), 20000);
      })
      .catch((e: Error) => setMessage({ text: e.message, error: true }))
      .finally(() => setBusy(null));
  }, [load]);

  const connect = async () => {
    setBusy('start');
    setMessage(null);
    try {
      const { url } = await call<{ url: string }>({ action: 'start', orgId });
      location.assign(url);
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
      setBusy(null);
    }
  };

  const sync = async () => {
    setBusy('sync');
    setMessage(null);
    try {
      const r = await call<{
        busy?: boolean;
        written?: number;
        removed?: number;
        unchanged?: number;
        remaining?: number;
      }>({ action: 'sync', orgId });
      if (r.busy) {
        setMessage({ text: 'Kalendern uppdateras redan. Den är klar inom någon minut.' });
      } else if (r.written === undefined) {
        setMessage({ text: 'Inget Google-konto är kopplat längre.', error: true });
      } else {
        const rest = r.remaining
          ? ` ${r.remaining} till skrivs inom någon minut, Google tar bara emot en viss mängd åt gången.`
          : '';
        setMessage({
          text: `Klart. ${r.written} besök skrevs, ${r.removed} togs bort och ${r.unchanged} var redan rätt.${rest}`,
        });
      }
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(null);
      void load();
    }
  };

  const disconnect = async () => {
    setConfirmOff(false);
    setBusy('off');
    try {
      await call({ action: 'disconnect', orgId });
      setMessage({
        text: 'Google är bortkopplat. Kalendrarna finns kvar i Google-kontot men uppdateras inte längre.',
      });
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(null);
      void load();
    }
  };

  return (
    <div className="stack">
      <section className="card stack">
        <h3>Google Kalender</h3>
        <span className="small muted">
          Varje tekniker får en egen kalender i firmans Google-konto, ”Fältplan – namn”, med alla planerade
          besök. Kalendern ändras av sig själv när planen ändras. Appen rör bara kalendrar som den har skapat,
          inget annat i kontot. Det kostar ingenting.
        </span>

        {link === undefined && <span className="small muted">Laddar …</span>}

        {link === null && (
          <>
            <p className="m-0">Inget Google-konto är kopplat.</p>
            {admin ? (
              <div className="row">
                <button className="btn primary" disabled={!!busy} onClick={() => void connect()}>
                  {busy === 'start' || busy === 'finish' ? 'Kopplar …' : 'Koppla Google Kalender'}
                </button>
              </div>
            ) : (
              <span className="small muted">Firmans administratör kopplar Google.</span>
            )}
            {admin && (
              <span className="small muted">
                Google frågar om appen får skapa kalendrar. Står det att appen inte är verifierad: tryck
                Avancerat och sedan Fortsätt.
              </span>
            )}
          </>
        )}

        {link && (
          <>
            <p className="m-0">
              Kopplat till <b>{link.email ?? 'ett Google-konto'}</b> sedan {when(link.connected_at)}.
            </p>
            <span className="small muted">Senast uppdaterat: {when(link.last_sync_at)}</span>
            {link.last_error && (
              <span className="small text-error" role="alert">
                {link.last_error}
              </span>
            )}
            <div className="row">
              {canSync && (
                <button className="btn" disabled={!!busy} onClick={() => void sync()}>
                  {busy === 'sync' ? 'Uppdaterar …' : 'Uppdatera kalendern nu'}
                </button>
              )}
              <a className="btn" href="https://calendar.google.com/" target="_blank" rel="noreferrer">
                Öppna Google Kalender
              </a>
              {admin && (
                <button
                  className="btn danger"
                  disabled={!!busy}
                  onClick={() => (confirmOff ? void disconnect() : setConfirmOff(true))}
                >
                  {confirmOff ? 'Tryck igen för att koppla bort' : 'Koppla bort'}
                </button>
              )}
            </div>
            {calendars.length > 0 && (
              <span className="small muted">Kalendrar för {calendars.join(', ')}.</span>
            )}
          </>
        )}

        {message && (
          <p
            className={`small m-0 ${message.error ? 'text-error' : ''}`}
            role={message.error ? 'alert' : 'status'}
          >
            {message.text}
          </p>
        )}
      </section>
    </div>
  );
}
