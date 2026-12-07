import { useCallback, useEffect, useRef, useState } from 'react';
import { addDays, fmtDuration, holidayName, todayISO, weekday } from '../core/dates';
import type { PlanResult } from '../core/scheduler';
import { prefGet, prefSet } from '../data/repo';
import { Board } from './views/board/Board';
import { Toast } from './components/Toast';
import { JobSheet } from './views/JobSheet';
import { JobsList } from './views/JobsList';
import { MapView } from './views/MapView';
import { MyDay } from './views/MyDay';
import { NewJob } from './views/NewJob';
import { Schedule } from './views/Schedule';
import { SettingsView } from './views/settings/SettingsView';
import { useStore } from './store';
import { ConnectionBar, NetButton } from './components/ConnectionBar';
import { NoticeBar } from './components/NoticeBar';
import { HelpSheet } from './views/HelpSheet';
import { PlatformView, type PlatformTab } from './views/platform/PlatformView';
import { signOut, type Access } from '../data/auth';
import { hasGoogleCallback } from './lib/googleCallback';
import { useSyncStatus } from './hooks';
import { sampleState } from '../core/jobs';
import type { Store } from './store';

type Mode = 'enkel' | 'pro' | 'plattform';
type Tab = 'nytt' | 'schema' | 'dag' | 'tavla' | 'karta' | 'jobb' | 'inst' | PlatformTab;

const TABS: Record<Mode, { id: Tab; label: string; ic: string }[]> = {
  enkel: [
    { id: 'nytt', label: 'Nytt jobb', ic: '＋' },
    { id: 'schema', label: 'Schema', ic: '📅' },
    { id: 'dag', label: 'Min dag', ic: '👷' },
  ],
  pro: [
    { id: 'tavla', label: 'Tavla', ic: '📊' },
    { id: 'karta', label: 'Karta', ic: '🗺️' },
    { id: 'jobb', label: 'Jobb', ic: '📋' },
    { id: 'nytt', label: 'Nytt', ic: '＋' },
    { id: 'dag', label: 'Min dag', ic: '👷' },
    { id: 'inst', label: 'Inställningar', ic: '⚙️' },
  ],
  // För den som driver tjänsten och har många kundfirmor.
  plattform: [
    { id: 'rapport', label: 'Morgonrapport', ic: '☀️' },
    { id: 'planering', label: 'Planering', ic: '🗓️' },
    { id: 'firmor', label: 'Firmor', ic: '🏢' },
    { id: 'arenden', label: 'Ärenden', ic: '🛟' },
    { id: 'fel', label: 'Felloggen', ic: '⚠️' },
    { id: 'pinst', label: 'Inställningar', ic: '⚙️' },
  ],
};

const DEFAULT_TAB: Record<Mode, Tab> = { enkel: 'schema', pro: 'tavla', plattform: 'rapport' };
const MODES: { id: Mode; label: string }[] = [
  { id: 'enkel', label: 'Enkel' },
  { id: 'pro', label: 'Pro' },
  { id: 'plattform', label: 'Plattform' },
];

