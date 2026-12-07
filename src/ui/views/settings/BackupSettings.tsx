import { useCallback, useEffect, useState } from 'react';
import { supabaseClient, type Access } from '../../../data/auth';
import type { Store } from '../../store';

interface Snapshot {
  id: number;
  taken_at: string;
  kind: 'natt' | 'manuell' | 'före återställning';
  counts: { technicians: number; job_types: number; jobs: number };
}

interface Diff {
  job_id: string;
  ref: string;
  customer: string | null;
  change: 'saknas nu' | 'finns inte i kopian' | 'ändrat';
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('sv-SE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

const KIND: Record<Snapshot['kind'], string> = {
  natt: 'Nattens kopia',
  manuell: 'Tagen för hand',
  'före återställning': 'Före en återställning',
};

/**
 * Säkerhetskopior av firmans data. Varje natt sparas en kopia, och de sparas i 30 dagar.
 * Administratören kan återställa en kopia och sedan lägga tillbaka jobb som gjorts efter den.
 */
export function BackupSettings({ store, access }: { store: Store; access: Access }) {
  const orgId = access.orgId!;
  const [list, setList] = useState<Snapshot[] | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);
  /** Efter en återställning: kopian av läget just före, och vad som skiljer. */
  const [after, setAfter] = useState<{ beforeId: number; diff: Diff[] } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const c = await supabaseClient();
    const { data, error } = await c
      .from('org_snapshots')
      .select('id, taken_at, kind, counts')
      .eq('org_id', orgId)
      .order('taken_at', { ascending: false })
      .limit(60);
    if (error) setMessage({ text: error.message, error: true });
    else setList(data as Snapshot[]);
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ text: await work() });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(false);
      void load();
    }
  };

  const takeNow = () =>
    run(async () => {
      const c = await supabaseClient();
      const { error } = await c.rpc('take_snapshot', { p_org: orgId });
      if (error) throw new Error(error.message);
      return 'En kopia av läget just nu är sparad.';
    });

  const restore = (s: Snapshot) =>
    run(async () => {
      setConfirm(null);
      const c = await supabaseClient();
      const { data: beforeId, error } = await c.rpc('restore_snapshot', { p_id: s.id });
      if (error) throw new Error(error.message);
      const d = await c.rpc('snapshot_job_diff', { p_id: beforeId });
      // Gick skillnaden inte att läsa ska det inte se ut som "inga jobb skiljer sig".
      if (d.error)
        throw new Error(`Kopian är återställd, men skillnaden kunde inte läsas: ${d.error.message}`);
      const diff = ((d.data ?? []) as Diff[]).filter((x) => x.change !== 'finns inte i kopian');
      setAfter({ beforeId: beforeId as number, diff });
      setPicked(new Set(diff.filter((x) => x.change === 'saknas nu').map((x) => x.job_id)));
      // Hämta det återställda till den här enheten direkt. Andra enheter får det vid nästa synk.
      store.backend.repo.syncNow();
      return `Kopian från ${when(s.taken_at)} är återställd. Läget före återställningen är sparat, så det går att ångra.`;
    });

  const putBack = () =>
    run(async () => {
      if (!after) return '';
      const c = await supabaseClient();
      const { data, error } = await c.rpc('restore_jobs', { p_id: after.beforeId, p_job_ids: [...picked] });
      if (error) throw new Error(error.message);
      setAfter(null);
      store.backend.repo.syncNow();
      return `${data as number} jobb är tillbaka.`;
    });

  const undo = () =>
    run(async () => {
      if (!after) return '';
      const c = await supabaseClient();
      const { error } = await c.rpc('restore_snapshot', { p_id: after.beforeId });
      if (error) throw new Error(error.message);
      setAfter(null);
      store.backend.repo.syncNow();
      return 'Återställningen är ångrad. Allt är som före.';
    });

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="stack">
      <section className="card stack">
        <h3>Säkerhetskopior</h3>
        <span className="small muted">
          Varje natt sparas en kopia av firmans tekniker, jobbtyper, jobb och inställningar. Kopiorna sparas i
          30 dagar. Blir något fel kan du gå tillbaka till en kopia och sedan lägga tillbaka det som gjorts
          efter den.
        </span>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => void takeNow()}>
            Ta en kopia nu
          </button>
        </div>
        {message && (
          <p
            className={`small m-0 ${message.error ? 'text-error' : ''}`}
            role={message.error ? 'alert' : 'status'}
          >
            {message.text}
          </p>
        )}
      </section>

      {after && (
        <section className="card stack">
          <h3>Efter återställningen</h3>
          {after.diff.length === 0 ? (
            <span className="small muted">Inga jobb skiljer sig från läget före återställningen.</span>
          ) : (
            <>
              <span className="small muted">
                De här jobben såg annorlunda ut före återställningen. Kryssa i dem som ska tillbaka i den
                nyare versionen.
              </span>
              <div className="stack tight">
                {after.diff.map((d) => (
                  <label key={d.job_id} className="row" style={{ gap: 8 }}>
                    <input type="checkbox" checked={picked.has(d.job_id)} onChange={() => toggle(d.job_id)} />
                    <span>
                      {d.ref} {d.customer ?? ''}
                      <span className="small muted">
                        {' '}
                        · {d.change === 'saknas nu' ? 'nytt efter kopian' : 'ändrat efter kopian'}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </>
          )}
          <div className="row">
            {after.diff.length > 0 && (
              <button
                className="btn primary"
                disabled={busy || picked.size === 0}
                onClick={() => void putBack()}
              >
                Lägg tillbaka {picked.size} jobb
              </button>
            )}
            <button className="btn" disabled={busy} onClick={() => void undo()}>
              Ångra återställningen
            </button>
            <button className="btn" disabled={busy} onClick={() => setAfter(null)}>
              Klar
            </button>
          </div>
        </section>
      )}

      <section className="card stack tight">
        <h3>Sparade kopior</h3>
        {!list && <span className="small muted">Laddar …</span>}
        {list && list.length === 0 && (
          <span className="small muted">Ingen kopia än. Den första tas i natt, eller med knappen ovan.</span>
        )}
        {list && list.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>När</th>
                  <th>Vilken</th>
                  <th>Innehåll</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <td className="nowrap">{when(s.taken_at)}</td>
                    <td className="small">{KIND[s.kind]}</td>
                    <td className="small">
                      {s.counts.jobs} jobb, {s.counts.technicians} tekniker
                    </td>
                    <td>
                      <button
                        className={`btn small ${confirm === s.id ? 'danger' : ''}`}
                        disabled={busy}
                        onClick={() => (confirm === s.id ? void restore(s) : setConfirm(s.id))}
                      >
                        {confirm === s.id ? 'Tryck igen: ersätter allt' : 'Återställ'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
