// Supabase Edge Function (Deno): morgonrapporten för plattformen.
//
// Körs av pg_cron varje morgon (se migrationen *_ops_cron.sql). Hämtar alla firmors data med
// servicenyckeln, kör samma kontroller som appen, sparar rapporten i daily_reports och skickar den.
//
// Anrop:  POST med  Authorization: Bearer <CRON_SECRET>
//         Kroppen kan vara tom. { "force": true } kör även utanför kl 05 (för test).
//         { "dryRun": true } bygger rapporten och svarar med den utan att spara eller skicka.
// Hemligheter (supabase secrets set ...):
//   CRON_SECRET          – valfri. Utan den jämförs nyckeln med cron_secret i Vault via databasen,
//                          så att ingen människa behöver se eller kopiera nyckeln.
//   RESEND_API_KEY       – för mejl. Utan den skickas inget mejl.
//   REPORT_EMAIL_TO      – mottagare, kommaseparerade (t.ex. drift@leverantor.se)
//   REPORT_EMAIL_FROM    – avsändare på en verifierad domän (t.ex. rapport@leverantor.se)
//   SLACK_WEBHOOK_URL    – valfri, en kort sammanfattning till en kanal
//   APP_URL              – valfri, länk till plattformsvyn i mejlet
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY – sätts automatiskt
// Driftsätt utan JWT-kontroll, funktionen kontrollerar CRON_SECRET själv:
//   npm run build:server && supabase functions deploy morning-report --no-verify-jwt
//
// Integritet: rapporten innehåller jobbnummer och teknikernas förnamn, aldrig kundens namn,
// adress eller telefon. Kunddata läses in för kontrollerna men lämnar aldrig funktionen.
// OBS: oprövad mot ett riktigt Supabase-projekt, Resend-konto och Slack. Testa med dryRun först.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import {
  assembleOrgs,
  buildMorningReport,
  LOOKBACK,
  reportSubject,
  reportToChat,
  reportToMarkdown,
  since,
} from './report.bundle.js';
import { hasSecret, json } from '../_shared/security.ts';

type Rows = Record<string, Record<string, unknown>[]>;

const TZ = 'Europe/Stockholm';
const PAGE = 1000; // Supabase lämnar högst 1000 rader per anrop.

/** Dagens datum och timme i Stockholm, oberoende av serverns tidszon. */
function stockholmNow(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

type Query = { range: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }> };

/** Hämtar alla rader, sida för sida. */
async function all(make: () => Query): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < PAGE) return rows;
  }
}

async function loadRows(db: SupabaseClient, today: string): Promise<Rows> {
  const jobsSince = since(today, LOOKBACK.jobsDays);
  const [organizations, technicians, jobTypes, jobs, appEvents, planRuns, travelLegs] = await Promise.all([
    all(() => db.from('organizations').select('id, name, settings, partners, seq').order('id')),
    all(() => db.from('technicians').select('*').order('org_id').order('id')),
    all(() => db.from('job_types').select('*').order('org_id').order('id')),
    // Öppna jobb, plus avslutade och avbokade som har ändrats nyligen (historik för kontrollerna).
    all(() =>
      db
        .from('jobs')
        .select('*')
        .or(`status.in.(ny,planerad,pagar),updated_at.gte.${jobsSince}`)
        .order('org_id')
        .order('id'),
    ),
    all(() =>
      db
        .from('app_events')
        .select('org_id, at, level, code, message, version, context')
        .gte('at', since(today, LOOKBACK.eventsDays))
        .order('id'),
    ),
    all(() =>
      db
        .from('plan_runs')
        .select('org_id, at, ms, planned, unplanned, travel_min')
        .gte('at', since(today, LOOKBACK.planRunsDays))
        .order('id'),
    ),
    all(() =>
      db
        .from('travel_legs')
        .select('leg, min, km')
        .gte('fetched_at', since(today, LOOKBACK.travelLegsDays))
        .order('org_id')
        .order('leg'),
    ),
  ]);
  return { organizations, technicians, jobTypes, jobs, appEvents, planRuns, travelLegs };
}

