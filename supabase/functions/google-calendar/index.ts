// Supabase Edge Function (Deno): firmans planerade besök i Google Kalender.
//
// Firmans administratör kopplar firmans Google-konto i appen (Inställningar → Google Kalender).
// Funktionen skapar då en kalender per tekniker i det kontot, "Fältplan – <namn>", och håller
// besöken där i takt med planen. Appen rör bara kalendrar som den själv har skapat
// (Googles behörighet calendar.app.created), aldrig något annat i kontot.
//
// Anrop från appen, med användarens inloggning:
//   { action: 'start',  orgId }          → { url }   adressen till Googles inloggning (bara admin)
//   { action: 'finish', code, state }    → { email } sparar kopplingen och synkar allt (bara admin)
//   { action: 'sync',   orgId }          → { ok }    synkar allt nu (admin och planerare)
//   { action: 'disconnect', orgId }      → { ok }    tar bort kopplingen (bara admin)
// Anrop från databasen, med databasens egen nyckel (cron_secret ur Vault):
//   { action: 'jobs', orgId, jobs: [{ jobId, oldVisits }] }  högst tio jobb ändrade i en sparning
//   { action: 'job', orgId, jobId, oldVisits }  ett jobb (äldre form, finns kvar under bytet)
//   { action: 'org', orgId }                    allt i en firma: fler än tio ändrade jobb (cron
//                                               varje minut), efter en återställning, eller rester
//   { action: 'nightly' }                       märker alla kopplade firmor (natten)
//
// Google tillåter ett begränsat antal anrop per minut. Funktionen skickar i jämn takt, gör högst
// BUDGET ändringar per körning och lämnar resten till nästa minut. Bara en full synk per firma åt
// gången, med ett lås som har en ägare. Ett fel som går över försöker igen efter 1, 2, 4 … 60
// minuter, ett fel som inte går över väntar till natten.
//
// Hemligheter: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (OAuth-klienten i Google Cloud),
//              APP_URL och ALLOWED_ORIGINS. SUPABASE_* sätts automatiskt.
// Driftsätts utan JWT-kontroll i gatewayen. Funktionen kontrollerar själv varje anrop.
//
// Kalendern kostar ingenting: Google Calendar API är gratis, med en kvot som räcker långt.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { caller, corsFor, json } from '../_shared/security.ts';

const CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID') ?? '';
const CLIENT_SECRET = Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '';
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://faltplan.pages.dev').replace(/\/$/, '');
const REDIRECT_URI = `${APP_URL}/google`;
const SCOPE = 'openid email https://www.googleapis.com/auth/calendar.app.created';
const TZ = 'Europe/Stockholm';
const API = 'https://www.googleapis.com/calendar/v3';
/** Så många anrop till Google samtidigt. Fler ger "Rate Limit Exceeded". */
const PARALLEL = 4;
/**
 * Minsta tid mellan två anrop till Google från samma körning. Google tillåter ett begränsat antal
 * anrop per minut och användare ("Queries per minute per user"). 150 ms ger högst 400 i minuten.
 */
const GAP_MS = 150;
/** Så många ändringar i kalendrarna per körning. Resten görs nästa minut. */
const BUDGET = 240;

const admin = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

// ------------------------------------------------------------------ Inloggningen hos Google

const enc = new TextEncoder();
const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

async function sign(data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(CLIENT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

/** Ett undertecknat state som binder svaret från Google till firman, användaren och en tidsgräns. */
async function makeState(orgId: string, userId: string): Promise<string> {
  const body = `${orgId}.${userId}.${Date.now() + 15 * 60_000}`;
  return `${body}.${await sign(body)}`;
}

async function readState(state: string, userId: string): Promise<string | null> {
  const parts = state.split('.');
  if (parts.length !== 4) return null;
  const [orgId, uid, exp, sig] = parts;
  if (sig !== (await sign(`${orgId}.${uid}.${exp}`))) return null;
  if (uid !== userId || Number(exp) < Date.now()) return null;
  return orgId;
}

/** Nyckeln från Google går ut efter en timme. Den sparas i minnet så länge funktionen lever. */
const accessTokens = new Map<string, { token: string; until: number }>();

class GoogleExpired extends Error {}

async function accessToken(db: SupabaseClient, orgId: string): Promise<string | null> {
  const cached = accessTokens.get(orgId);
  if (cached && cached.until > Date.now()) return cached.token;
  const { data: refresh, error } = await db.rpc('google_link_token', { p_org: orgId });
  // Ett fel här (till exempel att nyckeln inte går att dekryptera) är inte "ingen koppling".
  if (error) throw new Error(`Nyckeln kunde inte läsas: ${error.message}`);
  if (!refresh) return null;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: refresh as string,
      grant_type: 'refresh_token',
    }),
  });
  const body = (await r.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (body.error === 'invalid_grant')
    throw new GoogleExpired('Kopplingen till Google har gått ut. Koppla igen.');
  if (!r.ok || !body.access_token) throw new Error(`Google token ${r.status}`);
  accessTokens.set(orgId, {
    token: body.access_token,
    until: Date.now() + ((body.expires_in ?? 3600) - 120) * 1000,
  });
  return body.access_token;
}

