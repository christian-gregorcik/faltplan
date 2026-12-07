-- Fältplan: support. Hjälpärenden från firmorna, firmans val av när supporten får se och rätta
-- planeringen, supportens åtgärder (med ångra), meddelanden till firmorna och en revisionslogg.
--
-- Principen: firman bestämmer. Plattformens personal ser firmornas namn, kontaktperson, ärenden
-- och loggar, men firmans jobb och tekniker bara när firman har gett tillgång. Allt supporten
-- ändrar skrivs av databasen själv till support_audit, oavsett vad appen gör.

-- Jobbtyper minns när standardtiderna senast justerades efter verklig tid.
alter table public.job_types add column calibrated_at timestamptz;

-- ---------- Plattformens inställningar ----------

create table public.platform_settings (
  id          smallint primary key default 1 check (id = 1),
  name        text not null default 'Support' check (length(name) <= 80),
  phone       text not null check (length(phone) <= 40),
  email       text check (length(email) <= 120),
  hours       text not null default '' check (length(hours) <= 80),
  updated_at  timestamptz not null default now()
);

alter table public.platform_settings enable row level security;
-- Alla inloggade läser supportnumret (det sparas på telefonen och fungerar offline).
create policy psettings_read  on public.platform_settings for select using (auth.uid() is not null);
create policy psettings_write on public.platform_settings for all
  using (public.is_platform_admin()) with check (public.is_platform_admin());

-- ---------- Tillgång ----------

create table public.support_grants (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  granted_by  uuid default auth.uid() references auth.users(id) on delete set null,
  reason      text not null check (length(reason) <= 200),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz not null,
  revoked_at  timestamptz,
  -- En tillgång gäller högst en vecka. Vill firman ha mer väljer de "alltid".
  check (ends_at > starts_at and ends_at <= starts_at + interval '7 days')
);

create index support_grants_org_idx on public.support_grants (org_id, ends_at desc);

/** Firmans val: 'av', 'vid-arende' (standard) eller 'alltid'. Ligger i organizations.settings. */
create function public.support_policy(org uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select settings->>'supportAccess' from public.organizations where id = org), 'vid-arende')
$$;

