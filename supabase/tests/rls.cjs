// Testar databasens behörigheter: kör alla migrationer mot en tom Postgres och prövar vad varje
// roll får göra. Kräver Postgres 15 eller senare och en databas som får tömmas.
//
//   PGHOST=/tmp PGPORT=5499 PGUSER=postgres npm run test:db
//
// Supabase-specifika delar (auth, storage, pg_cron, pg_net, Vault) ersätts med små stubbar.
// Skriptet tömmer schemat public. Kör det aldrig mot en riktig databas.
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const M = path.join(__dirname, '..', 'migrations') + '/';

// Varje rad jämförs med rls.expected.txt, som är granskad för hand. En avvikelse är ett fel.
// Kör med --update för att skriva om filen efter en avsiktlig ändring, och granska skillnaden.
const EXPECTED = path.join(__dirname, 'rls.expected.txt');
const out = [];
const print = console.log;
console.log = (...args) => {
  const line = args.join(' ');
  out.push(line);
  print(line);
};
function compare() {
  if (process.argv.includes('--update')) {
    fs.writeFileSync(EXPECTED, out.join('\n') + '\n');
    print(`\nSkrev ${EXPECTED}`);
    return;
  }
  const want = fs.readFileSync(EXPECTED, 'utf8').trimEnd().split('\n');
  const bad = want.flatMap((w, i) =>
    w === out[i] ? [] : [`  rad ${i + 1}\n    väntat: ${w}\n    fick:   ${out[i] ?? '(inget)'}`],
  );
  if (out.length > want.length) bad.push(`  ${out.length - want.length} rader för mycket`);
  if (bad.length) {
    print(`\n${bad.length} avvikelser mot rls.expected.txt:\n${bad.join('\n')}`);
    process.exit(1);
  }
  print(`\nAlla ${want.length} kontroller stämmer.`);
}
(async () => {
  const c = new Client({
    host: process.env.PGHOST ?? '/tmp',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'postgres',
    database: process.env.PGDATABASE ?? 'postgres',
  });
  if (!process.env.PGHOST) print('PGHOST saknas, försöker /tmp');
  await c.connect();
  await c.query(`drop schema if exists public cascade; create schema public; drop schema if exists auth cascade; drop schema if exists storage cascade;
    drop schema if exists cron cascade; drop schema if exists net cascade; drop schema if exists vault cascade;
    do $$ begin if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if; end $$;
    -- Som i Supabase: alla roller får rätt till nya tabeller och funktioner, och RLS sköter resten.
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on sequences to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    grant usage on schema public to anon;
    create schema auth; create table auth.users (id uuid primary key, email text, last_sign_in_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('sub', nullif(current_setting('request.jwt.claim.sub', true), ''), 'aal', coalesce(nullif(current_setting('request.jwt.claim.aal', true), ''), 'aal1')) $$;
    grant execute on function auth.jwt() to authenticated, anon;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean);
    create table storage.objects (id serial primary key, bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
    drop publication if exists supabase_realtime; create publication supabase_realtime;
    grant usage on schema public, auth, storage to authenticated; grant execute on function auth.uid() to authenticated;
    -- stubbar för pg_cron, pg_net och Vault (finns i Supabase)
    create schema cron; create table cron.job (name text, schedule text, command text);
    create function cron.schedule(n text, s text, cmd text) returns bigint language sql as $$ delete from cron.job where name = n; insert into cron.job values (n, s, cmd); select 1::bigint $$;
    create schema net; create table net.calls (url text, headers jsonb, body jsonb);
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 1000) returns bigint
      language sql as $$ insert into net.calls values (url, headers, body); select 1::bigint $$;
    create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
    create view vault.secrets as select name from vault.decrypted_secrets;
    create function vault.create_secret(secret text, name text) returns text language sql as $$ insert into vault.decrypted_secrets values (name, secret); select name $$;
    insert into vault.decrypted_secrets values ('project_url','https://x.supabase.co'),('cron_secret', repeat('ab', 32));`);
  for (const f of ['20261204000000_init.sql', '20261205000000_ops.sql']) {
    await c.query(fs.readFileSync(M + f, 'utf8'));
  }
  // pg_cron/pg_net finns inte här: kör filen utan create extension-raderna.
  await c.query(
    fs.readFileSync(M + '20261205000100_ops_cron.sql', 'utf8').replace(/create extension[^;]*;/g, ''),
  );
  await c.query(fs.readFileSync(M + '20261206000000_support.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261207000000_base.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261207000000_base.sql', 'utf8')); // ska gå att köra två gånger
  await c.query(fs.readFileSync(M + '20261208000000_security.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261208000000_security.sql', 'utf8')); // ska gå att köra två gånger
  await c.query(fs.readFileSync(M + '20261209000000_members.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261209000000_members.sql', 'utf8')); // ska gå att köra två gånger
  await c.query(fs.readFileSync(M + '20261210000000_grants.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261210000000_grants.sql', 'utf8')); // ska gå att köra två gånger
  await c.query(fs.readFileSync(M + '20261211000000_mfa.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261212000000_report_secret.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261212000000_report_secret.sql', 'utf8')); // ska gå att köra två gånger
  await c.query(fs.readFileSync(M + '20261213000000_offices.sql', 'utf8'));
  await c.query(fs.readFileSync(M + '20261213000000_offices.sql', 'utf8')); // ska gå att köra två gånger
  const last = fs.readFileSync(M + '20261214000000_google_and_backups.sql', 'utf8');
  await c.query(last);
  await c.query(last); // ska gå att köra två gånger
  const batches = fs.readFileSync(M + '20261215000000_calendar_batches.sql', 'utf8');
  await c.query(batches);
  await c.query(batches); // ska gå att köra två gånger
  const hardening = fs.readFileSync(M + '20261216000000_calendar_hardening.sql', 'utf8');
  await c.query(hardening);
  await c.query(hardening); // ska gå att köra två gånger
  console.log('Alla fjorton migrationerna kördes utan fel');

  const A = '11111111-1111-1111-1111-111111111111',
    B = '22222222-2222-2222-2222-222222222222',
    T = '33333333-3333-3333-3333-333333333333',
    P = '44444444-4444-4444-4444-444444444444',
    C = '55555555-5555-5555-5555-555555555555';
  await c.query(
    `insert into auth.users (id, email) values ($1,'a@solkraft.se'),($2,'b@elfirman.se'),($3,'t@solkraft.se'),($4,'p@leverantor.se'),($5,'c@varme.se')`,
    [A, B, T, P, C],
  );
  // Plattformens personal (P) loggar in med två steg, alla andra med bara lösenord.
  const as = async (uid, sql, params, aal = uid === P ? 'aal2' : 'aal1') => {
    await c.query('begin');
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    await c.query("select set_config('request.jwt.claim.aal', $1, true)", [aal]);
    try {
      const r = await c.query(sql, params);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback');
      return { error: e.message };
    }
  };
  const ok = (r) => (r.error ? 'NEKAS: ' + r.error : 'ok');
  const n = async (uid, sql) => {
    const r = await as(uid, sql);
    return r.error ? 'FEL ' + r.error : r.rows[0].n;
  };
  const orgA = (await as(A, `select public.create_organization('Solkraft AB') as id`)).rows[0].id;
  const orgB = (await as(B, `select public.create_organization('Elfirman AB') as id`)).rows[0].id;
  const orgC = (await as(C, `select public.create_organization('Värmefirman AB') as id`)).rows[0].id;
  await c.query(`update organizations set settings = '{"supportAccess":"av"}' where id = $1`, [orgB]);
  await c.query(`update organizations set settings = '{"supportAccess":"alltid"}' where id = $1`, [orgC]);
  await c.query(
    `insert into technicians (org_id,id,name,home) values ($1,'t1','Tova','{"text":"Strängnäs"}')`,
    [orgA],
  );
  await c.query(`insert into memberships (org_id,user_id,role,tech_id) values ($1,$2,'tekniker','t1')`, [
    orgA,
    T,
  ]);
  await c.query(`insert into platform_admins (user_id) values ($1)`, [P]);
  for (const [u, o] of [
    [A, orgA],
    [B, orgB],
    [C, orgC],
  ]) {
    await as(u, `insert into job_types (org_id,id,name,short) values ($1,'batteri','Batteri','B')`, [o]);
    await as(
      u,
      `insert into jobs (org_id,id,ref,type_id,customer,address) values ($1,'j1','J-1001','batteri','{"name":"Anna"}','{"text":"Storgatan 1"}')`,
      [o],
    );
  }
  console.log(
    'Plattformen ser firmornas namn:',
    await n(P, `select count(*)::int n from organizations`),
    '(ska vara 3)',
  );
  console.log(
    'Plattformen ser jobb före ärende  A:',
    await n(P, `select count(*)::int n from jobs where org_id='${orgA}'`),
    ' B:',
    await n(P, `select count(*)::int n from jobs where org_id='${orgB}'`),
    ' C (alltid):',
    await n(P, `select count(*)::int n from jobs where org_id='${orgC}'`),
  );
  console.log(
    'Plattformen ger sig själv tillgång:',
    ok(
      await as(
        P,
        `insert into support_grants (org_id, reason, ends_at) values ('${orgA}', 'x', now() + interval '1 hour')`,
      ),
    ),
  );
  const ticket = (id, org) =>
    `insert into support_tickets (id, org_id, category, message, context) values ('${id}', '${org}', 'jobbet', 'Jobbet syns inte', '{"version":"1.6.0"}')`;
  console.log('Teknikern skickar ärende:', ok(await as(T, ticket('ticketaaaa1', orgA))));
  console.log('Samma ärende igen från kön:', ok(await as(T, ticket('ticketaaaa1', orgA))));
  console.log('B skickar ärende (har valt av):', ok(await as(B, ticket('ticketbbbb1', orgB))));
  console.log('A skickar ärende till fel firma:', ok(await as(A, ticket('ticketaaaa2', orgB))));
  console.log(
    'Tillgångar  A:',
    await n(A, `select count(*)::int n from support_grants`),
    ' B:',
    await n(B, `select count(*)::int n from support_grants`),
  );
  console.log(
    'Plattformen ser jobb efter ärende  A:',
    await n(P, `select count(*)::int n from jobs where org_id='${orgA}'`),
    ' B:',
    await n(P, `select count(*)::int n from jobs where org_id='${orgB}'`),
  );
  console.log(
    'Plattformen ser alla ärenden:',
    await n(P, `select count(*)::int n from support_tickets`),
    ' A ser:',
    await n(A, `select count(*)::int n from support_tickets`),
    ' B ser:',
    await n(B, `select count(*)::int n from support_tickets`),
  );
  console.log(
    'Plattformen flyttar jobb hos A:',
    ok(
      await as(
        P,
        `update jobs set locked = false, notes = 'Flyttad av supporten' where org_id='${orgA}' and id='j1'`,
      ),
    ),
  );
  console.log(
    'Plattformen flyttar jobb hos B:',
    (await as(P, `update jobs set notes = 'x' where org_id='${orgB}' and id='j1' returning 1`)).rows
      ?.length ?? 'nekad',
    'rader (ska vara 0)',
  );
  console.log(
    'Plattformen ändrar A:s val av tillgång:',
    ok(await as(P, `update organizations set settings = '{"supportAccess":"alltid"}' where id='${orgA}'`)),
  );
  console.log(
    'Plattformen ändrar A:s inställningar annars:',
    ok(
      await as(P, `update organizations set settings = settings || '{"horizonDays":30}' where id='${orgA}'`),
    ),
  );
  console.log(
    'A ändrar sitt eget val:',
    ok(
      await as(
        A,
        `update organizations set settings = settings || '{"supportAccess":"vid-arende"}' where id='${orgA}'`,
      ),
    ),
  );
  console.log(
    'Revisionsloggen hos A:',
    await n(A, `select count(*)::int n from support_audit`),
    'rader. B ser:',
    await n(B, `select count(*)::int n from support_audit`),
  );
  console.log(
    'A raderar revisionsloggen:',
    (await as(A, `delete from support_audit returning 1`)).rows?.length ?? 'nekad',
    'rader (ska vara 0)',
  );
  const action = `insert into support_actions (id, org_id, actor_name, action, title, changes, snapshot) values ('actionaaaa1', '${orgA}', 'Leverantörens support', 'move_jobs', 'Flytta jobben', '{"J-1001: upplåst"}', '{}')`;
  console.log('Plattformen loggar åtgärd hos A:', ok(await as(P, action)));
  console.log(
    'Plattformen loggar åtgärd hos B:',
    ok(await as(P, action.replace('actionaaaa1', 'actionbbbb1').replace(orgA, orgB))),
  );
  console.log(
    'A läser loggen:',
    await n(A, `select count(*)::int n from support_actions`),
    ' teknikern läser:',
    await n(T, `select count(*)::int n from support_actions`),
  );
  console.log(
    'A ångrar:',
    ok(await as(A, `update support_actions set undone_at = now() where id = 'actionaaaa1'`)),
  );
  console.log(
    'Meddelande till A:',
    ok(await as(P, `insert into support_notices (org_id, text) values ('${orgA}', 'Koppla om kalendern')`)),
  );
  console.log(
    'A skickar meddelande:',
    ok(await as(A, `insert into support_notices (org_id, text) values ('${orgA}', 'x')`)),
  );
  console.log(
    'Meddelanden  A:',
    await n(A, `select count(*)::int n from support_notices`),
    ' teknikern:',
    await n(T, `select count(*)::int n from support_notices`),
    ' B:',
    await n(B, `select count(*)::int n from support_notices`),
  );
  console.log('Teknikern kvitterar:', ok(await as(T, `update support_notices set dismissed_at = now()`)));
  console.log(
    'A stänger av tillgången:',
    ok(await as(A, `update support_grants set revoked_at = now() where org_id='${orgA}'`)),
  );
  console.log(
    'Plattformen ser A:s jobb efter avstängning:',
    await n(P, `select count(*)::int n from jobs where org_id='${orgA}'`),
  );
  console.log(
    'Ärendet besvaras av plattformen:',
    ok(
      await as(
        P,
        `update support_tickets set status = 'pågår', reply = 'Vi tittar' where id = 'ticketaaaa1'`,
      ),
    ),
    ' av A:',
    (await as(A, `update support_tickets set status = 'klar' where id = 'ticketaaaa1' returning 1`)).rows
      ?.length ?? 'nekad',
    'rader',
  );
  console.log(
    'Supportnummer sätts av plattformen:',
    ok(
      await as(
        P,
        `insert into platform_settings (phone, name, hours) values ('070-174 06 50', 'Leverantören', 'Vardagar')`,
      ),
    ),
    ' av A:',
    (await as(A, `update platform_settings set phone = '1' returning 1`)).rows?.length ?? 'nekad',
    'rader',
    ' läses av teknikern:',
    await n(T, `select count(*)::int n from platform_settings`),
  );
  let stopped = 0;
  for (let i = 0; i < 32; i++) {
    const r = await as(A, ticket('loop' + String(i).padStart(6, '0'), orgA));
    if (r.error) stopped++;
  }
  console.log('32 ärenden på en timme, stoppade:', stopped);
  console.log(
    'Tillgång längre än en vecka:',
    ok(
      await as(
        A,
        `insert into support_grants (org_id, reason, ends_at) values ('${orgA}', 'x', now() + interval '30 days')`,
      ),
    ),
  );
  // Säkerhetsgenomgången: teknikerns ändringar och anonyma anrop.
  await c.query(
    `insert into jobs (org_id,id,ref,type_id,customer,address,status,assignment,log) values ($1,'j2','J-1002','batteri','{"name":"Bo"}','{"text":"Storgatan 2"}','planerad',
    '{"visits":[{"part":0,"parts":1,"date":"2026-12-08","start":480,"end":600,"techIds":["t1"]}]}', '[{"at":"2026-12-01","text":"Skapat"}]')`,
    [orgA],
  );
  const tu = (patch) =>
    as(T, `select public.tech_update_job('${orgA}', 'j2', $1::jsonb)`, [JSON.stringify(patch)]);
  console.log(
    'Teknikern startar jobbet:',
    ok(await tu({ status: 'pagar', startedAt: '2026-12-08T08:00:00Z' })),
  );
  console.log('Teknikern avbokar jobbet:', ok(await tu({ status: 'avbokad' })));
  console.log('Teknikern tömmer loggen:', ok(await tu({ log: [] })));
  console.log(
    'Teknikern lägger till i loggen:',
    ok(
      await tu({
        log: [
          { at: '2026-12-01', text: 'Skapat' },
          { at: '2026-12-08', text: 'Startat' },
        ],
      }),
    ),
  );
  console.log('Teknikern avslutar:', ok(await tu({ status: 'klar', finishedAt: '2026-12-08T10:00:00Z' })));
  console.log('Teknikern öppnar igen:', ok(await tu({ status: 'pagar', finishedAt: null })));
  console.log(
    'Sluttid efter omöppning:',
    String(
      (await c.query(`select finished_at from jobs where org_id=$1 and id='j2'`, [orgA])).rows[0].finished_at,
    ),
    '(ska vara null)',
  );
  console.log('Teknikern skickar 3 MB:', ok(await tu({ notes: 'x'.repeat(3000000) })));
  console.log(
    'Teknikern ändrar ett jobb hon inte har:',
    ok(await as(T, `select public.tech_update_job('${orgA}', 'j1', '{"notes":"x"}'::jsonb)`)),
  );
  const anon = async (sql) => {
    await c.query('begin');
    await c.query('set local role anon');
    try {
      const r = await c.query(sql);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback');
      return { error: e.message };
    }
  };
  console.log('Anonym skapar firma:', ok(await anon(`select public.create_organization('Bluff AB')`)));
  console.log(
    'Anonym kör teknikerfunktionen:',
    ok(await anon(`select public.tech_update_job('${orgA}', 'j2', '{}'::jsonb)`)),
  );
  console.log(
    'Anonym läser jobb:',
    (await anon(`select count(*)::int n from jobs`)).rows?.[0]?.n ?? 'nekad',
    '(ska vara nekad)',
  );
  console.log('Inloggad kör rensningen:', ok(await as(A, `select public.prune_support()`)));
  console.log(
    'Inloggad räknar upp restidstaket:',
    ok(await as(A, `select public.add_route_usage('${orgA}', 1, 100)`)),
  );
  const usage = (n) =>
    c.query(`select public.add_route_usage($1, $2, 100) as ok`, [orgA, n]).then((r) => r.rows[0].ok);
  console.log(
    'Restidstaket, 60 + 30 + 20 av 100:',
    await usage(60),
    await usage(30),
    await usage(20),
    ' använt:',
    (await c.query(`select elements from route_usage where org_id=$1`, [orgA])).rows[0].elements,
  );
  console.log(
    'Firman ser sin förbrukning:',
    await n(A, `select count(*)::int n from route_usage`),
    ' B ser:',
    await n(B, `select count(*)::int n from route_usage`),
  );
  await c.query(`select public.prune_support()`);
  console.log('Rensningen körs:', 'ok');

  // ---------- Tvåstegsinloggning ----------
  const p1 = (sql) => as(P, sql, undefined, 'aal1');
  console.log(
    'Plattformsadmin med bara lösenord är admin:',
    (await p1(`select public.is_platform_admin() v`)).rows[0].v,
  );
  console.log(
    '… ser firmor:',
    (await p1(`select count(*)::int n from organizations`)).rows[0].n,
    '(ska vara 0)',
  );
  console.log(
    '… ser felloggen:',
    (await p1(`select count(*)::int n from app_events`)).rows[0].n,
    '(ska vara 0)',
  );
  console.log(
    '… ser sin rad i platform_admins:',
    (await p1(`select count(*)::int n from platform_admins`)).rows[0].n,
  );
  console.log('Med två steg är hen admin:', (await as(P, `select public.is_platform_admin() v`)).rows[0].v);

  // ---------- Morgonrapportens nyckel ----------
  const secret = async (v) => (await c.query(`select public.check_cron_secret($1) ok`, [v])).rows[0].ok;
  console.log(
    'Rätt nyckel godtas:',
    await secret('ab'.repeat(32)),
    ' fel nyckel:',
    await secret('ab'.repeat(31) + 'ac'),
    ' tom:',
    await secret(''),
  );
  console.log('Inloggad provar nyckeln:', ok(await as(A, `select public.check_cron_secret('x')`)));
  const svc = (fn) =>
    c.query(`select has_function_privilege('service_role', $1, 'execute') v`, [fn]).then((r) => r.rows[0].v);
  console.log(
    'Servern får köra sina funktioner:',
    await svc('public.check_cron_secret(text)'),
    await svc('public.add_route_usage(uuid,integer,integer)'),
    await svc('public.user_id_by_email(text)'),
  );
  console.log(
    'Nycklar i valvet efter två körningar:',
    (await c.query(`select count(*)::int n from vault.decrypted_secrets where name='cron_secret'`)).rows[0].n,
  );

  // ---------- Medlemmar ----------
  const members = await as(
    A,
    `select email, role, tech_id from public.org_members('${orgA}') order by email`,
  );
  console.log(
    'Admin ser firmans medlemmar:',
    members.error ?? members.rows.map((r) => `${r.email} ${r.role} ${r.tech_id ?? '-'}`).join(', '),
  );
  console.log('Teknikern ser medlemslistan:', ok(await as(T, `select * from public.org_members('${orgA}')`)));
  console.log('Admin i B ser A:s medlemmar:', ok(await as(B, `select * from public.org_members('${orgA}')`)));
  console.log('Anonym ser medlemslistan:', ok(await anon(`select * from public.org_members('${orgA}')`)));
  console.log(
    'Inloggad slår upp konto på e-post:',
    ok(await as(A, `select public.user_id_by_email('b@elfirman.se')`)),
  );
  console.log(
    'Servicenyckeln slår upp konto:',
    (await c.query(`select public.user_id_by_email(' B@Elfirman.se ') u`)).rows[0].u === B,
  );
  console.log(
    'Admin tar bort sig själv som enda admin:',
    ok(await as(A, `delete from memberships where org_id='${orgA}' and user_id='${A}'`)),
  );
  console.log(
    'Admin gör sig själv till tekniker:',
    ok(
      await as(
        A,
        `update memberships set role='tekniker', tech_id='t1' where org_id='${orgA}' and user_id='${A}'`,
      ),
    ),
  );
  console.log(
    'Admin kopplar teknikern till okänd tekniker:',
    ok(await as(A, `update memberships set tech_id='t9' where org_id='${orgA}' and user_id='${T}'`)),
  );
  console.log(
    'Admin gör teknikern till admin:',
    ok(
      await as(
        A,
        `update memberships set role='admin', tech_id=null where org_id='${orgA}' and user_id='${T}'`,
      ),
    ),
  );
  console.log(
    'Nu kan förste admin gå:',
    ok(await as(A, `delete from memberships where org_id='${orgA}' and user_id='${A}'`)),
  );
  console.log(
    'Teknikern (nu admin) lägger till sig i firma B:',
    ok(await as(T, `insert into memberships (org_id,user_id,role) values ('${orgB}','${T}','admin')`)),
  );
  console.log(
    'Firman tas bort med sina medlemmar:',
    ok(
      await c.query(`delete from organizations where id=$1`, [orgC]).then(
        () => ({}),
        (e) => ({ error: e.message }),
      ),
    ),
  );

  // ---------- Google Kalender ----------
  const T2 = '66666666-6666-6666-6666-666666666666';
  await c.query(`insert into auth.users (id, email) values ($1, 't2@solkraft.se')`, [T2]);
  await c.query(`insert into memberships (org_id,user_id,role,tech_id) values ($1,$2,'tekniker','t1')`, [
    orgA,
    T2,
  ]);
  // T är nu admin i firma A, B är admin i firma B.
  await c.query(`select public.google_link_save($1, 'hemlig-nyckel-123', 'firma@gmail.com', $2)`, [orgA, T]);
  console.log(
    'Nyckeln sparas krypterad:',
    (await c.query(`select position('hemlig' in encode(token,'escape')) = 0 v from google_links`)).rows[0].v,
    ' servern läser den:',
    (await c.query(`select public.google_link_token($1) v`, [orgA])).rows[0].v === 'hemlig-nyckel-123',
  );
  console.log(
    'Admin ser vilket konto som är kopplat:',
    (await as(T, `select email from google_links`)).rows?.map((r) => r.email).join(',') ?? 'fel',
  );
  console.log('Admin läser nyckeln:', ok(await as(T, `select token from google_links`)));
  console.log(
    'Admin anropar nyckelfunktionen:',
    ok(await as(T, `select public.google_link_token('${orgA}')`)),
  );
  console.log('Admin i B ser A:s koppling:', await n(B, `select count(*)::int n from google_links`));
  console.log(
    'Admin sparar en egen nyckel:',
    ok(await as(T, `insert into google_links (org_id, token) values ('${orgA}', 'x')`)),
  );
  await c.query(`delete from net.calls`);
  await c.query(`update jobs set notes = 'ring först' where org_id = $1 and id = 'j2'`, [orgA]);
  await c.query(`update jobs set checklist = '{"a":true}' where org_id = $1 and id = 'j2'`, [orgA]);
  const calls = (await c.query(`select body from net.calls`)).rows;
  console.log(
    'Ändrat jobb skickas till kalendern:',
    calls.length,
    'anrop',
    calls[0]?.body.action,
    calls[0]?.body.jobs?.map((j) => j.jobId).join(','),
    '(checklistan skickar inget)',
  );
  await c.query(`delete from net.calls`);
  await c.query(`update jobs set notes = coalesce(notes,'') || '.' where org_id = $1`, [orgA]);
  console.log(
    'Flera jobb i en sparning blir ett anrop:',
    (await c.query(`select count(*)::int n from net.calls`)).rows[0].n,
    (await c.query(`select jsonb_array_length(body->'jobs') n from net.calls`)).rows[0]?.n,
    'jobb',
  );
  await c.query(`update jobs set notes = left(notes, -1) where org_id = $1`, [orgA]);
  await c.query(`delete from net.calls`);
  await c.query(
    `insert into jobs (org_id,id,ref,type_id,customer,address)
       select $1, 'm'||i, 'M-'||i, 'batteri', '{"name":"Massa"}', '{"text":"Väg 1"}' from generate_series(1,12) i`,
    [orgA],
  );
  console.log(
    'Tolv nya jobb på en gång:',
    (await c.query(`select count(*)::int n from net.calls`)).rows[0].n,
    'anrop, firman märks:',
    (await c.query(`select dirty from google_links where org_id=$1`, [orgA])).rows[0].dirty,
  );
  console.log(
    'Varje minut synkas märkta firmor:',
    (await c.query(`select public.calendar_pending() n`)).rows[0].n,
  );
  const q1 = async (sql, args = [orgA]) => (await c.query(sql, args)).rows[0];
  const lock1 = (await q1(`select public.google_link_begin($1) v`)).v;
  const lock2 = (await q1(`select public.google_link_begin($1) v`)).v;
  console.log(
    'Låset: första får ett id, andra får inget:',
    typeof lock1 === 'string',
    lock2 === null,
    ' upptagen firma tas inte av minuten:',
    (await q1(`select public.google_link_dirty($1), public.calendar_pending() n`)).n,
  );
  await c.query(`select public.google_link_done($1, gen_random_uuid(), null, false)`, [orgA]);
  console.log(
    'Fel id släpper inte låset:',
    (await q1(`select sync_started is not null v from google_links where org_id=$1`)).v,
  );
  await c.query(`select public.google_link_done($1, $2, null, false)`, [orgA, lock1]);
  console.log(
    'Märkt under synken: märkningen står kvar efteråt:',
    (await q1(`select sync_started is null and dirty v from google_links where org_id=$1`)).v,
  );
  const lock3 = (await q1(`select public.google_link_begin($1) v`)).v;
  await c.query(`select public.google_link_done($1, $2, null, false)`, [orgA, lock3]);
  console.log(
    'Klar utan ny märkning: firman är ren:',
    (await q1(`select not dirty v from google_links where org_id=$1`)).v,
  );
  const lock4 = (await q1(`select public.google_link_begin($1) v`)).v;
  await c.query(`select public.google_link_done($1, $2, 'fel', true)`, [orgA, lock4]);
  console.log(
    'Fel: låset släpps, firman väntar en minut och räknar försöken:',
    (
      await q1(
        `select sync_started is null and dirty and attempts = 1 and retry_after > now() v from google_links where org_id=$1`,
      )
    ).v,
    ' minuten hoppar över den så länge:',
    (await q1(`select public.calendar_pending() n`, [])).n,
  );
  const lock5 = (await q1(`select public.google_link_begin($1) v`)).v;
  await c.query(`select public.google_link_done($1, $2, 'fel', false)`, [orgA, lock5]);
  console.log(
    'Fel som inte går över: väntar till natten:',
    (await q1(`select retry_after is null and attempts = 2 v from google_links where org_id=$1`)).v,
  );
  await c.query(`update google_links set dirty=false where org_id=$1`, [orgA]);
  await c.query(`select public.calendar_nightly()`);
  console.log(
    'Natten märker firman och nollställer försöken:',
    (await q1(`select dirty and attempts = 0 v from google_links where org_id=$1`)).v,
  );
  await c.query(`update technicians set google_calendar_id = 'kal-t1' where org_id=$1 and id='t1'`, [orgA]);
  await c.query(`delete from jobs where org_id=$1 and id like 'm%'`, [orgA]);
  await c.query(`update google_links set dirty=false, last_error=null, attempts=0 where org_id=$1`, [orgA]);
  await c.query(`delete from net.calls`);
  await c.query(`update jobs set notes = 'x' where org_id = $1`, [orgB]);
  console.log(
    'Firma utan Google skickar inget:',
    (await c.query(`select count(*)::int n from net.calls`)).rows[0].n,
  );
  console.log(
    'Servern får köra Google-funktionerna:',
    await svc('public.google_link_save(uuid,text,text,uuid)'),
    await svc('public.google_link_token(uuid)'),
    await svc('public.google_link_begin(uuid)'),
    await svc('public.google_link_done(uuid,uuid,text,boolean,integer)'),
    await svc('public.add_route_usage_month(integer,integer)'),
  );

  // ---------- Gratis tak för restider ----------
  const month = (e) =>
    c.query(`select public.add_route_usage_month($1, 100) v`, [e]).then((r) => r.rows[0].v);
  console.log('Restider inom taket:', await month(60), await month(40), ' över taket:', await month(1));
  console.log('Inloggad räknar upp taket:', ok(await as(T, `select public.add_route_usage_month(1, 100)`)));

  // ---------- Säkerhetskopior ----------
  console.log('Natten tar en kopia per firma:', (await c.query(`select public.snapshot_all() n`)).rows[0].n);
  const snapA = (
    await c.query(`select id from org_snapshots where org_id=$1 order by id desc limit 1`, [orgA])
  ).rows[0].id;
  console.log(
    'Admin ser firmans kopior:',
    (await as(T, `select kind, counts from org_snapshots`)).rows
      ?.map((r) => `${r.kind} ${r.counts.jobs} jobb`)
      .join(', ') ?? 'fel',
  );
  console.log('Admin läser kopians innehåll direkt:', ok(await as(T, `select data from org_snapshots`)));
  console.log(
    'Admin i B ser A:s kopior:',
    await n(B, `select count(*)::int n from org_snapshots where org_id='${orgA}'`),
  );
  console.log('Teknikern återställer:', ok(await as(T2, `select public.restore_snapshot(${snapA})`)));
  console.log(
    'Admin i B återställer A:s kopia:',
    ok(await as(B, `select public.restore_snapshot(${snapA})`)),
  );
  // Efter kopian: ett nytt jobb och ett ändrat.
  await c.query(
    `insert into jobs (org_id,id,ref,type_id,customer,address) values ($1,'j9','J-1009','batteri','{"name":"Nya Nils"}','{"text":"Ny väg 9"}')`,
    [orgA],
  );
  await c.query(`update jobs set notes = 'ändrad efter kopian' where org_id=$1 and id='j2'`, [orgA]);
  await c.query(`delete from net.calls`);
  const back = await as(T, `select public.restore_snapshot(${snapA}) v`);
  console.log(
    'Admin återställer:',
    ok(back),
    ' jobb efteråt:',
    (await c.query(`select string_agg(ref, ',' order by ref) v from jobs where org_id=$1`, [orgA])).rows[0].v,
    ' anteckning:',
    (await c.query(`select notes from jobs where org_id=$1 and id='j2'`, [orgA])).rows[0].notes,
  );
  console.log(
    'Kalendern rättas en gång, inte per jobb:',
    (await c.query(`select count(*)::int n from net.calls`)).rows[0].n,
    'anrop, firman märks:',
    (await c.query(`select dirty from google_links where org_id=$1`, [orgA])).rows[0].dirty,
    ' kalendern behålls:',
    (await c.query(`select google_calendar_id from technicians where org_id=$1 and id='t1'`, [orgA])).rows[0]
      .google_calendar_id,
  );
  const beforeId = back.rows?.[0]?.v;
  const diff = await as(T, `select ref, change from public.snapshot_job_diff(${beforeId})`);
  console.log(
    'Skillnaden mot läget före:',
    diff.error ?? diff.rows.map((r) => `${r.ref} ${r.change}`).join(', '),
  );
  console.log(
    'Lägger tillbaka det nya jobbet:',
    ok(await as(T, `select public.restore_jobs(${beforeId}, array['j9'])`)),
    (await c.query(`select string_agg(ref, ',' order by ref) v from jobs where org_id=$1`, [orgA])).rows[0].v,
  );
  console.log(
    'Teknikern läser skillnaden:',
    ok(await as(T2, `select * from public.snapshot_job_diff(${beforeId})`)),
  );
  console.log(
    'Kopia nu:',
    ok(await as(T, `select public.take_snapshot('${orgA}')`)),
    ' en till direkt:',
    ok(await as(T, `select public.take_snapshot('${orgA}')`)),
  );
  console.log('Admin i B tar kopia av A:', ok(await as(B, `select public.take_snapshot('${orgA}')`)));
  console.log(
    'Schemalagt:',
    (await c.query(`select string_agg(name, ',' order by name) v from cron.job`)).rows[0].v,
  );
  await c.end();
  compare();
})().catch((e) => {
  console.error('FEL', e.message);
  process.exit(1);
});
