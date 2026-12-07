import { useCallback, useState } from 'react';
import { workdays } from '../../../core/capacity';
import { todayISO } from '../../../core/dates';
import type { ID, ISODate } from '../../../core/types';
import { Seg } from '../../components/controls';
import { Board } from '../board/Board';
import { JobSheet } from '../JobSheet';
import { JobsList } from '../JobsList';
import { NewJob } from '../NewJob';
import { useOrgStore } from './useOrgStore';
import type { Platform } from './usePlatform';

type DeskTab = 'tavla' | 'jobb' | 'nytt';

/**
 * Planerarens arbetsyta för en kundfirma: samma tavla, beläggning, jobblista och jobbformulär
 * som firman själv har. Planeraren kan ta emot en bokning i telefon och lägga in den direkt.
 */
export function PlanDesk({
  platform,
  orgId,
  onClose,
}: {
  platform: Platform;
  orgId: ID;
  onClose: () => void;
}) {
  const store = useOrgStore(platform, orgId);
  const [tab, setTab] = useState<DeskTab>('tavla');
  // Första dagen någon jobbar, så att en planerare som öppnar en söndag ser måndagen.
  const [date, setDate] = useState<ISODate>(() => {
    const state = platform.stateOf(orgId);
    return (state && workdays(state, todayISO(), 1)[0]) || todayISO();
  });
  const [open, setOpen] = useState<string | null>(null);
  const closeSheet = useCallback(() => setOpen(null), []);
  const org = platform.orgs.find((o) => o.id === orgId);
  const access = platform.access(orgId);

  if (!store || !org) {
    return (
      <div className="stack">
        <button className="btn small ghost" onClick={onClose}>
          ← Tillbaka
        </button>
        <div className="empty card">Firmans data är inte laddad.</div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="row wrap between">
        <div className="row wrap">
          <button className="btn small ghost" onClick={onClose}>
            ← Alla firmor
          </button>
          <h1 className="m-0">{org.name}</h1>
          {store.saving && <span className="small muted">Sparar …</span>}
        </div>
        <Seg
          label="Del"
          value={tab}
          onChange={setTab}
          options={[
            { v: 'tavla', label: 'Tavla' },
            { v: 'jobb', label: 'Jobb' },
            { v: 'nytt', label: 'Nytt jobb' },
          ]}
        />
      </div>
      {!access.has && (
        <div className="panel small border-error">
          Firmans tillgång är avstängd. Ni kan titta men inte ändra. Be firmans kontaktperson
          {org.state.settings.contactName ? ` (${org.state.settings.contactName})` : ''} att slå på den igen.
        </div>
      )}
      {!platform.online && (
        <div className="panel small border-error">Utan nät går det bara att titta. Ändringar kräver nät.</div>
      )}
      {store.error && (
        <div className="panel small border-error" role="alert">
          Sparades inte: {store.error}
        </div>
      )}
      <p className="small muted m-0">
        Ni planerar åt firman. Teknikerna ser ändringarna direkt i sina telefoner, och allt loggas hos firman
        och går att ångra.
      </p>
      {tab === 'tavla' && <Board store={store} date={date} setDate={setDate} onOpen={setOpen} />}
      {tab === 'jobb' && <JobsList store={store} onOpen={setOpen} />}
      {tab === 'nytt' && <NewJob store={store} pro onOpen={setOpen} />}
      {open && <JobSheet key={open} store={store} id={open} pro onClose={closeSheet} />}
    </div>
  );
}
