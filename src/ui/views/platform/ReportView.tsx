import { useState } from 'react';
import { fmtDate, todayISO } from '../../../core/dates';
import { DEMO_ORG_COUNT } from '../../../core/ops/demoPlatform';
import { reportToMarkdown } from '../../../core/ops/report';
import type { MorningReport, OrgSummary } from '../../../core/ops/types';
import type { Ticket } from '../../../core/support';
import { download } from '../../lib/files';
import { pct, SeverityChip, StatusDot } from './badges';
import type { Platform } from './usePlatform';

export function ReportView({ platform, onOpenOrg }: { platform: Platform; onOpenOrg: (id: string) => void }) {
  const { report } = platform;
  const [copied, setCopied] = useState<'' | 'ok' | 'fel'>('');

  if (!report) {
    return (
      <div className="empty card">
        {platform.backend.kind === 'demo'
          ? `Skapar demofirmor och kör kontrollerna … ${platform.progress} av ${DEMO_ORG_COUNT}`
          : 'Ingen morgonrapport än. Den skapas varje morgon kl 05:30.'}
      </div>
    );
  }
  const openTickets = platform.support.tickets.filter((x) => x.status !== 'klar').length;

  const t = report.totals;
  const markdown = () => reportToMarkdown(report);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown());
      setCopied('ok');
    } catch {
      // Urklipp kan vara blockerat, t.ex. i en inbäddad vy. Säg det i stället för att inget händer.
      setCopied('fel');
    }
    window.setTimeout(() => setCopied(''), 2500);
  };

  return (
    <div className="stack">
      <div className="section-title">
        <div>
          <h1>Morgonrapport</h1>
          <span className="small muted">
            {fmtDate(report.date, todayISO())} · körs varje morgon kl 05:30 · inga kunduppgifter, bara
            jobbnummer
          </span>
        </div>
        <div className="row wrap">
          <button className="btn small" onClick={copy}>
            {copied === 'ok'
              ? 'Kopierad'
              : copied === 'fel'
                ? 'Gick inte, ladda ner i stället'
                : 'Kopiera som text'}
          </button>
          <button
            className="btn small"
            onClick={() => download(`morgonrapport-${report.date}.md`, markdown(), 'text/markdown')}
          >
            Ladda ner
          </button>
        </div>
      </div>

      <div className="kpis">
        <div className="kpi">
          <small>Firmor</small>
          <b>{t.orgs}</b>
          <div className="row small gap-4">
            <StatusDot status="röd" /> {t.red} <StatusDot status="gul" /> {t.yellow}{' '}
            <StatusDot status="grön" /> {t.green}
          </div>
        </div>
        <div className="kpi">
          <small>Kritiska fynd</small>
          <b className={t.critical ? 'text-error' : ''}>{t.critical}</b>
        </div>
        <div className="kpi">
          <small>Varningar</small>
          <b>{t.warnings}</b>
        </div>
        <div className="kpi">
          <small>Öppna ärenden</small>
          <b className={openTickets ? 'text-warn' : ''}>{openTickets}</b>
        </div>
        <div className="kpi">
          <small>Fel senaste dygnet</small>
          <b>{t.errors24h}</b>
        </div>
        <div className="kpi">
          <small>Jobb kommande 5 dagar</small>
          <b>{t.jobsNext5Days}</b>
          <div className="small muted">{t.techs} tekniker</div>
        </div>
      </div>

      <section className="stack tight">
        <h2>Gör idag</h2>
        {report.top.length === 0 && <div className="panel">Inget som kräver åtgärd idag.</div>}
        {report.top.map((f, i) => (
          <div
            key={`${f.orgId}${f.code}`}
            className={`card stack tight ${f.severity === 'kritisk' ? 'border-error' : 'border-warn'}`}
          >
            <div className="row wrap between">
              <span className="row wrap">
                <b className="num">{i + 1}.</b>
                <SeverityChip severity={f.severity} />
                <button className="btn small ghost" onClick={() => onOpenOrg(f.orgId)}>
                  {f.orgName}
                </button>
              </span>
            </div>
            <b>{f.title}</b>
            <span className="small">{f.detail}</span>
            <span className="small muted">Åtgärd: {f.action}</span>
          </div>
        ))}
      </section>

      <ErrorTrend report={report} />

      <section className="stack tight">
        <h2>Alla firmor</h2>
        <OrgTable orgs={report.orgs} onOpenOrg={onOpenOrg} tickets={platform.support.tickets} />
      </section>
    </div>
  );
}

