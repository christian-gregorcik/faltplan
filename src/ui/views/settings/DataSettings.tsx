import { useState } from 'react';
import { todayISO } from '../../../core/dates';
import { MAX_IMPORT_BYTES, parseBackup } from '../../../core/importFile';
import { clearedState, sampleState } from '../../../core/jobs';
import type { AppState } from '../../../core/types';
import { download } from '../../lib/files';
import type { Store } from '../../store';

/**
 * Säkerhetskopia, inläsning och att börja om. Att ersätta eller tömma firmans data får bara
 * firmans administratör göra (`canReplace`). I demon får alla.
 */
export function DataSettings({
  store,
  state,
  canReplace,
}: {
  store: Store;
  state: AppState;
  canReplace: boolean;
}) {
  const [confirm, setConfirm] = useState<'' | 'demo' | 'tom'>('');
  const [message, setMessage] = useState('');
  return (
    <div className="stack">
      <div className="card stack tight">
        <b>Säkerhetskopia</b>
        <span className="small muted">
          All data som en fil. Kan läsas in igen här eller i en annan webbläsare.
        </span>
        <div className="row wrap">
          <button
            className="btn small"
            onClick={() =>
              download(`faltplan-${todayISO()}.json`, JSON.stringify(state, null, 2), 'application/json')
            }
          >
            Ladda ner
          </button>
          {canReplace && (
            <label className="btn small">
              Läs in fil
              <input
                aria-describedby="import-message"
                type="file"
                accept="application/json"
                className="sr"
                onChange={async (e) => {
                  const input = e.currentTarget;
                  const f = input.files?.[0];
                  if (!f) return;
                  input.value = '';
                  if (f.size > MAX_IMPORT_BYTES)
                    return setMessage('Filen är för stor för att vara en säkerhetskopia.');
                  const result = parseBackup(await f.text());
                  if (typeof result === 'string') return setMessage(result);
                  store.reset(result);
                  setMessage(`Inläst: ${result.jobs.length} jobb och ${result.techs.length} tekniker.`);
                }}
              />
            </label>
          )}
        </div>
        {message && (
          <span id="import-message" className="small" role="status">
            {message}
          </span>
        )}
      </div>
      {canReplace && (
        <div className="card stack tight">
          <b>Börja om</b>
          <div className="row wrap">
            <button
              className="btn small"
              onClick={() =>
                confirm === 'demo' ? (store.reset(sampleState(state)), setConfirm('')) : setConfirm('demo')
              }
            >
              {confirm === 'demo' ? 'Tryck igen: ersätt jobb och tekniker med exempeldata' : 'Exempeldata'}
            </button>
            <button
              className="btn small"
              onClick={() =>
                confirm === 'tom' ? (store.reset(clearedState(state)), setConfirm('')) : setConfirm('tom')
              }
            >
              {confirm === 'tom' ? 'Tryck igen: ta bort alla jobb och tekniker' : 'Töm firman'}
            </button>
          </div>
        </div>
      )}
      <div className="card stack tight">
        <b>Server</b>
        <span className="small muted">
          {store.backend.kind === 'supabase'
            ? 'Kopplad till Supabase. Alla enheter ser samma data i realtid.'
            : 'Inte kopplad. Sätt VITE_SUPABASE_URL och VITE_SUPABASE_ANON_KEY och kör migrationen i supabase/migrations för att dela data mellan tekniker och planerare.'}
        </span>
        {store.error && <span className="small text-error">{store.error}</span>}
      </div>
    </div>
  );
}