// ------------------------------------------------------------------ Kalendern

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Nästa tidpunkt då ett anrop får gå iväg. Delas av alla anrop i samma körning. */
let nextSlot = 0;
async function slot() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + GAP_MS;
  if (at > now) await sleep(at - now);
}

/** Google har sagt nej för att taket per minut är nått, även efter att vi väntat. */
class GoogleBusy extends Error {}

/**
 * Ett anrop till Google Kalender, i jämn takt. Säger Google att taket är nått väntas allt längre,
 * upp till drygt en halv minut sammanlagt, innan körningen ger upp och lämnar resten till nästa minut.
 */
async function g(token: string, method: string, path: string, body?: unknown): Promise<Response> {
  for (let i = 0; ; i++) {
    await slot();
    const r = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = r.status === 403 || r.status === 429 ? await r.clone().text() : '';
    const limited =
      r.status === 429 ||
      r.status >= 500 ||
      (r.status === 403 && /rateLimit|Quota exceeded|usageLimits/i.test(text));
    if (!limited) return r;
    if (i >= 5) throw new GoogleBusy(`Google ${r.status}: ${text.slice(0, 300)}`);
    const wait = 1000 * 2 ** i + Math.random() * 500;
    // Ingen annan i samma körning ska heller skicka under tiden.
    nextSlot = Math.max(nextSlot, Date.now() + wait);
    await sleep(wait);
  }
}

/**
 * Kör uppgifterna med högst `n` samtidigt. Går en fel slutar alla, så att inget fortsätter skriva
 * till Google efter att körningen har gett upp och släppt låset.
 */
async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (!failed && i < items.length) {
        try {
          await fn(items[i++]);
        } catch (e) {
          failed = true;
          throw e;
        }
      }
    }),
  );
}

type Visit = { part: number; parts: number; date: string; start: number; end: number; techIds: string[] };
type JobRow = {
  org_id: string;
  id: string;
  ref: string;
  status: string;
  title?: string | null;
  customer: { name?: string; phone?: string };
  address: { text?: string };
  tasks?: { label?: string }[];
  notes?: string | null;
  assignment?: { visits?: Visit[] } | null;
};
type TechRow = { id: string; name: string; active: boolean; google_calendar_id: string | null };
type EventBody = {
  summary: string;
  location: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
};

const pad = (n: number) => String(n).padStart(2, '0');
const local = (date: string, min: number) => `${date}T${pad(Math.floor(min / 60))}:${pad(min % 60)}:00`;

/** Samma besök får alltid samma id, så att det uppdateras i stället för att dubbleras. */
async function eventId(orgId: string, jobId: string, part: number): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${orgId}:${jobId}:${part}`)));
  // Google kräver tecknen 0-9 och a-v. Hex uppfyller det.
  return (
    'fp' +
    [...h]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 40)
  );
}

function eventBody(j: JobRow, v: Visit): EventBody {
  const tasks = (j.tasks ?? []).map((t) => t.label).filter(Boolean);
  return {
    summary: `${j.customer?.name || j.title || j.ref}${v.parts > 1 ? ` (dag ${v.part + 1} av ${v.parts})` : ''}`,
    location: j.address?.text ?? '',
    description: [
      j.ref,
      j.customer?.phone ? `Telefon: ${j.customer.phone}` : '',
      tasks.length ? tasks.map((t) => `• ${t}`).join('\n') : '',
      j.notes ?? '',
      `Öppna i Fältplan: ${APP_URL}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    start: { dateTime: local(v.date, v.start), timeZone: TZ },
    end: { dateTime: local(v.date, v.end), timeZone: TZ },
  };
}

/** Besöken som ska finnas i kalendrarna för ett jobb: [kalender, händelse-id, innehåll]. */
/** Jobb i de här lägena hör hemma i kalendern. Samma regel för enstaka jobb och full synk. */
const IN_CALENDAR = ['planerad', 'pagar', 'klar'];

