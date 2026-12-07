import { useState } from 'react';
import { fmtWhen } from '../../../core/dates';
import { TICKET_CATEGORIES, type Ticket, type TicketStatus } from '../../../core/support';
import type { ID } from '../../../core/types';
import { Seg } from '../../components/controls';
import type { Platform } from './usePlatform';

const CATEGORY = Object.fromEntries(TICKET_CATEGORIES.map((c) => [c.id, c.label]));
const STATUS: { v: TicketStatus; label: string }[] = [
  { v: 'öppen', label: 'Öppen' },
  { v: 'pågår', label: 'Pågår' },
  { v: 'klar', label: 'Klar' },
];

/** Inkorgen: alla firmors hjälpärenden, öppna först. */
export function TicketsView({ platform, onOpenOrg }: { platform: Platform; onOpenOrg: (id: ID) => void }) {
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const all = platform.support.tickets;
  const open = all.filter((t) => t.status !== 'klar');
  const list = (filter === 'open' ? open : all)
    .slice()
    .sort((a, b) => Number(a.status === 'klar') - Number(b.status === 'klar') || b.at.localeCompare(a.at));

  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <div className="section-title">
        <h1>Ärenden</h1>
        <span className="small muted">{open.length} öppna</span>
      </div>
      <Seg
        value={filter}
        onChange={setFilter}
        options={[
          { v: 'open', label: `Öppna (${open.length})` },
          { v: 'all', label: `Alla (${all.length})` },
        ]}
      />
      {!list.length && <div className="empty card">Inga ärenden.</div>}
      {list.map((t) => (
        <TicketCard key={t.id} platform={platform} ticket={t} onOpenOrg={onOpenOrg} />
      ))}
    </div>
  );
}

export function TicketCard({
  platform,
  ticket: t,
  onOpenOrg,
}: {
  platform: Platform;
  ticket: Ticket;
  onOpenOrg?: (id: ID) => void;
}) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const access = platform.access(t.orgId);
  const support = platform.backend.support;

  const [error, setError] = useState<string | null>(null);
  const setStatus = (status: TicketStatus) =>
    support.updateTicket(t.id, { status }).catch((e: unknown) => setError(String(e)));
  const send = async () => {
    setBusy(true);
    try {
      // Svaret syns i ärendet och som ett meddelande överst i firmans app.
      await support.updateTicket(t.id, {
        reply: reply.trim(),
        status: t.status === 'öppen' ? 'pågår' : t.status,
      });
      await support.sendNotice(t.orgId, `Svar på ditt ärende: ${reply.trim()}`);
      setReply('');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`card stack tight ${t.status === 'öppen' ? 'border-warn' : ''}`}>
      <div className="row between wrap">
        <span className="row wrap">
          {onOpenOrg ? (
            <button className="btn small ghost" onClick={() => onOpenOrg(t.orgId)}>
              <b>{t.orgName}</b>
            </button>
          ) : (
            <b>{t.orgName}</b>
          )}
          <span className="chip">{CATEGORY[t.category] ?? t.category}</span>
          {t.jobRef && <span className="chip slate">{t.jobRef}</span>}
        </span>
        <span className="small muted">
          {fmtWhen(t.at)}
          {t.from ? ` · ${t.from}` : ''}
        </span>
      </div>
      <div>{t.message}</div>
      <div className="row wrap small muted">
        <span>Version {t.context.version}</span>
        <span>· {t.context.online ? 'online' : 'skickat efter offline'}</span>
        {t.context.pending > 0 && <span>· {t.context.pending} ändringar väntade</span>}
        {t.context.errors.length > 0 && <span>· senaste fel: {t.context.errors.join(', ')}</span>}
      </div>
      <div className="small">
        {access.has ? (
          <span className="chip ok">
            {access.grant ? `Tillgång till ${fmtWhen(access.grant.until)}` : 'Firman tillåter alltid'}
          </span>
        ) : (
          <span className="chip">Ingen tillgång till planeringen</span>
        )}
      </div>
      {error && <div className="panel small border-error">Kunde inte spara: {error}</div>}
      {t.reply && (
        <div className="panel small">
          <b>Svar:</b> {t.reply}
        </div>
      )}
      <div className="row wrap between">
        <Seg value={t.status} options={STATUS} onChange={setStatus} label="Status" />
      </div>
      <div className="row wrap">
        <input
          className="input grow"
          placeholder="Svar till firman"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          aria-label="Svar till firman"
        />
        <button
          className="btn small"
          disabled={busy || reply.trim().length < 2 || !platform.online}
          onClick={() => void send()}
        >
          Svara
        </button>
      </div>
    </div>
  );
}
