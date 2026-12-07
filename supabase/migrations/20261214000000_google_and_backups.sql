-- Google Kalender per firma, ett gratis tak för Googles restider, och säkerhetskopior varje natt.

-- ===================================================================================
-- 1. Google Kalender
-- ===================================================================================
--
-- Firmans administratör kopplar firmans Google-konto i appen. Funktionen google-calendar sparar
-- kontots nyckel (refresh token) här, krypterad med databasens egen hemlighet ur Vault. Ingen
-- människa ser nyckeln, och de inloggade kan bara läsa vilket konto som är kopplat.

create table if not exists public.google_links (
  org_id        uuid primary key references public.organizations(id) on delete cascade,
  email         text,
  connected_by  uuid references auth.users(id) on delete set null,
  connected_at  timestamptz not null default now(),
  token         bytea not null,
  last_sync_at  timestamptz,
  last_error    text
);
alter table public.google_links enable row level security;
drop policy if exists google_links_read on public.google_links;
create policy google_links_read on public.google_links for select using (public.is_member(org_id));
-- Nyckeln syns aldrig för de inloggade, bara vilket konto och när det synkades.
revoke all on public.google_links from anon, authenticated;
grant select (org_id, email, connected_at, last_sync_at, last_error) on public.google_links to authenticated;
grant all on public.google_links to service_role;

-- Krypteringen. pgcrypto ligger i schemat extensions i Supabase och i public lokalt.
create or replace function public.google_key() returns text
language sql stable security definer set search_path = public, extensions as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'
$$;
revoke execute on function public.google_key() from public, anon, authenticated;

create or replace function public.google_link_save(p_org uuid, p_token text, p_email text, p_user uuid)
returns void
language sql security definer set search_path = public, extensions as $$
  insert into public.google_links (org_id, email, connected_by, connected_at, token, last_error)
  values (p_org, p_email, p_user, now(), pgp_sym_encrypt(p_token, public.google_key()), null)
  on conflict (org_id) do update
    set email = excluded.email, connected_by = excluded.connected_by, connected_at = now(),
        token = excluded.token, last_error = null
$$;

create or replace function public.google_link_token(p_org uuid) returns text
language sql stable security definer set search_path = public, extensions as $$
  select pgp_sym_decrypt(token, public.google_key()) from public.google_links where org_id = p_org
$$;

create or replace function public.google_link_status(p_org uuid, p_error text) returns void
language sql security definer set search_path = public as $$
  update public.google_links
     set last_sync_at = case when p_error is null then now() else last_sync_at end,
         last_error = p_error
   where org_id = p_org
$$;