async function wanted(orgId: string, j: JobRow, cal: Map<string, string>) {
  const out: { cal: string; id: string; body: EventBody }[] = [];
  if (!IN_CALENDAR.includes(j.status)) return out;
  for (const v of j.assignment?.visits ?? []) {
    const id = await eventId(orgId, j.id, v.part);
    for (const t of v.techIds) {
      const c = cal.get(t);
      if (c) out.push({ cal: c, id, body: eventBody(j, v) });
    }
  }
  return out;
}

async function putEvent(
  token: string,
  cal: string,
  id: string,
  body: EventBody,
  exists?: boolean,
  retried = false,
): Promise<void> {
  const base = `/calendars/${encodeURIComponent(cal)}/events`;
  const full = { ...body, status: 'confirmed', extendedProperties: { private: { faltplan: '1' } } };
  if (exists !== false) {
    const r = await g(token, 'PUT', `${base}/${id}`, full);
    if (r.ok) return;
    if (r.status !== 404) throw new Error(`Google ${r.status}: ${await r.text()}`);
  }
  const r = await g(token, 'POST', base, { id, ...full });
  // 409: händelsen fanns redan (t.ex. borttagen tidigare). Då räcker en uppdatering.
  if (r.status === 409 && !retried) return putEvent(token, cal, id, body, true, true);
  if (!r.ok) throw new Error(`Google ${r.status}: ${await r.text()}`);
}

async function deleteEvent(token: string, cal: string, id: string) {
  const r = await g(token, 'DELETE', `/calendars/${encodeURIComponent(cal)}/events/${id}`);
  if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error(`Google ${r.status}: ${await r.text()}`);
}

/** Teknikernas kalendrar. Saknas en skapas den, i full synk även om den har tagits bort i Google. */
async function calendars(db: SupabaseClient, token: string, orgId: string, create: boolean) {
  const { data, error } = await db
    .from('technicians')
    .select('id,name,active,google_calendar_id')
    .eq('org_id', orgId);
  if (error) throw error;
  const cal = new Map<string, string>();
  for (const t of (data ?? []) as TechRow[]) {
    let id = t.google_calendar_id;
    if (create && id) {
      const r = await g(token, 'GET', `/calendars/${encodeURIComponent(id)}`);
      // 404, eller 403 när firman har kopplat ett annat Google-konto: kalendern finns inte här.
      if (r.status === 404 || r.status === 403) id = null;
      else if (!r.ok) throw new Error(`Google ${r.status}: ${await r.text()}`);
    }
    if (!id && create && t.active) {
      const r = await g(token, 'POST', '/calendars', { summary: `Fältplan – ${t.name}`, timeZone: TZ });
      if (!r.ok) throw new Error(`Google ${r.status}: ${await r.text()}`);
      id = ((await r.json()) as { id: string }).id;
      await db.from('technicians').update({ google_calendar_id: id }).eq('org_id', orgId).eq('id', t.id);
    }
    if (id) cal.set(t.id, id);
  }
  return cal;
}

type Changed = { jobId: string; oldVisits?: Visit[] | null };

/**
 * Några jobb har ändrats i samma sparning: ta bort besök som inte längre finns, skriv resten.
 * Databasen skickar högst tio jobb åt gången. Fler än så tas av den fulla synken.
 */
async function syncJobs(db: SupabaseClient, orgId: string, changed: Changed[]) {
  const token = await accessToken(db, orgId);
  if (!token) return { written: 0, removed: 0, missing: false };
  const cal = await calendars(db, token, orgId, false);
  const ids = changed.map((c) => c.jobId);
  const { data, error } = await db.from('jobs').select('*').eq('org_id', orgId).in('id', ids);
  if (error) throw error;
  const rows = new Map(((data ?? []) as JobRow[]).map((j) => [j.id, j]));
  const want: { cal: string; id: string; body: EventBody }[] = [];
  const gone: { cal: string; id: string }[] = [];
  let missing = false;
  for (const { jobId, oldVisits } of changed) {
    const row = rows.get(jobId);
    const mine = row ? await wanted(orgId, row, cal) : [];
    const keep = new Set(mine.map((w) => `${w.cal}|${w.id}`));
    for (const v of Array.isArray(oldVisits) ? oldVisits : []) {
      const id = await eventId(orgId, jobId, v.part);
      for (const t of v.techIds ?? []) {
        const c = cal.get(t);
        if (c && !keep.has(`${c}|${id}`)) gone.push({ cal: c, id });
      }
    }
    want.push(...mine);
    // En tekniker utan kalender (till exempel ny) får sin kalender i nästa fulla synk.
    if (row?.assignment?.visits?.some((v) => v.techIds.some((t) => !cal.has(t)))) missing = true;
  }
  await pool(gone, PARALLEL, (x) => deleteEvent(token, x.cal, x.id));
  await pool(want, PARALLEL, (w) => putEvent(token, w.cal, w.id, w.body));
  return { written: want.length, removed: gone.length, missing };
}

