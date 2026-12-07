import { useState } from 'react';
import { SKILLS, skillLabel, TECH_COLORS } from '../../../core/catalog';
import { fmtTime, parseTime, todayISO } from '../../../core/dates';
import { geocodeOnline, precisionLabel, withPosition } from '../../../core/geo';
import { addressHint, useAddressLookup } from '../../lib/address';
import { uid } from '../../../core/jobs';
import type { Address, Technician } from '../../../core/types';
import { Field, Seg } from '../../components/controls';
import type { Store } from '../../store';

const DAYS = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'];

export function TechnicianSettings({ store }: { store: Store }) {
  const { state } = store;
  const add = () => {
    const t: Technician = {
      id: uid(),
      name: 'Ny tekniker',
      color: TECH_COLORS[state.techs.length % TECH_COLORS.length],
      skills: ['el'],
      // Ingen gissad hemadress: en annan persons adress skulle ge fel restider utan att synas.
      // Har firman ett kontor börjar den nya där tills hemadressen är ifylld.
      home: withPosition(''),
      fromBase: !!(state.settings.base ?? state.settings.offices?.length),
      workStart: 420,
      workEnd: 960,
      workDays: [1, 2, 3, 4, 5],
      absences: [],
      active: true,
    };
    store.update((s) => ({ ...s, techs: [...s.techs, t] }), { replan: true });
  };
  const base = state.settings.base;
  const offices = state.settings.offices ?? [];
  const saveBase = (a: Address | undefined) =>
    store.update((s) => ({ ...s, settings: { ...s.settings, base: a } }), { replan: true });
  const saveOffice = (id: string, a: Address | undefined) =>
    store.update(
      (s) => {
        const list = s.settings.offices ?? [];
        // Ett kontor som töms tas bort. Dess tekniker utgår då från huvudkontoret.
        const next = a
          ? list.some((o) => o.id === id)
            ? list.map((o) => (o.id === id ? { ...o, address: a } : o))
            : [...list, { id, address: a }]
          : list.filter((o) => o.id !== id);
        return {
          ...s,
          settings: { ...s.settings, offices: next },
          techs: a ? s.techs : s.techs.map((t) => (t.officeId === id ? { ...t, officeId: undefined } : t)),
        };
      },
      { replan: true },
    );
  const [newOffice, setNewOffice] = useState<string | null>(null);
  const choices = officeChoices(base, offices);
  // Med många tekniker blir sidan lång. Korten fälls ihop och öppnas ett i taget.
  const compact = state.techs.length > 6;
  return (
    <div className="stack">
      <div className="card stack">
        <h3>Kontor och lager</h3>
        <span className="small muted">
          Tekniker som hämtar bil och material på ett kontor börjar och slutar dagen där. Har firman flera
          kontor väljer planeraren den som har rätt behörighet och kortast väg, och tar någon från ett annat
          kontor när den närmaste är fullbokad och jobbet inte kan vänta.
        </span>
        <AddressField
          label="Huvudkontor eller lager"
          hint="Lämna tomt om alla åker hemifrån."
          value={base}
          optional
          onSave={saveBase}
        />
        {offices.map((o, i) => (
          <AddressField
            key={o.id}
            label={`Kontor ${i + 2}`}
            hint="Töm fältet och spara för att ta bort kontoret."
            value={o.address}
            optional
            onSave={(a) => saveOffice(o.id, a)}
          />
        ))}
        {newOffice ? (
          <AddressField
            key={newOffice}
            label={`Kontor ${offices.length + 2}`}
            value={undefined}
            onSave={(a) => {
              if (a) saveOffice(newOffice, a);
              setNewOffice(null);
            }}
          />
        ) : (
          base && (
            <div>
              <button className="btn small" onClick={() => setNewOffice(uid())}>
                + Lägg till kontor
              </button>
            </div>
          )
        )}
      </div>
      {state.techs.map((t) => (
        <TechnicianCard key={t.id} store={store} t={t} choices={choices} compact={compact} />
      ))}
      <button className="btn" onClick={add}>
        + Lägg till tekniker
      </button>
    </div>
  );
}

