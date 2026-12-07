-- Fältplan: schema för Supabase (Postgres 15+).
-- Ett konto (organisation) per installationsfirma. Alla tabeller har org_id och skyddas med RLS.
-- Roller: admin och planerare får ändra allt, tekniker ser sitt bolag och uppdaterar sina jobb via RPC.

create extension if not exists pgcrypto;

create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  settings    jsonb not null default '{}'::jsonb,
  partners    text[] not null default '{}',
  seq         integer not null default 0,
  created_at  timestamptz not null default now()
);

create type public.member_role as enum ('admin', 'planerare', 'tekniker');

create table public.memberships (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        public.member_role not null default 'tekniker',
  tech_id     text,
  created_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table public.technicians (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  id          text not null,
  name        text not null,
  color       text not null default '#2e6f8e',
  phone       text,
  skills      text[] not null default '{}',
  home        jsonb not null,
  work_start  smallint not null default 420 check (work_start between 0 and 1440),
  work_end    smallint not null default 960 check (work_end between 0 and 1440),
  work_days   smallint[] not null default '{1,2,3,4,5}',
  absences    date[] not null default '{}',
  active      boolean not null default true,
  google_calendar_id text,
  updated_at  timestamptz not null default now(),
  primary key (org_id, id),
  check (work_end > work_start)
);

create table public.job_types (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  id          text not null,
  name        text not null,
  short       text not null,
  icon        text not null default '🧰',
  color       text not null default '#555f66',
  skills      text[] not null default '{}',
  crew        smallint not null default 1 check (crew in (1, 2)),
  tasks       jsonb not null default '[]'::jsonb,
  checklist   jsonb not null default '[]'::jsonb,
  description text,
  sort        smallint not null default 0,
  primary key (org_id, id)
);

create type public.job_status as enum ('ny', 'planerad', 'pagar', 'klar', 'avbokad');

create table public.jobs (
  org_id            uuid not null references public.organizations(id) on delete cascade,
  id                text not null,
  ref               text not null,
  type_id           text not null,
  title             text,
  customer          jsonb not null,
  address           jsonb not null,
  tasks             jsonb not null default '[]'::jsonb,
  manual_minutes    integer check (manual_minutes is null or manual_minutes > 0),
  crew              smallint not null default 1 check (crew in (1, 2)),
  priority          smallint not null default 2 check (priority between 1 and 3),
  earliest          date,
  deadline          date,
  time_window       jsonb,
  partner           text,
  notes             text,
  status            public.job_status not null default 'ny',
  locked            boolean not null default false,
  pin               jsonb,
  preferred_tech_id text,
  assignment        jsonb,
  unplanned_reason  text,
  checklist         jsonb not null default '{}'::jsonb,
  log               jsonb not null default '[]'::jsonb,
  photos            jsonb not null default '[]'::jsonb,
  started_at        timestamptz,
  finished_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, ref),
  foreign key (org_id, type_id) references public.job_types(org_id, id)
);

create index jobs_status_idx on public.jobs (org_id, status);
create index jobs_assignment_idx on public.jobs using gin (assignment jsonb_path_ops);

-- Ett besök per rad: underlag för teknikerns dag, rapporter och kalendersynk.
create view public.visits with (security_invoker = true) as
select
  j.org_id,
  j.id as job_id,
  j.ref,
  j.status,
  v.part,
  v.parts,
  v.date,
  v.start as start_min,
  v."end" as end_min,
  v."techIds" as tech_ids,
  j.customer,
  j.address,
  j.type_id
from public.jobs j
cross join lateral jsonb_to_recordset(coalesce(j.assignment -> 'visits', '[]'::jsonb))
  as v(part int, parts int, date date, start int, "end" int, "techIds" text[]);

-- updated_at
create function public.touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger jobs_touch before update on public.jobs for each row execute function public.touch();
create trigger technicians_touch before update on public.technicians for each row execute function public.touch();

-- ---------- Behörighet ----------

create function public.my_role(org uuid) returns public.member_role
language sql stable security definer set search_path = public as $$
  select role from public.memberships where org_id = org and user_id = auth.uid()
$$;

create function public.is_member(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships where org_id = org and user_id = auth.uid())
$$;

create function public.can_plan(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role(org) in ('admin', 'planerare'), false)
$$;

alter table public.organizations enable row level security;
alter table public.memberships   enable row level security;
alter table public.technicians   enable row level security;
alter table public.job_types     enable row level security;
alter table public.jobs          enable row level security;

create policy org_read   on public.organizations for select using (public.is_member(id));

create policy mem_read   on public.memberships for select using (public.is_member(org_id));
create policy mem_admin  on public.memberships for all using (public.my_role(org_id) = 'admin') with check (public.my_role(org_id) = 'admin');

create policy tech_read  on public.technicians for select using (public.is_member(org_id));
create policy tech_write on public.technicians for all using (public.can_plan(org_id)) with check (public.can_plan(org_id));

create policy type_read  on public.job_types for select using (public.is_member(org_id));
create policy type_write on public.job_types for all using (public.can_plan(org_id)) with check (public.can_plan(org_id));

create policy job_read   on public.jobs for select using (public.is_member(org_id));
create policy job_write  on public.jobs for all using (public.can_plan(org_id)) with check (public.can_plan(org_id));

-- Admin och planerare ändrar inställningar, partnerlista och referensräknaren.
create policy org_write on public.organizations for update using (public.can_plan(id)) with check (public.can_plan(id));

-- ---------- RPC ----------

-- Skapar ett bolag och gör den inloggade användaren till admin.
create function public.create_organization(org_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  insert into public.organizations (name) values (org_name) returning id into new_id;
  insert into public.memberships (org_id, user_id, role) values (new_id, auth.uid(), 'admin');
  return new_id;
end $$;

-- Tekniker får bara ändra status, egenkontroll, moment, foton och logg på jobb där de är med.
create function public.tech_update_job(p_org uuid, p_job text, patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me text;
begin
  select tech_id into me from public.memberships where org_id = p_org and user_id = auth.uid();
  if me is null and not public.can_plan(p_org) then raise exception 'Ingen behörighet'; end if;
  if not public.can_plan(p_org) and not exists (
    select 1 from public.visits where org_id = p_org and job_id = p_job and me = any(tech_ids)
  ) then raise exception 'Jobbet är inte ditt'; end if;
  update public.jobs set
    status      = coalesce((patch->>'status')::public.job_status, status),
    checklist   = coalesce(patch->'checklist', checklist),
    tasks       = coalesce(patch->'tasks', tasks),
    photos      = coalesce(patch->'photos', photos),
    log         = coalesce(patch->'log', log),
    notes       = coalesce(patch->>'notes', notes),
    started_at  = coalesce((patch->>'startedAt')::timestamptz, started_at),
    finished_at = coalesce((patch->>'finishedAt')::timestamptz, finished_at)
  where org_id = p_org and id = p_job;
end $$;

grant execute on function public.create_organization(text) to authenticated;
grant execute on function public.tech_update_job(uuid, text, jsonb) to authenticated;

-- Realtid: alla enheter ser ändringar direkt.
alter publication supabase_realtime add table public.jobs, public.technicians;

-- Foton: privat bucket, en mapp per bolag.
insert into storage.buckets (id, name, public) values ('job-photos', 'job-photos', false)
on conflict (id) do nothing;
create policy photos_rw on storage.objects for all
  using (bucket_id = 'job-photos' and public.is_member(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'job-photos' and public.is_member(((storage.foldername(name))[1])::uuid));
