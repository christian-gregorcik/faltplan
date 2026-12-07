import { officeOf } from '../../../core/scheduler/timing';
import { useEffect, useState } from 'react';
import { skillLabel } from '../../../core/catalog';
import { addDays, fmtDate, fmtTime, fmtWhen, todayISO } from '../../../core/dates';
import { CATEGORY_LABEL, nextWorkdays } from '../../../core/ops/checks';
import type { Category, Finding, OrgSummary } from '../../../core/ops/types';
import {
  ACCESS_LABEL,
  ACTIONS,
  suggestFor,
  type ActionId,
  type ActionParams,
  type ActionRecord,
} from '../../../core/support';
import type { AppState, ID } from '../../../core/types';
import { Seg } from '../../components/controls';
import { Sheet } from '../../components/Sheet';
import { ActionDialog } from './ActionDialog';
import { pct, SeverityChip, StatusDot } from './badges';
import { TicketCard } from './TicketsView';
import type { Platform } from './usePlatform';

type Tab = 'oversikt' | 'tekniker' | 'jobb' | 'arenden' | 'logg';

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/**
 * En firma, sedd från supporten: läget, teknikerna, de närmaste dagarnas jobb, ärenden och allt
 * supporten har gjort. Varje fynd har färdiga åtgärder när det går att rätta i planeringen.
 */
export function OrgPage({
  platform,
  org,
  onClose,
  onToast,
  onPlan,
}: {
  platform: Platform;
  org: OrgSummary;
  onClose: () => void;
  onToast: (text: string) => void;
  /** Öppnar planerarens arbetsyta för firman. Bara för firmor som köper planeringen. */
  onPlan: (orgId: ID) => void;
}) {
  const [tab, setTab] = useState<Tab>('oversikt');
  const [dialog, setDialog] = useState<{ action: ActionId; params: ActionParams } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const state = platform.stateOf(org.orgId);
  const access = platform.access(org.orgId);
  const tickets = platform.support.tickets.filter((t) => t.orgId === org.orgId);
  const actions = platform.support.actions.filter((a) => a.orgId === org.orgId);
  const openTickets = tickets.filter((t) => t.status !== 'klar').length;
  const { loadOrg } = platform;

  // I drift hämtas firmans data när sidan öppnas, om firman har gett tillgång.
  useEffect(() => {
    if (!state)
      loadOrg(org.orgId).catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [state, loadOrg, org.orgId]);

  const contact = state?.settings.contactName;
  const phone = state?.settings.contactPhone;
  const area = state ? serviceSummary(state) : null;

  return (
    <Sheet onClose={onClose} label={org.orgName}>
      <div className="sheet-head">
        <StatusDot status={org.status} />
        <div className="grow">
          <h2>{org.orgName}</h2>
          <div className="small muted">
            {org.findings.filter((f) => f.severity === 'kritisk').length} kritiska ·{' '}
            {org.findings.filter((f) => f.severity === 'varning').length} varningar
          </div>
        </div>
        <button className="btn iconbtn ghost" onClick={onClose} aria-label="Stäng">
          ✕
        </button>
      </div>

      <div className="panel stack tight">
        <div className="row between wrap">
          <span className="small">
            {contact ? <b>{contact}</b> : 'Ingen kontaktperson inlagd'}
            {phone ? ` · ${phone}` : ''}
          </span>
          {phone && (
            <a className="btn small" href={telHref(phone)}>
              📞 Ring
            </a>
          )}
        </div>
        {area && <span className="small muted">{area}</span>}
        {state?.settings.service === 'planering' && (
          <div className="panel row wrap between">
            <span className="small">
              <b>Ni planerar åt firman.</b> Lägg in bokningar, flytta jobb och fyll luckor i deras schema.
            </span>
            <button className="btn small primary" onClick={() => onPlan(org.orgId)}>
              Öppna planeringen
            </button>
          </div>
        )}
        <span className="small">
          {access.has ? (
            <span className="chip ok">
              {access.grant ? `Tillgång till ${fmtWhen(access.grant.until)}` : 'Firman tillåter alltid'}
            </span>
          ) : (
            <span className="chip">Ingen tillgång</span>
          )}{' '}
          <span className="muted">Firmans val: {ACCESS_LABEL[access.policy].toLowerCase()}.</span>
        </span>
        {!platform.online && (
          <span className="small text-warn">Offline: du ser senaste läget, åtgärder kräver nät.</span>
        )}
      </div>

      <div className="seg-scroll">
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            { v: 'oversikt', label: 'Översikt' },
            { v: 'tekniker', label: 'Tekniker' },
            { v: 'jobb', label: 'Jobb' },
            { v: 'arenden', label: openTickets ? `Ärenden (${openTickets})` : 'Ärenden' },
            { v: 'logg', label: 'Logg' },
          ]}
        />
      </div>

      {tab === 'oversikt' && (
        <Overview
          platform={platform}
          org={org}
          state={state}
          onAction={(action, params) => setDialog({ action, params })}
          onToast={onToast}
        />
      )}
      {tab !== 'oversikt' && tab !== 'arenden' && tab !== 'logg' && !access.has && (
        <div className="panel small">
          Firman har inte gett supporten tillgång till planeringen just nu. Ring {contact ?? 'firman'} eller
          be dem trycka på Hjälp i appen, så öppnas tillgången.
        </div>
      )}
      {tab !== 'oversikt' && tab !== 'arenden' && tab !== 'logg' && access.has && !state && (
        <div className="panel small">
          {loadError ? `Kunde inte hämta firmans data: ${loadError}` : 'Hämtar …'}
        </div>
      )}
      {tab === 'tekniker' && access.has && state && <Techs state={state} />}
      {tab === 'jobb' && access.has && state && (
        <Jobs state={state} onAction={(action, params) => setDialog({ action, params })} />
      )}
      {tab === 'arenden' &&
        (tickets.length ? (
          tickets.map((t) => <TicketCard key={t.id} platform={platform} ticket={t} />)
        ) : (
          <div className="panel small muted">Inga ärenden från firman.</div>
        ))}
      {tab === 'logg' && <Log platform={platform} actions={actions} onToast={onToast} />}

      {dialog && state && (
        <ActionDialog
          platform={platform}
          orgId={org.orgId}
          initial={dialog}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            onToast(text);
          }}
        />
      )}
    </Sheet>
  );
}