function TechnicianCard({
  store,
  t,
  choices,
  compact,
}: {
  store: Store;
  t: Technician;
  choices: OfficeChoice[];
  compact: boolean;
}) {
  const [abs, setAbs] = useState('');
  const [open, setOpen] = useState(!compact);
  const p = (patch: Partial<Technician>) => store.patchTech(t.id, patch, { replan: true });
  const fromBase = !!t.fromBase && choices.length > 0;
  // Teknikerns kontor: det valda, annars huvudkontoret.
  const current = fromBase ? (choices.find((c) => c.id === (t.officeId ?? 'main')) ?? choices[0]) : undefined;
  if (!open)
    return (
      <button
        className="card row wrap tech-summary"
        style={{ borderLeft: `4px solid ${t.color}`, opacity: t.active ? 1 : 0.6 }}
        aria-expanded={false}
        onClick={() => setOpen(true)}
      >
        <strong>{t.name}</strong>
        <span className="small muted grow">
          {t.skills.map(skillLabel).join(', ')} · {fmtTime(t.workStart)}–{fmtTime(t.workEnd)} · från{' '}
          {current ? current.label : 'hemmet'}
          {t.active ? '' : ' · inaktiv'}
        </span>
        <span className="small">Ändra ▾</span>
      </button>
    );
  return (
    <div className="card stack" style={{ borderLeft: `4px solid ${t.color}`, opacity: t.active ? 1 : 0.6 }}>
      <div className="row wrap">
        <input
          className="input grow"
          style={{ fontWeight: 600, maxWidth: 260 }}
          value={t.name}
          onChange={(e) => store.patchTech(t.id, { name: e.target.value })}
          aria-label="Namn"
        />
        <input
          type="color"
          value={t.color}
          onChange={(e) => store.patchTech(t.id, { color: e.target.value })}
          aria-label="Färg"
          style={{ width: 44, height: 44, border: 0, background: 'none' }}
        />
        <label className="row small">
          <input type="checkbox" checked={t.active} onChange={(e) => p({ active: e.target.checked })} /> Aktiv
        </label>
        {compact && (
          <button className="btn small ghost" aria-expanded onClick={() => setOpen(false)}>
            Fäll ihop ▴
          </button>
        )}
      </div>
      <div className="grid3">
        <Field label="Telefon">
          <input
            className="input"
            value={t.phone ?? ''}
            onChange={(e) => store.patchTech(t.id, { phone: e.target.value })}
          />
        </Field>
        <Field label="Börjar">
          <input
            className="input"
            type="time"
            value={fmtTime(t.workStart)}
            onChange={(e) => {
              const m = parseTime(e.target.value);
              if (m != null && m < t.workEnd) p({ workStart: m });
            }}
          />
        </Field>
        <Field label="Slutar">
          <input
            className="input"
            type="time"
            value={fmtTime(t.workEnd)}
            onChange={(e) => {
              const m = parseTime(e.target.value);
              if (m != null && m > t.workStart) p({ workEnd: m });
            }}
          />
        </Field>
      </div>
      <Field label="Startar och slutar dagen">
        {choices.length ? (
          choices.length > 2 ? (
            <select
              className="input"
              aria-label="Startar och slutar dagen"
              value={current ? current.id : 'hem'}
              onChange={(e) => p(officePatch(e.target.value))}
            >
              <option value="hem">Hemma</option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  Kontoret i {c.label}
                </option>
              ))}
            </select>
          ) : (
            <Seg
              label="Startar och slutar dagen"
              value={current ? current.id : 'hem'}
              options={[
                { v: 'hem', label: 'Hemma' },
                ...choices.map((c) => ({ v: c.id, label: choices.length > 1 ? c.label : 'Vid kontoret' })),
              ]}
              onChange={(v) => p(officePatch(v))}
            />
          )
        ) : (
          <span className="small muted">Hemma. Fyll i firmans kontor överst för att kunna välja det.</span>
        )}
      </Field>
      {!fromBase && !t.home.pos && (
        <p className="small text-warn m-0">
          Hemadressen saknas. Restiderna till och från teknikern blir uppskattningar tills den är ifylld.
        </p>
      )}
      <AddressField
        label="Hemadress"
        hint={fromBase ? 'Används om teknikern ändras till att åka hemifrån.' : undefined}
        value={t.home}
        onSave={(a) => a && store.patchTech(t.id, { home: a }, { replan: true })}
      />
      <Field label="Behörigheter">
        <div className="row wrap">
          {SKILLS.map((s) => (
            <label key={s.id} className="chip chip-toggle">
              <input
                type="checkbox"
                checked={t.skills.includes(s.id)}
                onChange={(e) =>
                  p({ skills: e.target.checked ? [...t.skills, s.id] : t.skills.filter((x) => x !== s.id) })
                }
              />{' '}
              {s.label}
            </label>
          ))}
        </div>
      </Field>
      <Field
        label="Behörigheter som går ut"
        hint="Sista giltighetsdag, till exempel för ett certifikat. Efter det planeras inga sådana jobb hos teknikern."
      >
        <div className="row wrap">
          {t.skills.map((skill) => (
            <label key={skill} className="row small">
              <span className="muted">{skillLabel(skill)}</span>
              <input
                className="input"
                type="date"
                style={{ maxWidth: 170 }}
                value={t.skillExpiry?.[skill] ?? ''}
                onChange={(e) => {
                  const expiry = { ...t.skillExpiry };
                  if (e.target.value) expiry[skill] = e.target.value;
                  else delete expiry[skill];
                  p({ skillExpiry: expiry });
                }}
              />
            </label>
          ))}
        </div>
      </Field>
      <Field
        label="Arbetsdagar"
        hint={
          t.workDays.length ? undefined : (
            <span className="text-warn">Ingen arbetsdag vald. Teknikern får inga jobb.</span>
          )
        }
      >
        <div className="row wrap">
          {DAYS.map((d, i) => (
            <label key={d} className="chip chip-toggle">
              <input
                type="checkbox"
                checked={t.workDays.includes(i + 1)}
                onChange={(e) =>
                  p({
                    workDays: e.target.checked
                      ? [...t.workDays, i + 1].sort()
                      : t.workDays.filter((x) => x !== i + 1),
                  })
                }
              />{' '}
              {d}
            </label>
          ))}
        </div>
      </Field>
      <Field label="Frånvaro (semester, sjuk, utbildning)">
        <div className="row wrap">
          {[...t.absences].sort().map((d) => (
            <span key={d} className="chip">
              {d}{' '}
              <button
                className="btn small ghost"
                style={{ minHeight: 20, padding: 0 }}
                aria-label={`Ta bort ${d}`}
                onClick={() => p({ absences: t.absences.filter((x) => x !== d) })}
              >
                ✕
              </button>
            </span>
          ))}
          <input
            className="input"
            type="date"
            style={{ maxWidth: 180 }}
            value={abs}
            min={todayISO()}
            onChange={(e) => setAbs(e.target.value)}
          />
          <button
            className="btn small"
            disabled={!abs}
            onClick={() => {
              p({ absences: [...new Set([...t.absences, abs])] });
              setAbs('');
            }}
          >
            Lägg till
          </button>
        </div>
      </Field>
    </div>
  );
}