/** Ett utskick som misslyckas ska inte fälla rapporten. Svarar med en rad om hur det gick. */
async function attempt(label: string, send: () => Promise<Response | string>): Promise<string> {
  try {
    const r = await send();
    if (typeof r === 'string') return `${label}: ${r}`;
    return r.ok ? `${label}: skickat` : `${label}: fel ${r.status} ${(await r.text()).slice(0, 200)}`;
  } catch (e) {
    return `${label}: fel ${e instanceof Error ? e.message : String(e)}`;
  }
}

const TIMEOUT = 10_000;

function sendEmail(subject: string, text: string): Promise<string> {
  const key = Deno.env.get('RESEND_API_KEY');
  const to = Deno.env.get('REPORT_EMAIL_TO');
  const from = Deno.env.get('REPORT_EMAIL_FROM');
  return attempt('mejl', async () => {
    if (!key || !to || !from) return 'inte konfigurerat';
    return await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: to.split(',').map((s) => s.trim()), subject, text }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  });
}

function sendSlack(text: string): Promise<string> {
  const url = Deno.env.get('SLACK_WEBHOOK_URL');
  return attempt('slack', async () => {
    if (!url) return 'inte konfigurerat';
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  });
}

/** Rätt nyckel: CRON_SECRET om den är satt, annars den som databasen har i Vault. */
async function authorized(req: Request, db: SupabaseClient): Promise<boolean> {
  if (Deno.env.get('CRON_SECRET')) return hasSecret(req, 'CRON_SECRET');
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  const { data, error } = await db.rpc('check_cron_secret', { p_secret: auth.slice(7) });
  return !error && data === true;
}

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  if (!(await authorized(req, db))) return json({ error: 'Obehörig' }, 401);
  const body = (await req.json().catch(() => ({}))) as { force?: boolean; dryRun?: boolean };
  const now = new Date();
  const { date: today, hour } = stockholmNow(now);

  // Cron körs både 03:30 och 04:30 UTC, så att rapporten kommer 05:30 svensk tid både vinter och
  // sommar. Den körning som inte landar på kl 05 i Stockholm hoppar över.
  if (!body.force && !body.dryRun && hour !== 5) return json({ skipped: `kl ${hour} i Stockholm` });

  try {
    if (!body.dryRun && !body.force) {
      // Redan skickad idag (t.ex. om cron körde två gånger): gör ingenting.
      const { data, error } = await db.from('daily_reports').select('date').eq('date', today).maybeSingle();
      if (error) throw error;
      if (data) return json({ skipped: 'redan skickad idag' });
    }

    const started = Date.now();
    const rows = await loadRows(db, today);
    const report = buildMorningReport(assembleOrgs(rows), today, now);
    const ms = Date.now() - started;
    if (body.dryRun) return json({ ms, report });

    const { error } = await db
      .from('daily_reports')
      .upsert({ date: today, generated_at: report.generatedAt, report, build_ms: ms });
    if (error) throw error;

    const appUrl = Deno.env.get('APP_URL') ?? undefined;
    const text = reportToMarkdown(report) + (appUrl ? `\n\nPlattformsvyn: ${appUrl}\n` : '');
    const results = await Promise.all([
      sendEmail(reportSubject(report), text),
      sendSlack(reportToChat(report, appUrl)),
    ]);
    await db.from('daily_reports').update({ delivery: results }).eq('date', today);
    return json({ date: today, ms, orgs: report.totals.orgs, top: report.top.length, delivery: results });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('morning-report', message);
    // En rapport som uteblir ska märkas. Försök säga till i samma kanaler.
    const note = `Morgonrapporten ${today} kunde inte skapas: ${message}`;
    await Promise.all([sendEmail(`Fältplan morgonrapport ${today}: fel`, note), sendSlack(note)]);
    return json({ error: message }, 500);
  }
});
