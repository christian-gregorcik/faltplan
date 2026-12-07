import { useEffect, useState } from 'react';
import { routingProviderName, travelCache } from '../../../core/routing';
import { fmtTime, parseTime } from '../../../core/dates';
import type { Settings as S } from '../../../core/types';
import { Field } from '../../components/controls';
import type { Store } from '../../store';
import { NumField } from './inputs';

export function PlanningSettings({ store }: { store: Store }) {
  const s = store.state.settings;
  const p = (patch: Partial<S>) =>
    store.update((st) => ({ ...st, settings: { ...st.settings, ...patch } }), { replan: true });
  const num = (label: string, key: keyof S, min: number, max: number, hint?: string, unit = 'min') => (
    <NumField
      key={`${key}:${s[key]}`}
      label={label}
      value={s[key] as number}
      min={min}
      max={max}
      hint={hint}
      unit={unit}
      onCommit={(n) => p({ [key]: n } as Partial<S>)}
    />
  );
  return (
    <div className="stack">
      <Field label="Företagsnamn">
        <input
          className="input"
          value={s.companyName}
          onChange={(e) =>
            store.update((st) => ({ ...st, settings: { ...st.settings, companyName: e.target.value } }))
          }
        />
      </Field>
      <label className="check">
        <input type="checkbox" checked={s.autoPlan} onChange={(e) => p({ autoPlan: e.target.checked })} />
        <span>
          <b>Planera automatiskt</b> när ett jobb läggs in.
        </span>
      </label>
      <div className="grid3">
        {num('Planera så många dagar framåt', 'horizonDays', 1, 90, undefined, 'dagar')}
        {num(
          'Flytta inte jobb inom',
          'freezeDays',
          0,
          14,
          '1 = dagens jobb ligger fast. Kunderna har fått sina tider.',
          'dagar',
        )}
        {num('Tillåten övertid per dag', 'overtimeMin', 0, 240)}
      </div>
      <div className="grid3">
        <Field label="Lunch från">
          <input
            className="input"
            type="time"
            value={fmtTime(s.lunchStart)}
            onChange={(e) => {
              const m = parseTime(e.target.value);
              if (m != null) p({ lunchStart: m });
            }}
          />
        </Field>
        {num('Lunchens längd', 'lunchMin', 0, 90)}
        {num('Tid per stopp för parkering och lastning', 'stopBufferMin', 0, 60)}
      </div>
      <h3>Restid</h3>
      <RoutingStatus />
      <div className="grid3">
        {num(
          'Trafikpåslag',
          'trafficFactor',
          0.8,
          2,
          '1 = vägnätets tid utan köer. 1,2 = 20 % längre, för rusningstrafik.',
          '',
        )}
      </div>
      <details className="more">
        <summary>Uppskattning när vägdata saknas</summary>
        <p className="small muted m-0">
          Används bara för sträckor som inte finns i vägnätsdatan. De visas med ≈ i schemat.
        </p>
        <div className="grid3">
          {num('Vägfaktor', 'roadFactor', 1, 2, 'Väg är oftast 1,2–1,4 gånger fågelvägen.', '')}
          {num('Fart i tätort', 'speedCity', 10, 90, undefined, 'km/h')}
          {num('Fart på landsväg', 'speedRoad', 30, 120, undefined, 'km/h')}
          {num('Kortaste körning mellan adresser', 'localMin', 0, 60)}
          {num('Restid när adressen saknar position', 'unknownTravelMin', 0, 180)}
        </div>
      </details>
    </div>
  );
}

function RoutingStatus() {
  const [, force] = useState(0);
  useEffect(() => travelCache.onChange(() => force((n) => n + 1)), []);
  return (
    <p className="small muted m-0">
      Restiderna kommer från vägnätet ({routingProviderName()}), som i en navigator: verklig körväg och
      hastighetsgränser. {travelCache.size.toLocaleString('sv-SE')} sträckor finns sparade. Nya adresser
      hämtas automatiskt när appen har nätkontakt.
    </p>
  );
}
