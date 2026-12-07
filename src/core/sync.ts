// Synk mellan en enhet och servern, utan AI och utan gissningar.
//
// Datan delas upp i rader: inställningarna ('o'), tekniker ('t:id'), jobbtyper ('y:id') och jobb ('j:id').
// Enheten minns hur varje fält såg ut senast den var i synk med servern (basen, sparad som korta
// fingeravtryck). När nätet kommer tillbaka jämförs tre versioner per fält:
//
//   bara enheten har ändrat  → enhetens värde skickas
//   bara servern har ändrat  → serverns värde tas in
//   båda har ändrat          → en fast regel per fält avgör, och krocken visas för användaren
//
// Reglerna är enkla med flit. Det som teknikern har gjort på plats (status, egenkontroll, foton,
// logg) går aldrig förlorat. Det planeraren har bestämt (tid, tekniker, låsning) vinner över en
// gammal plan på en telefon som varit offline.

export type Row = Record<string, unknown>;
/** Nyckel → rad. Nycklarna är 'o', 't:<id>', 'y:<id>' och 'j:<id>'. */
export type Rows = Record<string, Row>;
/** Nyckel → fält → fingeravtryck av värdet vid senaste synk. */
export type Base = Record<string, Record<string, string>>;

export type Role = 'admin' | 'planerare' | 'tekniker';

export interface Conflict {
  key: string;
  /** Vad det gäller, t.ex. "J-1016" eller "Amina". */
  subject: string;
  /** Vad som hände och vad som gäller nu, på svenska. */
  text: string;
}

export interface MergeResult {
  /** Så ser datan ut efter synken, på enheten och på servern. */
  rows: Rows;
  /** Det som ska skickas till servern. */
  upsert: Rows;
  remove: string[];
  conflicts: Conflict[];
}

// ------------------------------------------------------------------ Fingeravtryck