/**
 * Adressfält som hittar positionen direkt på enheten och sedan, om det går, mer exakt via nätet.
 * Positionen visas under fältet, så att man ser om orten hittades.
 */
function AddressField({
  label,
  hint,
  value,
  optional,
  onSave,
}: {
  label: string;
  hint?: string;
  value: Address | undefined;
  optional?: boolean;
  onSave: (a: Address | undefined) => void;
}) {
  const saved = value?.text ?? '';
  const [text, setText] = useState(saved);
  const changed = text !== saved ? text : '';
  const lookup = useAddressLookup(changed);
  const status = addressHint(lookup);
  const where = !text.trim()
    ? hint
    : changed
      ? status?.text
      : value && value.precision !== 'saknas'
        ? `Position: ${value.place} (${precisionLabel(value.precision)}).`
        : 'Hittar inte adressen.';
  return (
    <Field label={label} hint={where && hint && text.trim() && !changed ? `${where} ${hint}` : where}>
      <div className="row">
        <input className="input grow" value={text} onChange={(e) => setText(e.target.value)} />
        <button
          className="btn small"
          disabled={text === saved || (!optional && !text.trim())}
          onClick={() => {
            if (!text.trim()) return onSave(undefined);
            if (lookup.online) return onSave({ ...lookup.online, text });
            onSave(withPosition(text));
            const ctrl = new AbortController();
            window.setTimeout(() => ctrl.abort(), 6000);
            geocodeOnline(text, ctrl.signal)
              .then((a) => a && onSave(a))
              .catch(() => undefined);
          }}
        >
          Spara
        </button>
      </div>
    </Field>
  );
}

interface OfficeChoice {
  /** 'main' för huvudkontoret, annars kontorets id. */
  id: string;
  label: string;
}

function officeChoices(
  base: Address | undefined,
  offices: { id: string; address: Address }[],
): OfficeChoice[] {
  const label = (a: Address) => a.place || a.text.split(',').pop()?.trim() || a.text;
  return [
    ...(base ? [{ id: 'main', label: label(base) }] : []),
    ...offices.map((o) => ({ id: o.id, label: label(o.address) })),
  ];
}

function officePatch(choice: string): Partial<Technician> {
  if (choice === 'hem') return { fromBase: false };
  return { fromBase: true, officeId: choice === 'main' ? undefined : choice };
}