const same = (a: EventBody, b: Partial<EventBody> & { start?: { dateTime?: string } }) =>
  a.summary === b.summary &&
  a.location === (b.location ?? '') &&
  a.description === (b.description ?? '') &&
  a.start.dateTime === b.start?.dateTime?.slice(0, 19) &&
  a.end.dateTime === b.end?.dateTime?.slice(0, 19);

/** Allt i en firma: skapar kalendrar som saknas, skriver det som ändrats och tar bort det som inte ska finnas. */
async function syncOrg(db: SupabaseClient, orgId: string, budget = BUDGET) {
  const token = await accessToken(db, orgId);
  if (!token) return { skipped: 'ingen koppling' };
  const cal = await calendars(db, token, orgId, true);
  const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await db.from('jobs').select('*').eq('org_id', orgId).in('status', IN_CALENDAR);
  if (error) throw error;
  const want: { cal: string; id: string; body: EventBody }[] = [];
  for (const j of (data ?? []) as JobRow[])
    for (const w of await wanted(orgId, j, cal)) if (w.body.start.dateTime.slice(0, 10) >= from) want.push(w);

  // Det som redan finns i kalendrarna, från igår och framåt.
  const existing = new Map<string, Record<string, unknown>>();
  for (const c of new Set(cal.values())) {
    let page: string | undefined;
    do {
      const q = new URLSearchParams({
        timeMin: `${from}T00:00:00Z`,
        timeZone: TZ,
        // Bara appens egna händelser. Något som lagts in för hand listas inte och rörs aldrig.
        privateExtendedProperty: 'faltplan=1',
        singleEvents: 'true',
        maxResults: '2500',
        ...(page ? { pageToken: page } : {}),
      });
      const r = await g(token, 'GET', `/calendars/${encodeURIComponent(c)}/events?${q}`);
      if (!r.ok) throw new Error(`Google ${r.status}: ${await r.text()}`);
      const body = (await r.json()) as { items?: Record<string, unknown>[]; nextPageToken?: string };
      for (const e of body.items ?? []) existing.set(`${c}|${e.id}`, e);
      page = body.nextPageToken;
    } while (page);
  }
  const keep = new Set(want.map((w) => `${w.cal}|${w.id}`));
  // Bara händelser som appen själv har skrivit tas bort. Något som lagts in för hand får vara kvar.
  const gone = [...existing.keys()]
    .filter((k) => !keep.has(k) && String(existing.get(k)?.id ?? '').startsWith('fp'))
    .map((k) => k.split('|'));
  // Närmaste dagarna först, så att det som spelar roll i dag kommer fram först.
  const todo = want
    .filter((w) => {
      const e = existing.get(`${w.cal}|${w.id}`);
      return !e || !same(w.body, e as Partial<EventBody>);
    })
    .sort((a, b) => a.body.start.dateTime.localeCompare(b.body.start.dateTime));
  // Högst BUDGET ändringar per körning. Det som blir över görs nästa minut.
  const gone1 = gone.slice(0, budget);
  const todo1 = todo.slice(0, Math.max(0, budget - gone1.length));
  await pool(gone1, PARALLEL, ([c, id]) => deleteEvent(token, c, id));
  await pool(todo1, PARALLEL, (w) => putEvent(token, w.cal, w.id, w.body, existing.has(`${w.cal}|${w.id}`)));
  return {
    calendars: cal.size,
    written: todo1.length,
    removed: gone1.length,
    unchanged: want.length - todo.length,
    remaining: gone.length - gone1.length + (todo.length - todo1.length),
  };
}