create or replace function public.google_link_drop(p_org uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.google_links where org_id = p_org;
  update public.technicians set google_calendar_id = null where org_id = p_org;
$$;

revoke execute on function public.google_link_save(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.google_link_token(uuid) from public, anon, authenticated;
revoke execute on function public.google_link_status(uuid, text) from public, anon, authenticated;
revoke execute on function public.google_link_drop(uuid) from public, anon, authenticated;
grant execute on function public.google_link_save(uuid, text, text, uuid) to service_role;
grant execute on function public.google_link_token(uuid) to service_role;
grant execute on function public.google_link_status(uuid, text) to service_role;
grant execute on function public.google_link_drop(uuid) to service_role;

-- Ett anrop till funktionen google-calendar, med databasens egen nyckel.
create or replace function public.call_google_calendar(p_body jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/google-calendar',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body    := p_body,
    timeout_milliseconds := 60000
  );
end $$;
revoke execute on function public.call_google_calendar(jsonb) from public, anon, authenticated;

-- När ett jobb ändras skickas jobbets id och de gamla besöken till funktionen, som läser jobbet
-- på nytt och rättar kalendern. Bara för firmor med kopplat Google-konto. Ett fel här får aldrig
-- stoppa själva sparandet, därför fångas allt.
create or replace function public.jobs_to_calendar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  org uuid := coalesce(new.org_id, old.org_id);
begin
  if coalesce(current_setting('faltplan.bulk', true), '') = 'on' then return null; end if;
  if not exists (select 1 from public.google_links where org_id = org) then return null; end if;
  begin
    perform public.call_google_calendar(jsonb_build_object(
      'action', 'job',
      'orgId', org,
      'jobId', coalesce(new.id, old.id),
      'oldVisits', case when tg_op = 'INSERT' then null else old.assignment -> 'visits' end
    ));
  exception when others then
    null;
  end;
  return null;
end $$;
revoke execute on function public.jobs_to_calendar() from public, anon, authenticated;

drop trigger if exists jobs_calendar on public.jobs;
create trigger jobs_calendar after insert or delete on public.jobs
  for each row execute function public.jobs_to_calendar();
drop trigger if exists jobs_calendar_update on public.jobs;
-- Bara ändringar som syns i kalendern. Checklistor, foton och loggar skickar inget.
create trigger jobs_calendar_update after update on public.jobs
  for each row when (
    old.assignment is distinct from new.assignment or old.status is distinct from new.status or
    old.customer is distinct from new.customer or old.address is distinct from new.address or
    old.tasks is distinct from new.tasks or old.notes is distinct from new.notes or
    old.ref is distinct from new.ref
  )
  execute function public.jobs_to_calendar();

-- Varje natt synkas alla kopplade firmor från början, så att inget som missats blir kvar.
create or replace function public.calendar_nightly() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.google_links) then
    perform public.call_google_calendar(jsonb_build_object('action', 'nightly'));
  end if;
end $$;
revoke execute on function public.calendar_nightly() from public, anon, authenticated;

-- ===================================================================================
-- 2. Gratis tak för Googles restider
-- ===================================================================================
--
-- Google ger 5 000 restider med trafik gratis i månaden, räknat på hela Google-kontot. Taket här
-- gäller alla firmor tillsammans och ligger under den gränsen, så att det aldrig kostar något.
-- Funktionen road-legs räknar upp med servicenyckeln. När taket är nått nekas fler, och appen
-- använder OpenStreetMap resten av månaden.

create table if not exists public.route_usage_month (
  month    date primary key,
  elements integer not null default 0
);
alter table public.route_usage_month enable row level security;
revoke all on public.route_usage_month from anon, authenticated;
grant all on public.route_usage_month to service_role;

create or replace function public.add_route_usage_month(p_elements integer, p_limit integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  m date := date_trunc('month', now() at time zone 'Europe/Stockholm')::date;
  total integer;
begin
  if p_elements <= 0 then return true; end if;
  insert into public.route_usage_month (month, elements) values (m, p_elements)
  on conflict (month) do update set elements = public.route_usage_month.elements + excluded.elements
  returning elements into total;
  if total > p_limit then
    update public.route_usage_month set elements = elements - p_elements where month = m;
    return false;
  end if;
  return true;
end $$;
revoke execute on function public.add_route_usage_month(integer, integer) from public, anon, authenticated;
grant execute on function public.add_route_usage_month(integer, integer) to service_role;

-- ===================================================================================
-- 3. Säkerhetskopior
-- ===================================================================================
--
-- Varje natt sparas en kopia av varje firmas data: inställningar, personal, jobbtyper och jobb.
-- Kopiorna sparas i 30 dagar. Firmans administratör kan ta en kopia när som helst, återställa en
-- kopia, och därefter lägga tillbaka enskilda jobb från tiden efter kopian. Före varje
-- återställning tas en kopia av läget just då, så att återställningen alltid går att ångra.
--
-- Det här skyddar mot fel i appen och misstag hos användaren. Skydd mot att hela databasen går
-- förlorad ger Supabase egna säkerhetskopior (Pro-planen), eller en export till en annan plats.

create table if not exists public.org_snapshots (
  id        bigserial primary key,
  org_id    uuid not null references public.organizations(id) on delete cascade,
  taken_at  timestamptz not null default now(),
  kind      text not null check (kind in ('natt', 'manuell', 'före återställning')),
  taken_by  uuid references auth.users(id) on delete set null,
  counts    jsonb not null,
  data      jsonb not null
);
create index if not exists org_snapshots_org_idx on public.org_snapshots (org_id, taken_at desc);
alter table public.org_snapshots enable row level security;
drop policy if exists org_snapshots_read on public.org_snapshots;
create policy org_snapshots_read on public.org_snapshots for select
  using (public.my_role(org_id) = 'admin');
-- Själva innehållet läses bara av databasens egna funktioner. Listan räcker för appen.
revoke all on public.org_snapshots from anon, authenticated;
grant select (id, org_id, taken_at, kind, counts) on public.org_snapshots to authenticated;
grant all on public.org_snapshots to service_role;
grant usage on sequence public.org_snapshots_id_seq to service_role;

-- Tar en kopia. Används av natten, av knappen i appen och före en återställning.
create or replace function public.snapshot_org(p_org uuid, p_kind text, p_by uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  d jsonb;
  new_id bigint;
begin
  select jsonb_build_object(
    'organization', (select jsonb_build_object('name', o.name, 'settings', o.settings,
                                                'partners', to_jsonb(o.partners), 'seq', o.seq)
                     from public.organizations o where o.id = p_org),
    'technicians', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.technicians t where t.org_id = p_org), '[]'),
    'job_types',   coalesce((select jsonb_agg(to_jsonb(y) order by y.id) from public.job_types y where y.org_id = p_org), '[]'),
    'jobs',        coalesce((select jsonb_agg(to_jsonb(j) order by j.id) from public.jobs j where j.org_id = p_org), '[]')
  ) into d;
  if d -> 'organization' = 'null'::jsonb then raise exception 'Firman finns inte'; end if;
  insert into public.org_snapshots (org_id, kind, taken_by, counts, data)
  values (p_org, p_kind, p_by, jsonb_build_object(
            'technicians', jsonb_array_length(d -> 'technicians'),
            'job_types', jsonb_array_length(d -> 'job_types'),
            'jobs', jsonb_array_length(d -> 'jobs')), d)
  returning id into new_id;
  return new_id;
end $$;
revoke execute on function public.snapshot_org(uuid, text, uuid) from public, anon, authenticated;

-- Natten: en kopia per firma, och rensning av kopior äldre än 30 dagar.
create or replace function public.snapshot_all() returns integer
language plpgsql security definer set search_path = public as $$
declare
  o record;
  n integer := 0;
begin
  for o in select id from public.organizations loop
    perform public.snapshot_org(o.id, 'natt', null);
    n := n + 1;
  end loop;
  delete from public.org_snapshots where taken_at < now() - interval '30 days';
  return n;
end $$;
revoke execute on function public.snapshot_all() from public, anon, authenticated;

-- Knappen "Ta en kopia nu". Bara firmans administratör, och högst en kopia i minuten.
create or replace function public.take_snapshot(p_org uuid) returns bigint
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role(p_org) is distinct from 'admin' then raise exception 'Bara administratören'; end if;
  if exists (select 1 from public.org_snapshots
              where org_id = p_org and kind = 'manuell' and taken_at > now() - interval '1 minute') then
    raise exception 'Vänta en minut mellan kopiorna';
  end if;
  return public.snapshot_org(p_org, 'manuell', auth.uid());
end $$;
revoke execute on function public.take_snapshot(uuid) from public, anon;
grant execute on function public.take_snapshot(uuid) to authenticated;

-- Återställer en kopia. Allt i firman ersätts av kopians innehåll. Svarar med id:t på kopian som
-- togs precis före, så att appen kan erbjuda att ångra eller lägga tillbaka enskilda jobb.
create or replace function public.restore_snapshot(p_id bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  s record;
  before_id bigint;
begin
  select * into s from public.org_snapshots where id = p_id;
  if not found then raise exception 'Kopian finns inte'; end if;
  if public.my_role(s.org_id) is distinct from 'admin' then raise exception 'Bara administratören'; end if;

  before_id := public.snapshot_org(s.org_id, 'före återställning', auth.uid());
  -- Kalendern rättas en gång efteråt i stället för en gång per jobb.
  perform set_config('faltplan.bulk', 'on', true);

  delete from public.jobs where org_id = s.org_id;
  delete from public.job_types where org_id = s.org_id;
  delete from public.technicians where org_id = s.org_id;

  insert into public.technicians
    select * from jsonb_populate_recordset(null::public.technicians, s.data -> 'technicians');
  insert into public.job_types
    select * from jsonb_populate_recordset(null::public.job_types, s.data -> 'job_types');
  insert into public.jobs
    select * from jsonb_populate_recordset(null::public.jobs, s.data -> 'jobs');

  update public.organizations o
     set settings = s.data -> 'organization' -> 'settings',
         partners = array(select jsonb_array_elements_text(s.data -> 'organization' -> 'partners')),
         -- Räknaren för jobbnummer går aldrig bakåt, så att ett nummer inte delas ut två gånger.
         seq = greatest(o.seq, (s.data -> 'organization' ->> 'seq')::int)
   where o.id = s.org_id;

  perform set_config('faltplan.bulk', 'off', true);
  if exists (select 1 from public.google_links where org_id = s.org_id) then
    begin
      perform public.call_google_calendar(jsonb_build_object('action', 'org', 'orgId', s.org_id));
    exception when others then null;
    end;
  end if;
  return before_id;
end $$;
revoke execute on function public.restore_snapshot(bigint) from public, anon;
grant execute on function public.restore_snapshot(bigint) to authenticated;

-- Skillnaden mellan en kopia och läget nu, jobb för jobb. Används efter en återställning för att
-- visa vad som gjordes efter kopian, så att det kan läggas tillbaka.
create or replace function public.snapshot_job_diff(p_id bigint)
returns table (job_id text, ref text, customer text, change text)
language plpgsql stable security definer set search_path = public as $$
declare
  s record;
begin
  select * into s from public.org_snapshots where id = p_id;
  if not found then raise exception 'Kopian finns inte'; end if;
  if public.my_role(s.org_id) is distinct from 'admin' then raise exception 'Bara administratören'; end if;
  return query
  with old as (
    select x ->> 'id' as id, x ->> 'ref' as ref, x -> 'customer' ->> 'name' as customer,
           x - 'updated_at' - 'created_at' as body
      from jsonb_array_elements(s.data -> 'jobs') x
  ), cur as (
    select j.id, j.ref, j.customer ->> 'name' as customer,
           to_jsonb(j) - 'updated_at' - 'created_at' as body
      from public.jobs j where j.org_id = s.org_id
  )
  select coalesce(o.id, c.id), coalesce(o.ref, c.ref), coalesce(o.customer, c.customer),
         case when c.id is null then 'saknas nu'
              when o.id is null then 'finns inte i kopian'
              else 'ändrat' end
    from old o full join cur c on c.id = o.id
   where o.id is null or c.id is null or o.body is distinct from c.body
   order by 2;
end $$;
revoke execute on function public.snapshot_job_diff(bigint) from public, anon;
grant execute on function public.snapshot_job_diff(bigint) to authenticated;

-- Lägger tillbaka valda jobb från en kopia, utan att röra något annat.
create or replace function public.restore_jobs(p_id bigint, p_job_ids text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  s record;
  n integer;
begin
  select * into s from public.org_snapshots where id = p_id;
  if not found then raise exception 'Kopian finns inte'; end if;
  if public.my_role(s.org_id) is distinct from 'admin' then raise exception 'Bara administratören'; end if;

  -- Jobbtyper som jobben behöver men som inte finns längre kommer också tillbaka.
  insert into public.job_types
    select * from jsonb_populate_recordset(null::public.job_types, s.data -> 'job_types') y
     where y.id in (select x ->> 'type_id' from jsonb_array_elements(s.data -> 'jobs') x
                     where x ->> 'id' = any (p_job_ids))
  on conflict (org_id, id) do nothing;

  -- Ett jobbnummer som redan används av ett annat jobb ger ett fel hellre än en dubblett.
  insert into public.jobs
    select * from jsonb_populate_recordset(null::public.jobs,
      (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(s.data -> 'jobs') x
        where x ->> 'id' = any (p_job_ids)))
  on conflict (org_id, id) do update set
    ref = excluded.ref, type_id = excluded.type_id, title = excluded.title, customer = excluded.customer,
    address = excluded.address, tasks = excluded.tasks, manual_minutes = excluded.manual_minutes,
    crew = excluded.crew, priority = excluded.priority, earliest = excluded.earliest,
    deadline = excluded.deadline, time_window = excluded.time_window, partner = excluded.partner,
    notes = excluded.notes, status = excluded.status, locked = excluded.locked, pin = excluded.pin,
    preferred_tech_id = excluded.preferred_tech_id, assignment = excluded.assignment,
    unplanned_reason = excluded.unplanned_reason, checklist = excluded.checklist, log = excluded.log,
    photos = excluded.photos, started_at = excluded.started_at, finished_at = excluded.finished_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.restore_jobs(bigint, text[]) from public, anon;
grant execute on function public.restore_jobs(bigint, text[]) to authenticated;

-- Schemat. pg_cron räknar i UTC: 01:15 UTC är 02:15 eller 03:15 i Stockholm, när ingen arbetar.
-- cron.schedule med ett namn som redan finns ersätter jobbet, så filen går att köra igen.
select cron.schedule('sakerhetskopia', '15 1 * * *', 'select public.snapshot_all()');
select cron.schedule('kalender-natt', '45 1 * * *', 'select public.calendar_nightly()');
