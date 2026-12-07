import type { OrgStatus, Severity } from '../../../core/ops/types';

const STATUS_COLOR: Record<OrgStatus, string> = {
  röd: 'var(--accent)',
  gul: 'var(--warn)',
  grön: 'var(--ok)',
};
const STATUS_LABEL: Record<OrgStatus, string> = {
  röd: 'Kräver åtgärd',
  gul: 'Bör ses över',
  grön: 'Allt ser bra ut',
};

export function StatusDot({ status }: { status: OrgStatus }) {
  return (
    <span
      className="dot"
      style={{ background: STATUS_COLOR[status], width: 12, height: 12 }}
      role="img"
      aria-label={STATUS_LABEL[status]}
      title={STATUS_LABEL[status]}
    />
  );
}

const SEVERITY: Record<Severity, { label: string; cls: string }> = {
  kritisk: { label: 'Kritisk', cls: 'red' },
  varning: { label: 'Varning', cls: 'warn' },
  info: { label: 'Info', cls: '' },
};

export function SeverityChip({ severity }: { severity: Severity }) {
  const s = SEVERITY[severity];
  return <span className={`chip ${s.cls}`}>{s.label}</span>;
}

export { pct } from '../../../core/ops/checks';