function Overview({
  platform,
  org,
  state,
  onAction,
  onToast,
}: {
  platform: Platform;
  org: OrgSummary;
  state: AppState | undefined;
  onAction: (action: ActionId, params: ActionParams) => void;
  onToast: (text: string) => void;
}) {
  const [note, setNote] = useState('');
  const m = org.metrics;
  const access = platform.access(org.orgId);
  const canAct = !!state && access.has && platform.online;
  const categories = [...new Set(org.findings.map((f) => f.category))] as Category[];
  const metrics: [string, string][] = [
    ['Tekniker', `${m.activeTechs} aktiva av ${m.techs}`],
    ['Jobb kommande 5 dagar', String(m.jobsNext5Days)],
    ['Ej planerade', String(m.unplanned)],
    ['Beläggning', pct(m.utilization)],
    ['Andel körning', pct(m.travelShare)],
    ['Dagar med övertid', String(m.overtimeDays)],
    ['Fel senaste dygnet', String(m.errors24h)],
    ['Komplett egenkontroll', pct(m.checklistRate)],
    ['Planeringens tid', m.planMs == null ? '–' : `${m.planMs} ms`],
    [
      'Senast aktiv',
      m.daysSinceActive == null ? '–' : m.daysSinceActive === 0 ? 'idag' : `${m.daysSinceActive} dagar sedan`,
    ],
  ];

  const sendNote = async () => {
    await platform.backend.support.sendNotice(org.orgId, note.trim());
    setNote('');
    onToast('Meddelandet syns överst i firmans app tills någon trycker Uppfattat.');
  };

  return (
    <div className="stack">
      <div className="row wrap">
        <button className="btn small" disabled={!canAct} onClick={() => onAction('replan', {})}>
          Ny åtgärd
        </button>
        {!canAct && (
          <span className="small muted">
            {!platform.online
              ? 'Kräver nät.'
              : !access.has
                ? 'Kräver att firman ger tillgång.'
                : 'Hämtar data …'}
          </span>
        )}
      </div>

      {org.findings.length === 0 && <div className="panel">Inga fynd. Allt ser bra ut.</div>}
      {categories.map((c) => (
        <section key={c} className="stack tight">
          <h3>{CATEGORY_LABEL[c]}</h3>
          {org.findings
            .filter((f) => f.category === c)
            .map((f) => (
              <FindingCard key={f.code} f={f} state={state} canAct={canAct} onAction={onAction} />
            ))}
        </section>
      ))}

      <section className="card stack tight">
        <h3>Meddelande till firman</h3>
        <span className="small muted">
          Visas överst i firmans app. Bra när något inte går att rätta härifrån.
        </span>
        <textarea
          className="input"
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          aria-label="Meddelande till firman"
        />
        <button
          className="btn small"
          disabled={note.trim().length < 3 || !platform.online}
          onClick={() => void sendNote()}
        >
          Skicka
        </button>
      </section>

      <table className="table">
        <tbody>
          {metrics.map(([label, value]) => (
            <tr key={label} style={{ cursor: 'default' }}>
              <td className="muted">{label}</td>
              <td className="num">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FindingCard({
  f,
  state,
  canAct,
  onAction,
}: {
  f: Finding;
  state: AppState | undefined;
  canAct: boolean;
  onAction: (action: ActionId, params: ActionParams) => void;
}) {
  const suggestions = state ? suggestFor(f, state, todayISO()) : [];
  const refOf = (id?: ID) => (id ? state?.jobs.find((j) => j.id === id)?.ref : undefined);
  return (
    <div className="card stack tight">
      <span className="row wrap">
        <SeverityChip severity={f.severity} />
        <b>{f.title}</b>
      </span>
      <span className="small">{f.detail}</span>
      <span className="small muted">Åtgärd: {f.action}</span>
      {suggestions.length > 0 && (
        <div className="row wrap">
          {suggestions.map((s, i) => (
            <button
              key={`${s.action}${i}`}
              className={`btn small ${i === 0 ? 'primary' : ''}`}
              disabled={!canAct}
              onClick={() => onAction(s.action, s.params)}
            >
              {ACTIONS[s.action].label}
              {refOf(s.params.jobId) ? ` (${refOf(s.params.jobId)})` : ''}
              {s.params.jobIds?.length ? ` (${s.params.jobIds.map(refOf).join(', ')})` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Techs({ state }: { state: AppState }) {
  const today = todayISO();
  const soon = addDays(today, 30);
  const in14 = addDays(today, 14);
  return (
    <div className="stack tight">
      {state.techs.map((t) => {
        const away = t.absences.filter((d) => d >= today && d <= in14);
        return (
          <div key={t.id} className="card stack tight">
            <div className="row between wrap">
              <span className="row">
                <span className="dot" style={{ background: t.color }} />
                <b>{t.name}</b>
                {!t.active && <span className="chip">Inaktiv</span>}
              </span>
              {t.phone && (
                <a className="btn small ghost" href={telHref(t.phone)}>
                  📞 {t.phone}
                </a>
              )}
            </div>
            <div className="row wrap">
              {t.skills.map((s) => {
                const exp = t.skillExpiry?.[s];
                const cls = exp && exp < today ? 'red' : exp && exp <= soon ? 'warn' : '';
                return (
                  <span key={s} className={`chip ${cls}`}>
                    {skillLabel(s)}
                    {exp ? ` till ${fmtDate(exp)}` : ''}
                  </span>
                );
              })}
            </div>
            <span className="small muted">
              {fmtTime(t.workStart)}–{fmtTime(t.workEnd)}
              {away.length ? ` · borta ${away.map((d) => fmtDate(d)).join(', ')}` : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Jobs({
  state,
  onAction,
}: {
  state: AppState;
  onAction: (action: ActionId, params: ActionParams) => void;
}) {
  const today = todayISO();
  const days = nextWorkdays(today, 5);
  const names = new Map(state.techs.map((t) => [t.id, t.name]));
  const types = new Map(state.jobTypes.map((t) => [t.id, t]));
  const unplanned = state.jobs.filter((j) => j.status === 'ny' && !j.assignment);
  return (
    <div className="stack">
      <span className="small muted">
        Supporten ser jobbnummer, typ, tid, tekniker och ort. Kundens namn och telefon visas inte här.
      </span>
      {days.map((d) => {
        const visits = state.jobs
          .filter((j) => j.status !== 'avbokad')
          .flatMap((j) => (j.assignment?.visits ?? []).filter((v) => v.date === d).map((v) => ({ j, v })))
          .sort((a, b) => a.v.start - b.v.start);
        return (
          <section key={d} className="stack tight">
            <h3>{fmtDate(d, today)}</h3>
            {!visits.length && <span className="small muted">Inga jobb.</span>}
            {visits.map(({ j, v }) => (
              <div key={`${j.id}${v.part}`} className="row between wrap card" style={{ padding: '8px 12px' }}>
                <span className="small">
                  <b className="num">{fmtTime(v.start)}</b> {j.ref} · {types.get(j.typeId)?.short ?? j.typeId}{' '}
                  · {v.techIds.map((id) => names.get(id) ?? id).join(' och ')}
                  {j.address.place ? ` · ${j.address.place}` : ''}
                  {j.locked ? ' · 🔒' : ''}
                </span>
                <span className="row">
                  {j.locked && (
                    <button className="btn small ghost" onClick={() => onAction('unlock', { jobId: j.id })}>
                      Lås upp
                    </button>
                  )}
                  {!j.address.pos && (
                    <button
                      className="btn small ghost"
                      onClick={() => onAction('fix_address', { jobId: j.id })}
                    >
                      Rätta adress
                    </button>
                  )}
                </span>
              </div>
            ))}
          </section>
        );
      })}
      {unplanned.length > 0 && (
        <section className="stack tight">
          <h3>Får inte plats ({unplanned.length})</h3>
          {unplanned.map((j) => (
            <div key={j.id} className="small card" style={{ padding: '8px 12px' }}>
              <b>{j.ref}</b> · {types.get(j.typeId)?.short ?? j.typeId}:{' '}
              {j.unplannedReason ?? 'Inte planerad än.'}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Log({
  platform,
  actions,
  onToast,
}: {
  platform: Platform;
  actions: ActionRecord[];
  onToast: (text: string) => void;
}) {
  const undo = async (a: ActionRecord) => {
    const r = await platform.undo(a);
    if (!r.ok) onToast(r.reason);
    else
      onToast(
        r.changes.length ? `Ångrat, utom: ${r.changes.join('. ')}.` : `Ångrat: ${a.title.toLowerCase()}.`,
      );
  };
  if (!actions.length)
    return <div className="panel small muted">Supporten har inte gjort något hos firman.</div>;
  return (
    <div className="stack tight">
      {actions.map((a) => (
        <details key={a.id} className="card">
          <summary className="row between wrap" style={{ cursor: 'pointer' }}>
            <span>
              <b>{a.title}</b>
              <span className="small muted"> · {fmtWhen(a.at)}</span>
            </span>
            {a.undoneAt ? (
              <span className="chip">Ångrad {fmtWhen(a.undoneAt)}</span>
            ) : (
              <button
                className="btn small"
                disabled={!platform.online}
                onClick={(e) => {
                  e.preventDefault();
                  void undo(a);
                }}
              >
                Ångra
              </button>
            )}
          </summary>
          <ul className="small">
            {a.changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

/**
 * Var firman arbetar: orterna med flest öppna jobb och hur många som utgår från firmans adress.
 * Bara orter, aldrig kundens adress.
 */
function serviceSummary(state: AppState): string {
  const towns = new Map<string, number>();
  for (const j of state.jobs) {
    const place = j.address.place;
    if (place && j.status !== 'klar' && j.status !== 'avbokad') towns.set(place, (towns.get(place) ?? 0) + 1);
  }
  const top = [...towns]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([t]) => t);
  const active = state.techs.filter((t) => t.active);
  const parts = [top.length ? `Arbetar i ${top.join(', ')}` : 'Inga öppna jobb'];
  // Antal tekniker per kontor, t.ex. "5 utgår från Strängnäs, 4 från Eskilstuna".
  const perOffice = new Map<string, number>();
  for (const t of active) {
    const place = officeOf(t, state.settings)?.place;
    if (place) perOffice.set(place, (perOffice.get(place) ?? 0) + 1);
  }
  const offices = [...perOffice].sort((a, b) => b[1] - a[1]);
  if (offices.length)
    parts.push(offices.map(([p, n], i) => `${n} ${i ? 'från' : 'utgår från'} ${p}`).join(', '));
  return parts.join(' · ');
}