function planSummary(plan: PlanResult, horizonDays: number): string {
  const unplanned = plan.unplanned.length;
  return [
    `${plan.stats.planned} jobb planerade`,
    `${fmtDuration(plan.stats.travel)} körning de närmaste ${horizonDays} dagarna`,
    unplanned ? `${unplanned} får inte plats` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Lägena den inloggade får se. Demon visar allt. Med inloggning styr rollen: teknikern ser sin
 * dag, planerare och administratörer ser Enkel och Pro, och leverantören ser Plattform.
 * Databasen bestämmer ändå vad som får ändras. Det här är bara vad appen visar.
 */
function modesFor(access: Access | null): Mode[] {
  if (!access) return ['enkel', 'pro', 'plattform'];
  const modes: Mode[] = [];
  if (access.role === 'tekniker') modes.push('enkel');
  else if (access.role) modes.push('enkel', 'pro');
  if (access.platformAdmin) modes.push('plattform');
  return modes;
}

function tabsFor(mode: Mode, access: Access | null) {
  return access?.role === 'tekniker' && mode === 'enkel'
    ? TABS.enkel.filter((t) => t.id === 'dag')
    : TABS[mode];
}

function validTab(mode: Mode, saved: string | null, access: Access | null): Tab {
  const tabs = tabsFor(mode, access);
  const t = tabs.find((x) => x.id === saved);
  return t ? t.id : tabs.some((x) => x.id === DEFAULT_TAB[mode]) ? DEFAULT_TAB[mode] : tabs[0].id;
}

function firstWorkday() {
  let d = todayISO();
  for (let i = 0; i < 7 && (weekday(d) > 5 || holidayName(d)); i++) d = addDays(d, 1);
  return d;
}

export function App({ access }: { access: Access | null }) {
  const { store, loadError } = useStore();
  const allowed = modesFor(access);
  // Tillbaka från Google efter att ha kopplat kalendern: öppna inställningarna direkt.
  const fromGoogle = hasGoogleCallback() && allowed.includes('pro');
  const [mode, setModeRaw] = useState<Mode>(() => {
    if (fromGoogle) return 'pro';
    const saved = MODES.find((m) => m.id === prefGet('mode'))?.id;
    return saved && allowed.includes(saved) ? saved : allowed[0];
  });
  const [tab, setTabRaw] = useState<Tab>(() =>
    fromGoogle ? 'inst' : validTab(mode, prefGet(`tab:${mode}`), access),
  );
  const technician = access?.role === 'tekniker';
  const [date, setDate] = useState(firstWorkday);
  const [open, setOpen] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** Hjälpen är öppen, eventuellt för ett visst jobb. */
  const [help, setHelp] = useState<{ jobId?: string } | null>(null);

  const setMode = (m: Mode) => {
    setModeRaw(m);
    prefSet('mode', m);
    setTabRaw(validTab(m, prefGet(`tab:${m}`), access));
  };
  /** Byter läge och flik på en gång, till exempel från en knapp som leder till inställningarna. */
  const goTo = (m: Mode, t: Tab) => {
    setModeRaw(m);
    prefSet('mode', m);
    setTabRaw(t);
    prefSet(`tab:${m}`, t);
    window.scrollTo({ top: 0 });
  };
  const setTab = (t: Tab) => {
    setTabRaw(t);
    prefSet(`tab:${mode}`, t);
    window.scrollTo({ top: 0 });
  };

  // Notis efter varje planering som användaren har bett om.
  const shownSeq = useRef(0);
  useEffect(() => {
    if (!store?.lastPlan || store.planSeq === shownSeq.current) return;
    shownSeq.current = store.planSeq;
    setToast(planSummary(store.lastPlan, store.state.settings.horizonDays));
  }, [store]);
  const closeToast = useCallback(() => setToast(null), []);
  const closeSheet = useCallback(() => setOpen(null), []);
  const closeHelp = useCallback(() => setHelp(null), []);

  if (loadError)
    return (
      <div className="empty stack">
        <p>{loadError}</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Försök igen
        </button>
      </div>
    );
  if (!store) return <div className="empty">Laddar …</div>;
  const { state } = store;
  const pro = mode === 'pro';
  const tabs = tabsFor(mode, access);
  const unplanned = state.jobs.filter((j) => j.status === 'ny' && !j.assignment).length;

  return (
    <div className="app">
      <header className="top">
        <div className="row between">
          <div className="brand grow">
            <b>
              Fält<i>plan</i>
            </b>
            <span className="hide-mobile">
              {mode === 'plattform' ? 'Plattform' : state.settings.companyName}
            </span>
          </div>
          <div className="row">
            <NetButton repo={store.backend.repo} />
            {mode !== 'plattform' && (
              <button className="btn small" onClick={() => setHelp({})}>
                🛟 <span className="hide-mobile">Hjälp</span>
              </button>
            )}
            {mode !== 'plattform' && !technician && (
              <button
                className="btn small primary hide-mobile"
                disabled={store.planning}
                aria-busy={store.planning}
                onClick={() => store.replan()}
              >
                {store.planning ? 'Planerar …' : 'Planera automatiskt'}
              </button>
            )}
            {allowed.length > 1 && (
              <div className="mode" role="group" aria-label="Läge">
                {MODES.filter((m) => allowed.includes(m.id)).map((m) => (
                  <button key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
                    {m.label}
                  </button>
                ))}
              </div>
            )}
            {access && <SignOutButton store={store} email={access.email} />}
          </div>
        </div>
        <nav className="tabs" aria-label="Huvudmeny">
          {tabs.map((t) => (
            <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              {t.label}
              {t.id === (pro ? 'tavla' : 'schema') && unplanned > 0 ? (
                <span className="chip warn" style={{ marginLeft: 6 }}>
                  {unplanned}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
      </header>

      <main className="main">
        <ConnectionBar repo={store.backend.repo} />
        {mode !== 'plattform' && <NoticeBar backend={store.backend} />}
        {mode !== 'plattform' && !technician && !store.state.techs.some((t) => t.active) && (
          <SetupBar
            onTechs={allowed.includes('pro') ? () => goTo('pro', 'inst') : undefined}
            onDemo={() => store.reset(sampleState(store.state))}
            inactive={store.state.techs.length > 0}
          />
        )}
        {store.error && (
          <div className="panel small border-error" style={{ marginBottom: 12 }}>
            Kunde inte spara: {store.error}
          </div>
        )}
        {tab === 'nytt' && <NewJob store={store} pro={pro} onOpen={setOpen} />}
        {tab === 'schema' && <Schedule store={store} date={date} setDate={setDate} onOpen={setOpen} />}
        {tab === 'dag' && (
          <MyDay
            store={store}
            date={date}
            setDate={setDate}
            onHelp={(jobId) => setHelp({ jobId })}
            lockedTechId={technician ? (access.techId ?? '') : undefined}
          />
        )}
        {tab === 'tavla' && <Board store={store} date={date} setDate={setDate} onOpen={setOpen} />}
        {tab === 'karta' && <MapView store={store} date={date} setDate={setDate} onOpen={setOpen} />}
        {tab === 'jobb' && <JobsList store={store} onOpen={setOpen} />}
        {tab === 'inst' && <SettingsView store={store} access={access} />}
        {mode === 'plattform' && <PlatformView store={store} tab={tab as PlatformTab} />}
      </main>

      <nav className="bottom" aria-label="Huvudmeny">
        {tabs.map((t) => (
          <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
            <span className="ic" aria-hidden>
              {t.ic}
            </span>
            {t.label}
          </button>
        ))}
      </nav>

      {open && <JobSheet key={open} store={store} id={open} pro={pro} onClose={closeSheet} />}
      {help && <HelpSheet store={store} jobId={help.jobId} onClose={closeHelp} />}
      {toast && <Toast onClose={closeToast}>{toast}</Toast>}
    </div>
  );
}

/**
 * Utloggning tömmer enheten. Finns det ändringar som inte har nått servern frågar knappen först,
 * eftersom de annars försvinner.
 */
function SignOutButton({ store, email }: { store: Store; email: string }) {
  const status = useSyncStatus(store.backend.repo);
  const [confirm, setConfirm] = useState(false);
  const unsent = status.pending;
  return (
    <button
      className={`btn small ${confirm ? 'danger' : 'ghost'}`}
      title={`Inloggad som ${email}`}
      onClick={() => (unsent && !confirm ? setConfirm(true) : void signOut())}
      onBlur={() => setConfirm(false)}
    >
      {confirm ? `${unsent} ändringar är inte skickade. Logga ut ändå?` : 'Logga ut'}
    </button>
  );
}

/**
 * Visas när firman inte har några aktiva tekniker, till exempel direkt efter att den skapats.
 * Utan tekniker kan inget jobb planeras, och det ska sägas innan någon lägger in ett jobb.
 */
function SetupBar({
  onTechs,
  onDemo,
  inactive,
}: {
  onTechs?: () => void;
  onDemo: () => void;
  /** Det finns tekniker, men ingen är aktiv. */
  inactive: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="netbar notice stack tight" role="status" style={{ marginBottom: 12 }}>
      <b>{inactive ? 'Ingen tekniker är aktiv' : 'Firman har inga tekniker än'}</b>
      <span className="small">
        Jobb kan läggas in, men de planeras först när det finns tekniker med rätt behörighet. Lägg in er
        personal, eller fyll firman med påhittade tekniker och jobb för att prova.
      </span>
      <div className="row wrap">
        {onTechs && (
          <button className="btn primary small" onClick={onTechs}>
            {inactive ? 'Visa teknikerna' : 'Lägg in tekniker'}
          </button>
        )}
        <button
          className="btn small"
          onClick={() => (confirm ? (onDemo(), setConfirm(false)) : setConfirm(true))}
        >
          {confirm ? 'Tryck igen: ersätt jobben med exempeldata' : 'Fyll med exempeldata'}
        </button>
      </div>
    </div>
  );
}
