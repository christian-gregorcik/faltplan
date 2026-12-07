import type { Job, JobStatus, Technician } from '../../core/types';

export const STATUS: Record<JobStatus, { label: string; cls: string }> = {
  ny: { label: 'Ej planerad', cls: 'warn' },
  planerad: { label: 'Planerad', cls: 'slate' },
  pagar: { label: 'Pågår', cls: 'red' },
  klar: { label: 'Klar', cls: 'ok' },
  avbokad: { label: 'Avbokad', cls: '' },
};

export function StatusChip({ job }: { job: Job }) {
  const s = STATUS[job.status];
  return <span className={`chip ${s.cls}`}>{s.label}</span>;
}

export function PrioChip({ job }: { job: Job }) {
  if (job.priority === 1) return <span className="chip red">Akut</span>;
  if (job.priority === 3) return <span className="chip">Kan vänta</span>;
  return null;
}

export function TechDots({ ids, techs }: { ids: string[]; techs: Technician[] }) {
  return (
    <span className="row gap-4">
      {ids.map((id) => {
        const t = techs.find((x) => x.id === id);
        return (
          <span key={id} className="row gap-4">
            <span className="dot" style={{ background: t?.color ?? '#999' }} />
            <span className="small">{t?.name ?? '?'}</span>
          </span>
        );
      })}
    </span>
  );
}
