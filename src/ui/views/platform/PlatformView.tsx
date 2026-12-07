import { useCallback, useState } from 'react';
import type { ID } from '../../../core/types';
import { Toast } from '../../components/Toast';
import type { Store } from '../../store';
import { ErrorLogView } from './ErrorLogView';
import { OrgPage } from './OrgPage';
import { PlanDesk } from './PlanDesk';
import { PlanningQueue } from './PlanningQueue';
import { PlatformSettings } from './PlatformSettings';
import { OrgTable, ReportView } from './ReportView';
import { TicketsView } from './TicketsView';
import { usePlatform } from './usePlatform';

export type PlatformTab = 'rapport' | 'planering' | 'firmor' | 'arenden' | 'fel' | 'pinst';

/**
 * Plattformens vy, för den som driver tjänsten (leverantören): alla kundfirmor, morgonrapporten,
 * hjälpärendena och felloggen, och verktygen för att rätta det som är fel hos en firma.
 * I demon är alla firmor utom den egna påhittade.
 */
export function PlatformView({ store, tab }: { store: Store; tab: PlatformTab }) {
  const platform = usePlatform(store);
  const [openOrg, setOpenOrg] = useState<ID | null>(null);
  // Firman som planeras just nu. Arbetsytan tar hela sidan tills planeraren går tillbaka.
  const [desk, setDesk] = useState<ID | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const org = platform.report?.orgs.find((o) => o.orgId === openOrg);
  const close = useCallback(() => setOpenOrg(null), []);
  const closeToast = useCallback(() => setToast(null), []);

  const plan = useCallback((orgId: ID) => {
    setOpenOrg(null);
    setDesk(orgId);
  }, []);

  if (desk) return <PlanDesk platform={platform} orgId={desk} onClose={() => setDesk(null)} />;

  return (
    <>
      {tab === 'rapport' && <ReportView platform={platform} onOpenOrg={setOpenOrg} />}
      {tab === 'planering' && <PlanningQueue platform={platform} onPlan={plan} />}
      {tab === 'firmor' && (
        <div className="stack">
          <div className="section-title">
            <h1>Firmor</h1>
            <span className="small muted">
              {platform.report?.orgs.length ?? 0} firmor.
              {store.backend.kind === 'demo' ? ' Alla utom er egen är påhittade för demon.' : ''}
            </span>
          </div>
          {platform.report ? (
            <OrgTable orgs={platform.report.orgs} onOpenOrg={setOpenOrg} tickets={platform.support.tickets} />
          ) : (
            <div className="empty card">Hämtar … {platform.progress || ''}</div>
          )}
        </div>
      )}
      {tab === 'arenden' && <TicketsView platform={platform} onOpenOrg={setOpenOrg} />}
      {tab === 'fel' && <ErrorLogView platform={platform} />}
      {tab === 'pinst' && <PlatformSettings platform={platform} />}
      {org && (
        <OrgPage
          key={org.orgId}
          platform={platform}
          org={org}
          onClose={close}
          onToast={setToast}
          onPlan={plan}
        />
      )}
      {toast && (
        <Toast onClose={closeToast} ms={7000}>
          {toast}
        </Toast>
      )}
    </>
  );
}
