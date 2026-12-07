import { useEffect, type ReactNode } from 'react';

export function Toast({
  children,
  onClose,
  ms = 5000,
}: {
  children: ReactNode;
  onClose: () => void;
  ms?: number;
}) {
  useEffect(() => {
    const t = window.setTimeout(onClose, ms);
    return () => window.clearTimeout(t);
  }, [onClose, ms]);
  return (
    <div className="toast" role="status">
      <div className="grow">{children}</div>
      <button className="btn small ghost" style={{ color: 'inherit' }} onClick={onClose} aria-label="Stäng">
        ✕
      </button>
    </div>
  );
}
