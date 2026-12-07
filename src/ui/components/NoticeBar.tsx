import type { Backend } from '../../data/repo';
import { useSupport } from '../hooks';

/** Meddelanden från supporten till firman, tills någon trycker Uppfattat. */
export function NoticeBar({ backend }: { backend: Backend }) {
  const { data } = useSupport(backend.support);
  const open = data.notices.filter((n) => !n.dismissedAt && (backend.kind !== 'demo' || n.orgId === 'egen'));
  if (!open.length) return null;
  return (
    <>
      {open.map((n) => (
        <div key={n.id} className="netbar notice" role="status">
          <span className="grow">
            <b>Från {data.config.name}:</b> {n.text}
          </span>
          <button className="btn small" onClick={() => void backend.support.dismissNotice(n.id)}>
            Uppfattat
          </button>
        </div>
      ))}
    </>
  );
}
