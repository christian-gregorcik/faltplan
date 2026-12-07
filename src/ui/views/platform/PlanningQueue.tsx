import { useMemo } from 'react';
import { capacityReport } from '../../../core/capacity';
import { todayISO } from '../../../core/dates';
import type { ID } from '../../../core/types';
import { pct } from './badges';
import { OWN_ORG_ID, type Platform } from './usePlatform';

export interface QueueRow {
  orgId: ID;
  name: string;
  techs: number;
  /** Andel av tiden som är bokad de närmaste fem arbetsdagarna. */
  utilization: number;
  idleNext: number;
  waiting: number;
  newJobs: number;
  /** Hur mycket firman behöver en planerare nu. Högst först. */
  need: number;
}

/** Firmorna som köper planeringen som tjänst, med det som behöver göras hos var och en. */
export function planningQueue(platform: Platform, now = new Date()): QueueRow[] {
  const today = todayISO(now);
  const dayAgo = new Date(now.getTime() - 86400000).toISOString();
  const rows: QueueRow[] = [];
  for (const org of platform.orgs) {
    if (org.id === OWN_ORG_ID || org.state.settings.service !== 'planering') continue;
    const report = capacityReport(org.state, today, 5, 0);
    const newJobs = org.state.jobs.filter(
      (j) => j.createdAt >= dayAgo && (j.status === 'ny' || j.status === 'planerad'),
    ).length;
    const utilization = report.total.utilization;
    rows.push({
      orgId: org.id,
      name: org.name,
      techs: report.techs.length,
      utilization,
      idleNext: report.idleNext.length,
      waiting: report.waiting.length,
      newJobs,
      // Jobb utan plats väger tyngst: kunden väntar. Sedan tekniker som står still.
      need: report.waiting.length * 5 + report.idleNext.length * 3 + newJobs + (utilization < 0.5 ? 5 : 0),
    });
  }
  return rows.sort((a, b) => b.need - a.need || a.name.localeCompare(b.name));
}

/**
 * Planeringstjänstens arbetslista: firmorna där leverantörens planerare lägger schemat,
 * med de som behöver dem mest överst.
 */
export function PlanningQueue({ platform, onPlan }: { platform: Platform; onPlan: (orgId: ID) => void }) {
  const rows = useMemo(() => planningQueue(platform), [platform]);
  return (
    <div className="stack">
      <div className="section-title">
        <h1>Planering</h1>
        <span className="small muted">
          {rows.length} firmor där ni lägger schemat. Överst de som behöver er mest just nu.
        </span>
      </div>
      {!platform.report ? (
        <div className="empty card">Hämtar … {platform.progress || ''}</div>
      ) : rows.length === 0 ? (
        <div className="empty card">
          Ingen firma köper planeringen som tjänst än. Firman väljer det under Inställningar → Support.
        </div>
      ) : (
        <>
          <table className="table hide-mobile">
            <thead>
              <tr>
                <th>Firma</th>
                <th className="num">Tekniker</th>
                <th className="num">Beläggning 5 dagar</th>
                <th className="num">Utan jobb nästa dag</th>
                <th className="num">Väntar på plats</th>
                <th className="num">Nya senaste dygnet</th>
                <th aria-label="Planera" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.orgId} onClick={() => onPlan(r.orgId)}>
                  <td>
                    <b>{r.name}</b>
                  </td>
                  <td className="num">{r.techs}</td>
                  <td className={`num ${r.utilization < 0.5 ? 'text-warn' : ''}`}>{pct(r.utilization)}</td>
                  <td className={`num ${r.idleNext ? 'text-warn' : ''}`}>{r.idleNext || '–'}</td>
                  <td className={`num ${r.waiting ? 'text-error' : ''}`}>{r.waiting || '–'}</td>
                  <td className="num">{r.newJobs || '–'}</td>
                  <td>
                    <button
                      className="btn small primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlan(r.orgId);
                      }}
                    >
                      Planera
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="stack tight only-mobile">
            {rows.map((r) => (
              <button key={r.orgId} className="stop" onClick={() => onPlan(r.orgId)}>
                <span className="bar" style={{ background: 'transparent' }} />
                <span className="stack tight min-w-0">
                  <b className="ellipsis">{r.name}</b>
                  <span className="small muted">
                    Beläggning {pct(r.utilization)}
                    {r.waiting ? ` · ${r.waiting} väntar på plats` : ''}
                    {r.idleNext ? ` · ${r.idleNext} utan jobb nästa dag` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <p className="small muted">
            Väntar på plats: jobb som inte får plats i schemat. Utan jobb nästa dag: tekniker som jobbar men
            saknar jobb. Allt ni ändrar loggas hos firman och går att ångra.
          </p>
        </>
      )}
    </div>
  );
}
