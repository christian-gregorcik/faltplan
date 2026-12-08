import { useState } from 'react';
import { addDays, fmtDate, fmtDuration, fmtTime, parseTime, todayISO } from '../../core/dates';
import { estimateMinutes, tasksFromType } from '../../core/estimate';
import { createJob } from '../../core/jobs';
import { jobTimesProblem } from '../../core/validate';
import type { Job, Priority, Technician } from '../../core/types';
import { validSkills } from '../../core/catalog';
import { TechDots } from '../components/Chips';
import { Field, Seg, Stepper } from '../components/controls';
import { AddressHint, nearPoints, refineAddress, useAddressLookup } from '../lib/address';
import type { Store } from '../store';

export function NewJob({ store, pro, onOpen }: { store: Store; pro: boolean; onOpen: (id: string) => void }) {
  const { state } = store;
  const [typeId, setTypeId] = useState<string>('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [priority, setPriority] = useState<Priority>(2);
  const [earliest, setEarliest] = useState('');
  const [deadline, setDeadline] = useState('');
  const [winFrom, setWinFrom] = useState('');
  const [winTo, setWinTo] = useState('');
  const [crew, setCrew] = useState<1 | 2 | 0>(0);
  const [partner, setPartner] = useState('');
  const [notes, setNotes] = useState('');
  const [manual, setManual] = useState('');
  const [preferred, setPreferred] = useState('');
  const [saved, setSaved] = useState<Job | null>(null);
  const [touched, setTouched] = useState(false);

  const type = state.jobTypes.find((t) => t.id === typeId);
  const unitTasks = type?.tasks.filter((t) => t.unit) ?? [];
  const lookup = useAddressLookup(address, nearPoints(state));
  const minutes = type
    ? estimateMinutes({ tasks: tasksFromType(type, qty), manualMinutes: manual ? Number(manual) : undefined })
    : 0;
  const realCrew = crew || type?.crew || 1;

  const win = (() => {
    const f = parseTime(winFrom);
    const t = parseTime(winTo);
    return f != null && t != null && t >= f ? { from: f, to: t } : undefined;
  })();

  const winError =
    (winFrom || winTo) && !win ? 'Ange både från- och till-tid, och till ska vara efter från.' : '';
  const timesError = jobTimesProblem(
    {
      earliest: earliest || undefined,
      deadline: deadline || undefined,
      window: win,
      manualMinutes: manual ? Number(manual) : undefined,
    },
    todayISO(),
    state.techs,
  );
  const dateError = /datum/.test(timesError) ? timesError : '';
  const valid = !!type && !!name.trim() && !!address.trim() && !timesError && !winError;

  function reset() {
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setQty({});
    setPriority(2);
    setEarliest('');
    setDeadline('');
    setWinFrom('');
    setWinTo('');
    setCrew(0);
    setNotes('');
    setManual('');
    setPreferred('');
    setTouched(false);
  }

  function save() {
    setTouched(true);
    if (!valid || !type) return;
    const { job, seq } = createJob(state, {
      typeId: type.id,
      customerName: name,
      phone,
      email,
      address,
      qty,
      priority,
      earliest: earliest || undefined,
      deadline: deadline || undefined,
      window: win,
      partner,
      notes,
      manualMinutes: manual ? Number(manual) : undefined,
      crew: realCrew as 1 | 2,
    });
    if (preferred) job.preferredTechId = preferred;
    // Läget som hittades på nätet medan adressen skrevs, så att planen räknar rätt direkt.
    if (lookup.online) job.address = { ...lookup.online, text: job.address.text };
    const partners =
      partner.trim() && !state.partners.includes(partner.trim())
        ? [...state.partners, partner.trim()]
        : state.partners;
    store.update((s) => ({ ...s, jobs: [...s.jobs, job], seq, partners }), {
      replan: state.settings.autoPlan,
      // Rutan "är sparat" visar var jobbet hamnade. Notisen om hela planen skulle bara förvirra här.
      quiet: true,
    });
    setSaved(job);
    if (job.address.precision !== 'exakt' && !lookup.online) refineAddress(store, job.id, job.address.text);
    reset();
  }

  const savedNow = saved ? store.state.jobs.find((j) => j.id === saved.id) : null;
  const first = savedNow?.assignment?.visits[0];

  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <div className="section-title">
        <h1>Nytt jobb</h1>
        <span className="muted small">Systemet räknar tid och lägger in jobbet i schemat.</span>
      </div>

      {savedNow && (
        <div className="card row wrap between" style={{ borderColor: first ? 'var(--ok)' : 'var(--warn)' }}>
          <div className="stack tight">
            <b>{savedNow.customer.name} är sparat.</b>
            {first ? (
              <span className="row wrap">
                <span>
                  {fmtDate(first.date, todayISO())} kl {fmtTime(first.start)}
                </span>
                <TechDots ids={first.techIds} techs={state.techs} />
                {savedNow.assignment!.visits.length > 1 && (
                  <span className="chip">{savedNow.assignment!.visits.length} dagar</span>
                )}
              </span>
            ) : state.settings.autoPlan ? (
              <span className="muted">{savedNow.unplannedReason ?? 'Inte planerat än.'}</span>
            ) : (
              <span className="muted">Tryck Planera när du vill lägga in det.</span>
            )}
          </div>
          <button className="btn small" onClick={() => onOpen(savedNow.id)}>
            Visa jobbet
          </button>
        </div>
      )}

      <div>
        <h3 style={{ marginBottom: 8 }}>1. Vad ska göras?</h3>
        <div className="tiles">
          {state.jobTypes.map((t) => (
            <button
              key={t.id}
              className="tile"
              aria-pressed={t.id === typeId}
              onClick={() => {
                setTypeId(t.id);
                setQty({});
                setCrew(0);
                // Önskad tekniker kanske inte kan den nya typen.
                setPreferred('');
              }}
            >
              <span className="ic" aria-hidden>
                {t.icon}
              </span>
              <b>{t.short}</b>
              <small>
                {fmtDuration(estimateMinutes({ tasks: tasksFromType(t) }))}
                {t.crew === 2 ? ' · 2 pers' : ''}
              </small>
            </button>
          ))}
        </div>
        {touched && !type && <p className="small text-error">Välj typ av jobb.</p>}
      </div>

      {type && unitTasks.length > 0 && (
        <div className="grid2">
          {unitTasks
            .filter((t, i, arr) => arr.findIndex((x) => x.unit === t.unit) === i)
            .map((t) => {
              const v = qty[t.id] ?? t.defaultQty ?? 1;
              const setAll = (n: number) => {
                const next = { ...qty };
                for (const x of unitTasks) if (x.unit === t.unit) next[x.id] = n;
                setQty(next);
              };
              return (
                <Field
                  key={t.id}
                  label={`Antal ${t.unit === 'panel' ? 'paneler' : t.unit === 'grupp' ? 'grupper' : t.unit === 'meter' ? 'meter kabel' : t.unit}`}
                >
                  <Stepper value={v} onChange={setAll} label={t.unit ?? ''} max={500} />
                </Field>
              );
            })}
        </div>
      )}

      <div className="stack">
        <h3>2. Kund och adress</h3>
        <div className="grid2">
          <Field label="Kundens namn">
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              placeholder="Anna Andersson"
              aria-invalid={touched && !name.trim()}
            />
          </Field>
          <Field label="Telefon">
            <input
              className="input"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="070-123 45 67"
            />
          </Field>
        </div>
        <Field label="Adress" hint={<AddressHint lookup={lookup} fallback="Gata, nummer och ort." />}>
          <input
            className="input"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Björkvägen 12, Täby"
            autoComplete="street-address"
            aria-invalid={touched && !address.trim()}
          />
        </Field>
        <Field label="Hur bråttom?">
          <Seg
            value={priority}
            onChange={setPriority}
            label="Prioritet"
            options={[
              { v: 1, label: 'Akut' },
              { v: 2, label: 'Normal' },
              { v: 3, label: 'Kan vänta' },
            ]}
          />
        </Field>
      </div>

      {pro ? (
        renderPro()
      ) : (
        <details className="more">
          <summary>Fler val (datum, tidsfönster, anteckning)</summary>
          {renderPro()}
        </details>
      )}

      {type && (
        <div className="estimate">
          <span className="muted">Beräknad tid på plats</span>
          <b>{fmtDuration(minutes)}</b>
          <span className="muted">{realCrew === 2 ? 'två tekniker' : 'en tekniker'}</span>
          {minutes > 450 && <span className="chip">Kan delas på flera dagar</span>}
        </div>
      )}

      <div className="row wrap">
        <button className="btn primary big" onClick={save} disabled={touched && !valid}>
          {state.settings.autoPlan ? 'Spara och planera' : 'Spara jobbet'}
        </button>
        {touched && !valid && (
          <span className="small text-error">{winError || timesError || 'Fyll i typ, namn och adress.'}</span>
        )}
      </div>
    </div>
  );

  function renderPro() {
    return (
      <div className="stack">
        <div className="grid2">
          <Field label="Tidigast (t.ex. när material kommer)">
            <input
              className="input"
              type="date"
              value={earliest}
              min={todayISO()}
              onChange={(e) => setEarliest(e.target.value)}
            />
          </Field>
          <Field
            label="Senast"
            hint={dateError ? <span className="text-error">{dateError}</span> : undefined}
          >
            <input
              className="input"
              type="date"
              value={deadline}
              min={todayISO()}
              max={addDays(todayISO(), 365)}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </Field>
        </div>
        <Field
          label="Kunden vill att vi kommer mellan"
          hint={
            winError || /Tidsfönstret/.test(timesError) ? (
              <span className="text-error">{winError || timesError}</span>
            ) : (
              'Lämna tomt om alla tider går bra.'
            )
          }
        >
          <div className="row">
            <input
              className="input"
              type="time"
              value={winFrom}
              onChange={(e) => setWinFrom(e.target.value)}
              aria-label="Från"
            />
            <span>–</span>
            <input
              className="input"
              type="time"
              value={winTo}
              onChange={(e) => setWinTo(e.target.value)}
              aria-label="Till"
            />
          </div>
        </Field>
        <div className="grid2">
          <Field label="Antal tekniker">
            <Seg
              value={realCrew}
              onChange={(v) => setCrew(v as 1 | 2)}
              options={[
                { v: 1, label: 'En' },
                { v: 2, label: 'Två' },
              ]}
              label="Antal tekniker"
            />
          </Field>
          <Field
            label="Egen tidsuppskattning (min)"
            hint={
              /Egen tid/.test(timesError) ? (
                <span className="text-error">{timesError}</span>
              ) : (
                'Ersätter den beräknade tiden.'
              )
            }
          >
            <input
              className="input"
              inputMode="numeric"
              value={manual}
              onChange={(e) => setManual(e.target.value.replace(/\D/g, ''))}
              placeholder={String(minutes || '')}
            />
          </Field>
        </div>
        <div className="grid2">
          <Field label="Partner / uppdragsgivare">
            <input
              className="input"
              list="partners"
              value={partner}
              onChange={(e) => setPartner(e.target.value)}
              placeholder="Egen försäljning"
            />
            <datalist id="partners">
              {state.partners.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </Field>
          <Field label="Önskad tekniker">
            <select className="input" value={preferred} onChange={(e) => setPreferred(e.target.value)}>
              <option value="">Spelar ingen roll</option>
              {state.techs
                .filter((t) => t.active)
                .map((t) => {
                  // Planeraren tar bara hänsyn till önskemålet om teknikern kan göra jobbet.
                  const able = !type || canDo(t, type.skills, realCrew);
                  return (
                    <option key={t.id} value={t.id} disabled={!able}>
                      {t.name}
                      {able ? '' : ' (saknar behörighet)'}
                    </option>
                  );
                })}
            </select>
          </Field>
        </div>
        <Field label="E-post">
          <input
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="kund@example.se"
          />
        </Field>
        <Field label="Anteckning till teknikern">
          <textarea
            className="input"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Portkod, hund, var nyckeln finns ..."
          />
        </Field>
      </div>
    );
  }
}

/**
 * Kan teknikern ta jobbet? Ensam: alla behörigheter. I ett lag på två räcker en av dem, eftersom
 * den andra kan ha resten.
 */
function canDo(t: Technician, skills: string[], crew: 1 | 2): boolean {
  const own = validSkills(t, todayISO());
  return crew === 1 ? skills.every((s) => own.includes(s)) : skills.some((s) => own.includes(s));
}
