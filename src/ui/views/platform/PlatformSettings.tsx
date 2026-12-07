import { useEffect, useState } from 'react';
import type { PlatformConfig } from '../../../core/support';
import { Field } from '../../components/controls';
import type { Platform } from './usePlatform';

/** Supportens uppgifter som visas för alla firmor: namn, nummer och öppettider. */
export function PlatformSettings({ platform }: { platform: Platform }) {
  const saved = platform.support.config;
  const [c, setC] = useState<PlatformConfig>(saved);
  const [done, setDone] = useState(false);
  useEffect(() => setC(saved), [saved]);
  const set = (patch: Partial<PlatformConfig>) => {
    setC((x) => ({ ...x, ...patch }));
    setDone(false);
  };
  const changed = JSON.stringify(c) !== JSON.stringify(saved);

  return (
    <div className="stack" style={{ maxWidth: 640 }}>
      <div className="section-title">
        <h1>Inställningar</h1>
      </div>
      <section className="card stack tight">
        <h3>Supporten</h3>
        <span className="small muted">
          Visas för teknikerna under Hjälp. Numret sparas på deras telefoner, så att det går att ringa även
          utan nät.
        </span>
        <Field label="Namn">
          <input className="input" value={c.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <div className="grid2">
          <Field label="Telefon">
            <input
              className="input"
              inputMode="tel"
              value={c.phone}
              onChange={(e) => set({ phone: e.target.value })}
            />
          </Field>
          <Field label="E-post">
            <input
              className="input"
              inputMode="email"
              value={c.email ?? ''}
              onChange={(e) => set({ email: e.target.value || undefined })}
            />
          </Field>
        </div>
        <Field label="Öppettider">
          <input className="input" value={c.hours} onChange={(e) => set({ hours: e.target.value })} />
        </Field>
        <div className="row">
          <button
            className="btn primary"
            disabled={!changed || c.phone.replace(/\D/g, '').length < 6 || !platform.online}
            onClick={async () => {
              await platform.backend.support.saveConfig(c);
              setDone(true);
            }}
          >
            Spara
          </button>
          {done && <span className="small muted">Sparat.</span>}
          {!platform.online && <span className="small muted">Kräver nät.</span>}
        </div>
      </section>
    </div>
  );
}
