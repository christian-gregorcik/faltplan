-- Fältplan: drift och övervakning för plattformen (leverantören).
-- Felloggen och planeringskörningarna från varje firmas app, delade restider, behörigheter som
-- går ut, och en ögonblicksbild per dag av morgonrapporten.
--
-- Integritet: plattformens personal läser loggar och rapporter, aldrig firmornas jobb eller kunder.
-- Kunddata läses bara av serverfunktionen morning-report (servicenyckeln) och lämnar den aldrig.

-- ---------- Behörigheter som går ut ----------

-- Datum per behörighet, t.ex. {"el": "2027-03-31"}. Saknas en behörighet gäller den tills vidare.
alter table public.technicians add column skill_expiry jsonb not null default '{}'::jsonb
  check (jsonb_typeof(skill_expiry) = 'object');

-- ---------- Plattformens personal ----------

-- Läggs till för hand i SQL-editorn: insert into platform_admins (user_id) values ('...');
create table public.platform_admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now()
);

create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid())
$$;

alter table public.platform_admins enable row level security;
create policy padmin_read on public.platform_admins for select using (user_id = auth.uid());

-- ---------- Felloggen ----------

create type public.event_level as enum ('error', 'warning', 'info');

create table public.app_events (
  id        bigint generated always as identity primary key,
  org_id    uuid not null references public.organizations(id) on delete cascade,
  user_id   uuid default auth.uid() references auth.users(id) on delete set null,
  at        timestamptz not null default now(),
  level     public.event_level not null,
  code      text not null check (code ~ '^[a-z0-9_]{1,64}$'),
  message   text not null check (length(message) <= 500),
  version   text check (length(version) <= 32),
  context   jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object' and length(context::text) <= 2000)
);

create index app_events_org_at_idx on public.app_events (org_id, at desc);
create index app_events_at_idx on public.app_events (at desc);

-- Planerarens körningar: hur lång tid de tar och hur mycket som blev planerat.
create table public.plan_runs (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references public.organizations(id) on delete cascade,
  at          timestamptz not null default now(),
  ms          integer not null check (ms >= 0),
  planned     integer not null check (planned >= 0),
  unplanned   integer not null check (unplanned >= 0),
  travel_min  integer not null check (travel_min >= 0)
);

create index plan_runs_org_at_idx on public.plan_runs (org_id, at desc);

-- En trasig app i en loop ska inte kunna fylla tabellen. Högst 120 rader per firma och minut.
create function public.limit_telemetry() returns trigger
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  execute format('select count(*) from public.%I where org_id = $1 and at > now() - interval ''1 minute''', tg_table_name)
    into n using new.org_id;
  if n >= 120 then
    raise exception 'För många loggrader från samma firma' using errcode = '54000';
  end if;
  return new;
end $$;

create trigger app_events_limit before insert on public.app_events
  for each row execute function public.limit_telemetry();
create trigger plan_runs_limit before insert on public.plan_runs
  for each row execute function public.limit_telemetry();

alter table public.app_events enable row level security;
alter table public.plan_runs  enable row level security;

-- Alla i firman får logga, bara för sin egen firma och som sig själva.
create policy events_insert on public.app_events for insert
  with check (public.is_member(org_id) and user_id = auth.uid() and at <= now() + interval '5 minutes');
-- Firmans planerare och plattformens personal ser loggen.
create policy events_read on public.app_events for select
  using (public.can_plan(org_id) or public.is_platform_admin());

create policy runs_insert on public.plan_runs for insert
  with check (public.is_member(org_id) and at <= now() + interval '5 minutes');
create policy runs_read on public.plan_runs for select
  using (public.can_plan(org_id) or public.is_platform_admin());

-- ---------- Delade restider ----------

-- Sträckor som firmans app redan har köpt från Google. Läses av appen vid start och av
-- morgonrapporten, så att samma sträcka inte betalas två gånger och rapporten räknar som appen.
-- leg = "lat,lng|lat,lng" med fyra decimaler (cirka 10 meter).
create table public.travel_legs (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  leg         text not null check (leg ~ '^-?\d+\.\d{4},-?\d+\.\d{4}\|-?\d+\.\d{4},-?\d+\.\d{4}$'),
  min         real not null check (min >= 0),
  km          real not null check (km >= 0),
  fetched_at  timestamptz not null default now(),
  primary key (org_id, leg)
);

alter table public.travel_legs enable row level security;
create policy legs_read  on public.travel_legs for select using (public.is_member(org_id));
create policy legs_write on public.travel_legs for insert with check (public.is_member(org_id));
create policy legs_update on public.travel_legs for update using (public.is_member(org_id)) with check (public.is_member(org_id));

-- ---------- Morgonrapporten ----------

-- En rad per dag. Skrivs bara av serverfunktionen (servicenyckeln går förbi RLS).
create table public.daily_reports (
  date          date primary key,
  generated_at  timestamptz not null,
  build_ms      integer,
  report        jsonb not null,
  delivery      jsonb not null default '[]'::jsonb
);

alter table public.daily_reports enable row level security;
create policy reports_read on public.daily_reports for select using (public.is_platform_admin());

-- ---------- Rensning ----------

-- Loggar och rapporter sparas i 90 dagar respektive ett år. Körs varje natt (se *_ops_cron.sql).
create function public.prune_telemetry() returns void
language sql security definer set search_path = public as $$
  delete from public.app_events where at < now() - interval '90 days';
  delete from public.plan_runs where at < now() - interval '90 days';
  delete from public.travel_legs where fetched_at < now() - interval '180 days';
  delete from public.daily_reports where date < current_date - 365;
$$;

revoke execute on function public.prune_telemetry() from public;
