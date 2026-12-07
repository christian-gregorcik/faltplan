import { useMemo, useState } from 'react';
import type { EventLevel } from '../../../core/ops/types';
import type { Platform } from './usePlatform';

const LEVEL: Record<EventLevel, { label: string; cls: string }> = {
  error: { label: 'Fel', cls: 'red' },
  warning: { label: 'Varning', cls: 'warn' },
  info: { label: 'Info', cls: '' },
};

const SHOWN = 200;

/** Alla loggade händelser, nyast först, med filter på firma, kod och nivå. */
export function ErrorLogView({ platform }: { platform: Platform }) {
  const [org, setOrg] = useState('');
  const [code, setCode] = useState('');
  const [level, setLevel] = useState<EventLevel | ''>('error');

  const all = platform.events;
  const orgs = useMemo(
    () =>
      [...new Map(all.map((e) => [e.orgId, e.orgName])).entries()].sort((a, b) =>
        a[1].localeCompare(b[1], 'sv'),
      ),
    [all],
  );
  const codes = [...new Set(all.map((e) => e.code))].sort();
  const list = all.filter(
    (e) => (!org || e.orgId === org) && (!code || e.code === code) && (!level || e.level === level),
  );

  return (
    <div className="stack">
      <div className="section-title">
        <h1>Felloggen</h1>
        <span className="small muted">
          {list.length} händelser{list.length > SHOWN ? `, visar de ${SHOWN} senaste` : ''}
        </span>
      </div>
      <div className="grid3">
        <select className="input" value={org} onChange={(e) => setOrg(e.target.value)} aria-label="Firma">
          <option value="">Alla firmor</option>
          {orgs.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select className="input" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Felkod">
          <option value="">Alla koder</option>
          {codes.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={level}
          onChange={(e) => setLevel(e.target.value as EventLevel | '')}
          aria-label="Nivå"
        >
          <option value="">Alla nivåer</option>
          <option value="error">Fel</option>
          <option value="warning">Varningar</option>
          <option value="info">Info</option>
        </select>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Tid</th>
            <th>Firma</th>
            <th>Nivå</th>
            <th>Kod</th>
            <th className="hide-mobile">Meddelande</th>
            <th className="hide-mobile">Version</th>
          </tr>
        </thead>
        <tbody>
          {list.slice(0, SHOWN).map((e, i) => (
            <tr key={`${e.orgId}${e.at}${i}`} style={{ cursor: 'default' }}>
              <td className="num small">
                {new Date(e.at).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}
              </td>
              <td className="small">{e.orgName}</td>
              <td>
                <span className={`chip ${LEVEL[e.level].cls}`}>{LEVEL[e.level].label}</span>
              </td>
              <td className="small">
                <code>{e.code}</code>
              </td>
              <td className="small hide-mobile">{e.message}</td>
              <td className="small hide-mobile num">{e.version ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!list.length && <div className="empty card">Inga händelser med de här filtren.</div>}
    </div>
  );
}