/** Fel per dag de senaste 14 dagarna, för alla firmor tillsammans. Staplar i HTML, så att texten aldrig skalas. */
function ErrorTrend({ report }: { report: MorningReport }) {
  const data = report.errorTrend;
  const max = Math.max(4, ...data.map((d) => d.count));
  return (
    <section className="card stack tight">
      <div className="row between wrap">
        <h3>Fel per dag, alla firmor</h3>
        <span className="small muted">senaste 14 dagarna, högst {max}</span>
      </div>
      <div
        className="trend"
        role="img"
        aria-label={`Fel per dag. Idag ${data[data.length - 1].count}, högst ${max}.`}
      >
        {data.map((d, i) => {
          const today = i === data.length - 1;
          return (
            <div key={d.date} className="trend-col" title={`${fmtDate(d.date)}: ${d.count} fel`}>
              <span className="trend-value">{d.count}</span>
              <span
                className={`trend-bar ${today ? 'today' : ''}`}
                style={{ height: `${(d.count / max) * 100}%` }}
              />
              <span className="trend-label">{today ? 'idag' : Number(d.date.slice(8))}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function OrgTable({
  orgs,
  onOpenOrg,
  tickets = [],
}: {
  orgs: OrgSummary[];
  onOpenOrg: (id: string) => void;
  tickets?: Ticket[];
}) {
  const open = new Map<string, number>();
  for (const t of tickets) if (t.status !== 'klar') open.set(t.orgId, (open.get(t.orgId) ?? 0) + 1);
  return (
    <>
      <table className="table hide-mobile">
        <thead>
          <tr>
            <th aria-label="Status" />
            <th>Firma</th>
            <th>Viktigast</th>
            <th>Ärenden</th>
            <th>Tekniker</th>
            <th>Beläggning</th>
            <th>Körning</th>
            <th>Fel 24 h</th>
            <th>Egenkontroll</th>
            <th>Senast aktiv</th>
          </tr>
        </thead>
        <tbody>
          {orgs.map((o) => {
            const m = o.metrics;
            const main = o.findings.find((f) => f.severity !== 'info');
            return (
              <tr
                key={o.orgId}
                tabIndex={0}
                aria-label={`Öppna ${o.orgName}`}
                onClick={() => onOpenOrg(o.orgId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenOrg(o.orgId);
                  }
                }}
              >
                <td>
                  <StatusDot status={o.status} />
                </td>
                <td>
                  <b>{o.orgName}</b>
                </td>
                <td className="small">
                  {main ? main.title : <span className="muted">Inget att anmärka</span>}
                </td>
                <td className="num">
                  {open.get(o.orgId) ? <span className="chip warn">{open.get(o.orgId)}</span> : '–'}
                </td>
                <td className="num">{m.activeTechs}</td>
                <td className="num">{pct(m.utilization)}</td>
                <td className="num">{pct(m.travelShare)}</td>
                <td className={`num ${m.errors24h >= 5 ? 'text-error' : ''}`}>{m.errors24h}</td>
                <td className={`num ${m.checklistRate != null && m.checklistRate < 0.9 ? 'text-warn' : ''}`}>
                  {pct(m.checklistRate)}
                </td>
                <td className="num">
                  {m.daysSinceActive == null
                    ? '–'
                    : m.daysSinceActive === 0
                      ? 'idag'
                      : `${m.daysSinceActive} d`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="stack tight only-mobile">
        {orgs.map((o) => {
          const main = o.findings.find((f) => f.severity !== 'info');
          return (
            <button key={o.orgId} className="stop" onClick={() => onOpenOrg(o.orgId)}>
              <span className="bar" style={{ background: 'transparent' }} />
              <span className="stack tight min-w-0">
                <span className="row">
                  <StatusDot status={o.status} />
                  <b className="ellipsis">{o.orgName}</b>
                </span>
                <span className="small muted">
                  {open.get(o.orgId) ? `${open.get(o.orgId)} öppna ärenden · ` : ''}
                  {main ? main.title : 'Inget att anmärka'} · beläggning {pct(o.metrics.utilization)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