/** JSON med sorterade nycklar, så att samma värde alltid ger samma text. */
export function stableJson(v: unknown): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(',')}}`;
}

/** Kort fingeravtryck (cyrb53). Basen behöver inte spara värdena, bara känna igen dem. */
export function fingerprint(v: unknown): string {
  const str = stableJson(v);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Fingeravtrycket för ett fält som saknas. */
const EMPTY = fingerprint(undefined);

export function baseOf(rows: Rows): Base {
  const base: Base = {};
  for (const [key, row] of Object.entries(rows)) {
    base[key] = {};
    for (const [field, value] of Object.entries(row)) base[key][field] = fingerprint(value);
  }
  return base;
}

const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);

/**
 * Rader som har ändrats på enheten sedan senaste synk och som rollen får skicka.
 * Visas som "3 ändringar väntar".
 */
export function pendingKeys(base: Base, local: Rows, role: Role): string[] {
  const keys = new Set([...Object.keys(base), ...Object.keys(local)]);
  return [...keys].filter((k) => {
    const b = base[k];
    const l = local[k];
    if (role === 'tekniker' && !(b && l)) return false;
    if (!b || !l) return !!b !== !!l;
    const fields = new Set([...Object.keys(b), ...Object.keys(l)]);
    return [...fields].some((f) => owns(role, k, f) && (b[f] ?? EMPTY) !== fingerprint(l[f]));
  });
}

// ------------------------------------------------------------------ Vem äger vad

/** Fält på ett jobb som teknikern får ändra. Samma lista som databasfunktionen tech_update_job. */
export const TECH_JOB_FIELDS = [
  'status',
  'checklist',
  'tasks',
  'photos',
  'log',
  'notes',
  'started_at',
  'finished_at',
] as const;

/** Får den här rollen ändra fältet? Det andra rollen ändrar lokalt räknas som en gammal kopia. */
export function owns(role: Role, key: string, field: string): boolean {
  if (role !== 'tekniker') return true;
  return key.startsWith('j:') && (TECH_JOB_FIELDS as readonly string[]).includes(field);
}

// ------------------------------------------------------------------ Regler när båda har ändrat

const STATUS_RANK: Record<string, number> = { ny: 0, planerad: 1, pagar: 2, klar: 3 };

const FIELD_LABEL: Record<string, string> = {
  status: 'status',
  notes: 'anteckningen',
  tasks: 'momenten',
  assignment: 'tiden och teknikern',
  pin: 'den handflyttade tiden',
  locked: 'låsningen',
  customer: 'kunduppgifterna',
  address: 'adressen',
  priority: 'prioriteten',
  deadline: 'sista datum',
  earliest: 'tidigaste datum',
  time_window: 'kundens tidsfönster',
  name: 'namnet',
  skills: 'behörigheterna',
  skill_expiry: 'behörigheternas slutdatum',
  absences: 'frånvaron',
  settings: 'inställningarna',
};

const SETTING_LABEL: Record<string, string> = {
  horizonDays: 'planeringsperioden',
  freezeDays: 'frysta dagar',
  overtimeMin: 'tillåten övertid',
  trafficFactor: 'trafikpåslaget',
  lunchStart: 'lunchtiden',
  lunchMin: 'lunchens längd',
  supportAccess: 'supportens tillgång',
  service: 'tjänsten',
  base: 'huvudkontoret',
  offices: 'kontoren',
  contactName: 'kontaktpersonen',
  contactPhone: 'kontaktpersonens telefon',
  autoPlan: 'automatisk planering',
};

function fieldLabel(field: string): string {
  if (field.startsWith('set.')) return `Inställningen för ${SETTING_LABEL[field.slice(4)] ?? field.slice(4)}`;
  const label = FIELD_LABEL[field] ?? field;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

interface Resolution {
  value: unknown;
  /** Text till användaren, eller inget om sammanslagningen är självklar (t.ex. två ikryssade rutor). */
  note?: string;
}

const byAt = (a: { at: string }, b: { at: string }) => a.at.localeCompare(b.at);

function resolve(field: string, local: unknown, remote: unknown): Resolution {
  switch (field) {
    case 'checklist': {
      // En ruta som någon har kryssat i förblir ikryssad.
      const l = (local ?? {}) as Record<string, boolean>;
      const r = (remote ?? {}) as Record<string, boolean>;
      const out: Record<string, boolean> = { ...r };
      for (const [k, v] of Object.entries(l)) out[k] = !!v || !!r[k];
      return { value: out };
    }
    case 'log': {
      const all = [
        ...((remote ?? []) as { at: string; text: string }[]),
        ...((local ?? []) as { at: string; text: string }[]),
      ];
      const seen = new Set<string>();
      return {
        value: all.filter((e) => !seen.has(`${e.at}|${e.text}`) && seen.add(`${e.at}|${e.text}`)).sort(byAt),
      };
    }
    case 'photos': {
      const all = [
        ...((remote ?? []) as { id: string; at: string }[]),
        ...((local ?? []) as { id: string; at: string }[]),
      ];
      const seen = new Set<string>();
      return { value: all.filter((p) => !seen.has(p.id) && seen.add(p.id)).sort(byAt) };
    }
    case 'tasks': {
      // Planeraren kan ändra antal, teknikern bockar av. Båda gäller.
      const l = new Map(((local ?? []) as { id: string; done?: boolean }[]).map((t) => [t.id, t]));
      const r = (remote ?? []) as { id: string; done?: boolean }[];
      return { value: r.map((t) => (l.get(t.id)?.done && !t.done ? { ...t, done: true } : t)) };
    }
    case 'started_at':
      // Tidigaste start och senaste slut.
      return { value: [local, remote].filter(Boolean).sort()[0] ?? null };
    case 'finished_at':
      return { value: [local, remote].filter(Boolean).sort().pop() ?? null };
    case 'seq':
      return { value: Math.max(Number(local) || 0, Number(remote) || 0) };
    case 'status': {
      const l = String(local);
      const r = String(remote);
      // Utfört arbete är ett faktum, även om jobbet avbokades under tiden.
      if (l === 'avbokad' || r === 'avbokad') {
        const work = [l, r].find((s) => s === 'pagar' || s === 'klar');
        if (work)
          return {
            value: work,
            note: `avbokades medan arbetet pågick. Status är "${work === 'klar' ? 'klar' : 'pågår'}", kontrollera med teknikern.`,
          };
        return { value: 'avbokad' };
      }
      return { value: (STATUS_RANK[l] ?? 0) >= (STATUS_RANK[r] ?? 0) ? l : r };
    }
    default:
      return {
        value: remote,
        note: `${fieldLabel(field)} ändrades på två ställen. Ändringen som redan fanns på servern gäller.`,
      };
  }
}

function subjectOf(key: string, ...rows: (Row | undefined)[]): string {
  const row = rows.find(Boolean);
  if (key === 'o') return 'Inställningarna';
  return String(row?.ref ?? row?.name ?? key.slice(2));
}

// ------------------------------------------------------------------ Sammanslagningen

/**
 * Slår ihop enhetens rader med serverns. `base` är läget vid senaste synk.
 * Rena funktioner hela vägen, så att reglerna går att testa en och en.
 */
export function merge(base: Base, local: Rows, remote: Rows, role: Role): MergeResult {
  const rows: Rows = {};
  const upsert: Rows = {};
  const remove: string[] = [];
  const conflicts: Conflict[] = [];
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);

  for (const key of keys) {
    const b = base[key];
    const l = local[key];
    const r = remote[key];
    const canWrite = role !== 'tekniker' || key.startsWith('j:');

    if (l && r && same(l, r)) {
      rows[key] = r;
      continue;
    }
    if (!l && !r) continue;

    // Bara på enheten.
    if (l && !r) {
      if (!b && role !== 'tekniker') {
        rows[key] = l;
        upsert[key] = l;
      } else if (!b) {
        conflicts.push({
          key,
          subject: subjectOf(key, l),
          text: 'skapades på telefonen, men tekniker får inte lägga in nya jobb. Be planeraren lägga in det.',
        });
      } else if (b && changedSince(b, l, role, key)) {
        conflicts.push({
          key,
          subject: subjectOf(key, l),
          text: 'togs bort av någon annan medan du var offline. Dina ändringar i den sparades inte.',
        });
      }
      continue;
    }

    // Bara på servern.
    if (!l && r) {
      if (b && !changedSince(b, r, 'admin', key) && canWrite && role !== 'tekniker') {
        remove.push(key);
      } else {
        if (b && canWrite && role !== 'tekniker') {
          conflicts.push({
            key,
            subject: subjectOf(key, r),
            text: 'togs bort här men ändrades av någon annan. Den finns kvar.',
          });
        }
        rows[key] = r;
      }
      continue;
    }

    // På båda: fält för fält.
    const row: Row = {};
    let push = false;
    const fields = new Set([...Object.keys(l!), ...Object.keys(r!)]);
    for (const f of fields) {
      const lf = l![f];
      const rf = r![f];
      if (same(lf, rf)) {
        row[f] = rf;
        continue;
      }
      // Fanns raden vid förra synken men inte fältet, så var fältet tomt då. Fanns inte raden alls
      // (skapad på båda håll) räknas båda sidor som ändrade.
      const bf = b ? (b[f] ?? EMPTY) : undefined;
      const localChanged = bf === undefined || bf !== fingerprint(lf);
      const remoteChanged = bf === undefined || bf !== fingerprint(rf);
      const mine = owns(role, key, f);
      if (!localChanged || !mine) {
        row[f] = rf;
      } else if (!remoteChanged) {
        row[f] = lf;
        push = true;
      } else {
        const res = resolve(f, lf, rf);
        row[f] = res.value;
        if (!same(res.value, rf)) push = true;
        if (res.note) conflicts.push({ key, subject: subjectOf(key, l, r), text: res.note });
      }
    }
    rows[key] = row;
    if (push && canWrite) upsert[key] = row;
  }

  renumberClashes(base, local, rows, upsert, conflicts);
  return { rows, upsert, remove, conflicts };
}

function changedSince(b: Record<string, string>, row: Row, role: Role, key: string): boolean {
  const fields = new Set([...Object.keys(b), ...Object.keys(row)]);
  return [...fields].some((f) => owns(role, key, f) && (b[f] ?? EMPTY) !== fingerprint(row[f]));
}

/**
 * Två enheter som skapar jobb offline får samma nästa nummer (J-1017). Det nya jobbet från den här
 * enheten får då nästa lediga nummer, och räknaren i inställningarna följer med.
 */
function renumberClashes(base: Base, local: Rows, rows: Rows, upsert: Rows, conflicts: Conflict[]) {
  const created = Object.keys(local).filter((k) => k.startsWith('j:') && !base[k] && upsert[k]);
  if (!created.length || !rows.o) return;
  const refs = new Map<string, string>();
  for (const [k, row] of Object.entries(rows)) {
    if (k.startsWith('j:') && !created.includes(k)) refs.set(String(row.ref), k);
  }
  let seq = Number(rows.o.seq) || 0;
  const prefix = (ref: string) => ref.replace(/\d+$/, '');
  for (const k of created) {
    const ref = String(rows[k].ref);
    if (!refs.has(ref)) {
      refs.set(ref, k);
      continue;
    }
    let next: string;
    do {
      seq++;
      next = `${prefix(ref)}${1000 + seq}`;
    } while (refs.has(next));
    rows[k] = { ...rows[k], ref: next };
    upsert[k] = rows[k];
    refs.set(next, k);
    conflicts.push({
      key: k,
      subject: next,
      text: `hette ${ref}, men det numret hann någon annan använda. Jobbet har fått nytt nummer.`,
    });
  }
  if (seq !== Number(rows.o.seq)) {
    rows.o = { ...rows.o, seq };
    upsert.o = rows.o;
  }
}