/** Vad ett fel betyder: text i appen, om det ska försökas igen och efter hur många minuter. */
function classify(e: unknown): { message: string; retry: boolean; delay: number | null } {
  if (e instanceof GoogleExpired) return { message: e.message, retry: false, delay: null };
  const text = e instanceof Error ? e.message : String(e);
  if (e instanceof GoogleBusy && /daily|per day/i.test(text))
    return {
      message: 'Googles tak för i dag är nått. Kalendern fortsätter i morgon.',
      retry: true,
      delay: 180,
    };
  const status = Number(/^Google (\d{3})/.exec(text)?.[1] ?? 0);
  // Google sa nej av ett annat skäl än taket. Det blir inte bättre av att försöka varje minut.
  // Natten försöker ändå igen.
  if (status >= 400 && status < 500 && !(e instanceof GoogleBusy))
    return {
      message: 'Google tog inte emot ändringen. Kalendern försöker igen i natt.',
      retry: false,
      delay: null,
    };
  return {
    message: 'Kalendern hann inte uppdateras helt. Den försöker igen av sig själv.',
    retry: true,
    delay: null,
  };
}

/**
 * Hela firman, om ingen annan synk av firman pågår. Annars märks den och tas när den andra är klar.
 * Låset har en ägare: bara den här körningen kan släppa det. Märkningen tas bort först när synken
 * är klar, så en körning som dör på vägen tas om av minuten.
 */
async function fullSync(db: SupabaseClient, orgId: string, budget = BUDGET) {
  const { data: token, error } = await db.rpc('google_link_begin', { p_org: orgId });
  if (error) throw new Error(`Låset kunde inte tas: ${error.message}`);
  if (!token) {
    await db.rpc('google_link_dirty', { p_org: orgId });
    return { busy: true as const };
  }
  const done = (p_error: string | null, p_retry: boolean, p_delay_min: number | null = null) =>
    db.rpc('google_link_done', { p_org: orgId, p_token: token, p_error, p_retry, p_delay_min });
  try {
    const r = await syncOrg(db, orgId, budget);
    await done(null, ((r as { remaining?: number }).remaining ?? 0) > 0);
    return r;
  } catch (e) {
    const { message, retry, delay } = classify(e);
    console.error('google-calendar', orgId, e instanceof Error ? e.message : String(e));
    await done(message, retry, delay);
    throw e;
  }
}

/**
 * Några enstaka jobb. Går det fel, eller saknar en tekniker kalender, märks firman och den fulla
 * synken tar det inom en minut. Pågår en full synk just nu märks firman också: den kan ha läst
 * jobben innan de ändrades och skriva tillbaka det gamla.
 */
async function fewJobs(db: SupabaseClient, orgId: string, few: Changed[]) {
  try {
    const r = await syncJobs(db, orgId, few);
    await db.rpc(r.missing ? 'google_link_dirty' : 'google_link_touch', { p_org: orgId });
  } catch (e) {
    console.error('google-calendar', orgId, e instanceof Error ? e.message : String(e));
    if (e instanceof GoogleExpired)
      await db.rpc('google_link_status', {
        p_org: orgId,
        p_error: e.message,
        p_retry: false,
        p_release: false,
      });
    else await db.rpc('google_link_dirty', { p_org: orgId });
  }
}

/** Låter arbetet fortsätta efter att svaret skickats, när plattformen tillåter det. */
function background(p: Promise<unknown>) {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  const safe = p.catch(() => undefined);
  if (rt?.waitUntil) rt.waitUntil(safe);
  return safe;
}

// ------------------------------------------------------------------ Anropen

type Body = {
  action?: string;
  orgId?: string;
  jobId?: string;
  oldVisits?: Visit[] | null;
  jobs?: Changed[];
  code?: string;
  state?: string;
};