/** Får den inloggade arbeta i firmans data som support just nu? */
create function public.has_support_access(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_platform_admin() and (
    public.support_policy(org) = 'alltid'
    or exists (
      select 1 from public.support_grants g
      where g.org_id = org and g.revoked_at is null and now() >= g.starts_at and now() < g.ends_at
    )
  )
$$;

alter table public.support_grants enable row level security;
-- Bara firmans admin och planerare ger eller tar tillbaka tillgång. Supporten kan aldrig ge sig själv tillgång.
create policy grants_insert on public.support_grants for insert
  with check (public.can_plan(org_id) and granted_by = auth.uid());
create policy grants_update on public.support_grants for update
  using (public.can_plan(org_id)) with check (public.can_plan(org_id));
create policy grants_read on public.support_grants for select
  using (public.is_member(org_id) or public.is_platform_admin());

-- ---------- Supportens väg in i firmans data ----------

-- Plattformen ser alla firmors namn, inställningar och kontaktperson, för att kunna ringa.
create policy org_read_platform on public.organizations for select using (public.is_platform_admin());
create policy org_support_write on public.organizations for update
  using (public.has_support_access(id)) with check (public.has_support_access(id));

create policy tech_support on public.technicians for all
  using (public.has_support_access(org_id)) with check (public.has_support_access(org_id));
create policy type_support on public.job_types for all
  using (public.has_support_access(org_id)) with check (public.has_support_access(org_id));
create policy job_support on public.jobs for all
  using (public.has_support_access(org_id)) with check (public.has_support_access(org_id));

-- Supporten får inte ändra firmans val av tillgång, även om den har tillgång.
create function public.guard_support_policy() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- auth.uid() saknas för servicenyckeln och SQL-editorn, de får ändra.
  if auth.uid() is not null and not public.is_member(new.id)
     and (new.settings->>'supportAccess') is distinct from (old.settings->>'supportAccess') then
    raise exception 'Bara firman själv kan ändra supportens tillgång' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger organizations_support_policy before update on public.organizations
  for each row execute function public.guard_support_policy();

-- ---------- Revisionslogg ----------

-- Allt supporten ändrar i en firmas data, skrivet av databasen själv. Går inte att ändra eller ta bort.
create table public.support_audit (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references public.organizations(id) on delete cascade,
  actor       uuid,
  at          timestamptz not null default now(),
  table_name  text not null,
  row_id      text not null,
  op          text not null,
  old         jsonb,
  new         jsonb
);

create index support_audit_org_idx on public.support_audit (org_id, at desc);

create function public.audit_support() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  org uuid;
  rid text;
begin
  if tg_table_name = 'organizations' then
    org := coalesce(new.id, old.id);
    rid := org::text;
  else
    org := coalesce(new.org_id, old.org_id);
    rid := coalesce(new.id, old.id);
  end if;
  -- Bara när någon utanför firman ändrar, alltså supporten.
  if auth.uid() is not null and not public.is_member(org) then
    insert into public.support_audit (org_id, actor, table_name, row_id, op, old, new)
    values (org, auth.uid(), tg_table_name, rid, tg_op,
            case when tg_op <> 'INSERT' then to_jsonb(old) end,
            case when tg_op <> 'DELETE' then to_jsonb(new) end);
  end if;
  return coalesce(new, old);
end $$;

create trigger jobs_audit after insert or update or delete on public.jobs
  for each row execute function public.audit_support();
create trigger technicians_audit after insert or update or delete on public.technicians
  for each row execute function public.audit_support();
create trigger job_types_audit after insert or update or delete on public.job_types
  for each row execute function public.audit_support();
create trigger organizations_audit after update on public.organizations
  for each row execute function public.audit_support();

alter table public.support_audit enable row level security;
create policy audit_read on public.support_audit for select
  using (public.can_plan(org_id) or public.is_platform_admin());

-- ---------- Hjälpärenden ----------

create type public.ticket_status as enum ('öppen', 'pågår', 'klar');

create table public.support_tickets (
  -- Id:t skapas i appen, så att ett ärende som skickas två gånger från kön bara blir ett.
  id          text primary key check (id ~ '^[a-z0-9-]{8,40}$'),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  from_name   text check (length(from_name) <= 80),
  category    text not null check (category in ('appen', 'jobbet', 'kalendern', 'schemat', 'annat')),
  message     text not null check (length(message) between 1 and 2000),
  job_id      text check (length(job_id) <= 40),
  job_ref     text check (length(job_ref) <= 20),
  context     jsonb not null default '{}'::jsonb
              check (jsonb_typeof(context) = 'object' and length(context::text) <= 4000),
  status      public.ticket_status not null default 'öppen',
  reply       text check (length(reply) <= 2000),
  updated_at  timestamptz not null default now()
);

create index support_tickets_org_idx on public.support_tickets (org_id, created_at desc);
create index support_tickets_open_idx on public.support_tickets (status, created_at desc) where status <> 'klar';

alter table public.support_tickets enable row level security;
create policy tickets_insert on public.support_tickets for insert
  with check (public.is_member(org_id) and created_by = auth.uid() and created_at <= now() + interval '5 minutes');
create policy tickets_read on public.support_tickets for select
  using (public.is_member(org_id) or public.is_platform_admin());
create policy tickets_update on public.support_tickets for update
  using (public.is_platform_admin()) with check (public.is_platform_admin());

create trigger support_tickets_touch before update on public.support_tickets
  for each row execute function public.touch();

-- Högst 30 ärenden per firma och timme, så att en app i en loop inte fyller inkorgen.
create function public.limit_tickets() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.support_tickets
      where org_id = new.org_id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'För många ärenden från samma firma' using errcode = '54000';
  end if;
  return new;
end $$;

create trigger support_tickets_limit before insert on public.support_tickets
  for each row execute function public.limit_tickets();

-- Firmor som valt "vid ärende" öppnar för supporten i 24 timmar när någon skickar ett ärende.
create function public.grant_on_ticket() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.support_policy(new.org_id) = 'vid-arende' then
    insert into public.support_grants (org_id, granted_by, reason, starts_at, ends_at)
    values (new.org_id, new.created_by, 'Hjälpärende: ' || left(new.message, 60), now(), now() + interval '24 hours');
  end if;
  return new;
end $$;

create trigger support_tickets_grant after insert on public.support_tickets
  for each row execute function public.grant_on_ticket();

-- ---------- Supportens åtgärder ----------

-- Det appen visar för firman: vad som gjordes, i klartext, och före/efter för att kunna ångra.
create table public.support_actions (
  id          text primary key check (id ~ '^[a-z0-9-]{8,40}$'),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  actor       uuid default auth.uid() references auth.users(id) on delete set null,
  actor_name  text not null check (length(actor_name) <= 80),
  at          timestamptz not null default now(),
  action      text not null check (action ~ '^[a-z_]{1,32}$'),
  title       text not null check (length(title) <= 200),
  changes     text[] not null default '{}',
  snapshot    jsonb not null check (length(snapshot::text) < 2000000),
  undone_at   timestamptz
);

create index support_actions_org_idx on public.support_actions (org_id, at desc);

alter table public.support_actions enable row level security;
create policy actions_insert on public.support_actions for insert
  with check (public.has_support_access(org_id) and actor = auth.uid());
create policy actions_read on public.support_actions for select
  using (public.can_plan(org_id) or public.is_platform_admin());
-- Både firman och supporten (med tillgång) kan markera en åtgärd som ångrad.
create policy actions_update on public.support_actions for update
  using (public.can_plan(org_id) or public.has_support_access(org_id))
  with check (public.can_plan(org_id) or public.has_support_access(org_id));

-- ---------- Meddelanden till firmorna ----------

create table public.support_notices (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations(id) on delete cascade,
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  at            timestamptz not null default now(),
  text          text not null check (length(text) between 1 and 1000),
  dismissed_at  timestamptz
);

create index support_notices_org_idx on public.support_notices (org_id, at desc);

alter table public.support_notices enable row level security;
create policy notices_insert on public.support_notices for insert
  with check (public.is_platform_admin() and created_by = auth.uid());
create policy notices_read on public.support_notices for select
  using (public.is_member(org_id) or public.is_platform_admin());
create policy notices_dismiss on public.support_notices for update
  using (public.is_member(org_id)) with check (public.is_member(org_id));

-- ---------- Realtid och rensning ----------

alter publication supabase_realtime add table
  public.organizations, public.job_types,
  public.support_tickets, public.support_notices, public.support_grants, public.support_actions;

-- Avslutade ärenden, gamla tillgångar och loggar sparas ett år.
create function public.prune_support() returns void
language sql security definer set search_path = public as $$
  delete from public.support_tickets where status = 'klar' and updated_at < now() - interval '1 year';
  delete from public.support_grants where ends_at < now() - interval '1 year';
  delete from public.support_actions where at < now() - interval '1 year';
  delete from public.support_notices where at < now() - interval '1 year';
  delete from public.support_audit where at < now() - interval '1 year';
$$;

revoke execute on function public.prune_support() from public;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rensa-support', '15 2 * * *', 'select public.prune_support()');
  end if;
end $$;