async function fromDatabase(req: Request, db: SupabaseClient): Promise<boolean> {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  const { data } = await db.rpc('check_cron_secret', { p_secret: auth.slice(7) });
  return data === true;
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Bara POST' }, 405, cors);
  if (!CLIENT_ID || !CLIENT_SECRET) return json({ error: 'Google är inte uppsatt på servern än' }, 503, cors);
  const db = admin();
  const body = ((await req.json().catch(() => ({}))) ?? {}) as Body;

  try {
    // Databasen: ett ändrat jobb, en hel firma eller natten.
    if (
      body.action === 'jobs' ||
      body.action === 'job' ||
      body.action === 'org' ||
      body.action === 'nightly'
    ) {
      if (!(await fromDatabase(req, db))) return json({ error: 'Obehörig' }, 401);
      const few: Changed[] | null =
        body.action === 'jobs' && Array.isArray(body.jobs)
          ? body.jobs
          : body.action === 'job' && body.jobId
            ? [{ jobId: body.jobId, oldVisits: body.oldVisits ?? null }]
            : null;
      if (few && body.orgId) {
        const orgId = body.orgId;
        // Svara direkt. Databasen väntar inte på svaret, och arbetet ska inte avbrytas av det.
        if (few.length > 10) await db.rpc('google_link_dirty', { p_org: orgId });
        else background(fewJobs(db, orgId, few));
        return json({ ok: true });
      }
      if (body.action === 'org' && body.orgId) {
        const orgId = body.orgId;
        background(fullSync(db, orgId));
        return json({ ok: true });
      }
      if (body.action === 'nightly') {
        // Alla firmor märks. Minuten tar dem en i taget, var och en i sin egen körning.
        const { data, error } = await db
          .from('google_links')
          .update({ dirty: true, dirty_at: new Date().toISOString(), retry_after: null, attempts: 0 })
          .not('org_id', 'is', null)
          .select('org_id');
        if (error) throw error;
        return json({ ok: true, orgs: data?.length ?? 0 });
      }
      return json({ error: 'Ogiltigt anrop' }, 400);
    }

    // Appen: kräver inloggning, och rätt roll i firman.
    const who = await caller(req);
    if (!who) return json({ error: 'Logga in först' }, 401, cors);
    const roleIn = async (orgId: string) => {
      const { data } = await who.db.rpc('my_role', { org: orgId });
      return data as string | null;
    };

    if (body.action === 'start' && body.orgId) {
      if ((await roleIn(body.orgId)) !== 'admin')
        return json({ error: 'Bara administratören kan koppla Google' }, 403, cors);
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        response_type: 'code',
        scope: SCOPE,
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        state: await makeState(body.orgId, who.userId),
      }).toString();
      return json({ url: url.toString() }, 200, cors);
    }

    if (body.action === 'finish' && body.code && body.state) {
      const orgId = await readState(body.state, who.userId);
      if (!orgId || (await roleIn(orgId)) !== 'admin')
        return json({ error: 'Kopplingen gick inte att slutföra. Börja om från Inställningar.' }, 403, cors);
      const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: body.code,
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          redirect_uri: REDIRECT_URI,
          grant_type: 'authorization_code',
        }),
      });
      const t = (await r.json().catch(() => ({}))) as {
        refresh_token?: string;
        id_token?: string;
        scope?: string;
      };
      if (!r.ok || !t.refresh_token)
        return json({ error: 'Google gav ingen nyckel. Försök koppla igen.' }, 502, cors);
      if (!t.scope?.includes('calendar.app.created'))
        return json({ error: 'Rutan för kalendern kryssades inte i hos Google. Försök igen.' }, 400, cors);
      // id_token kommer direkt från Google över TLS. E-posten visas bara i appen.
      let email: string | null = null;
      try {
        email =
          JSON.parse(atob(t.id_token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email ?? null;
      } catch {
        /* utan e-post visas bara "kopplat" */
      }
      const { error } = await db.rpc('google_link_save', {
        p_org: orgId,
        p_token: t.refresh_token,
        p_email: email,
        p_user: who.userId,
      });
      if (error) throw error;
      accessTokens.delete(orgId);
      background(fullSync(db, orgId));
      return json({ ok: true, email }, 200, cors);
    }

    if (body.action === 'sync' && body.orgId) {
      const role = await roleIn(body.orgId);
      if (role !== 'admin' && role !== 'planerare') return json({ error: 'Du får inte synka' }, 403, cors);
      const orgId = body.orgId;
      // Appen väntar på svaret, så en mindre omgång här. Resten tas nästa minut av databasen.
      return json(await fullSync(db, orgId, 120), 200, cors);
    }

    if (body.action === 'disconnect' && body.orgId) {
      if ((await roleIn(body.orgId)) !== 'admin')
        return json({ error: 'Bara administratören kan koppla bort Google' }, 403, cors);
      const { data: refresh } = await db.rpc('google_link_token', { p_org: body.orgId });
      if (refresh)
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh as string)}`, {
          method: 'POST',
        }).catch(() => undefined);
      await db.rpc('google_link_drop', { p_org: body.orgId });
      accessTokens.delete(body.orgId);
      return json({ ok: true }, 200, cors);
    }

    return json({ error: 'Ogiltigt anrop' }, 400, cors);
  } catch (e) {
    if (e instanceof GoogleExpired) return json({ error: e.message }, 409, cors);
    console.error('google-calendar', e instanceof Error ? e.message : String(e));
    return json({ error: 'Kalendern kunde inte uppdateras. Försök igen om en stund.' }, 502, cors);
  }
});
