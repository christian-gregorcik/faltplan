-- Säkerhetsgenomgången 7 december 2026.
--
-- 1. Funktionerna som appen anropar direkt får bara köras av inloggade. Supabase ger annars alla
--    roller, även den anonyma, rätt att köra nya funktioner.
-- 2. Teknikerns ändringar stramas åt: en tekniker kan starta och avsluta jobb men inte avboka dem,
--    och loggen går bara att lägga till i. Förut kunde en tekniker skriva över hela loggen.
-- 3. Ett jobb som öppnas igen får sin sluttid nollställd. Förut låg den gamla kvar.
-- 4. En ändring från en tekniker får vara högst 2 MB, så att ingen kan fylla databasen med ett anrop.

create or replace function public.tech_update_job(p_org uuid, p_job text, patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  me text;
  planner boolean := public.can_plan(p_org);
  current_log jsonb;
begin
  if octet_length(patch::text) > 2000000 then raise exception 'Ändringen är för stor'; end if;
  select tech_id into me from public.memberships where org_id = p_org and user_id = auth.uid();
  if me is null and not planner then raise exception 'Ingen behörighet'; end if;
  if not planner and not exists (
    select 1 from public.visits where org_id = p_org and job_id = p_job and me = any(tech_ids)
  ) then raise exception 'Jobbet är inte ditt'; end if;

  if not planner then
    if patch ? 'status' and patch->>'status' not in ('pagar', 'klar') then
      raise exception 'En tekniker kan starta och avsluta jobb, inte ändra status till %', patch->>'status';
    end if;
    if patch ? 'log' then
      select log into current_log from public.jobs where org_id = p_org and id = p_job;
      if jsonb_typeof(patch->'log') <> 'array' or not (patch->'log') @> coalesce(current_log, '[]'::jsonb) then
        raise exception 'Loggen går bara att lägga till i';
      end if;
    end if;
  end if;

  update public.jobs set
    status      = coalesce((patch->>'status')::public.job_status, status),
    checklist   = coalesce(patch->'checklist', checklist),
    tasks       = coalesce(patch->'tasks', tasks),
    photos      = coalesce(patch->'photos', photos),
    log         = coalesce(patch->'log', log),
    notes       = coalesce(patch->>'notes', notes),
    -- null betyder "töm", ett saknat fält betyder "lämna som det är".
    started_at  = case when patch ? 'startedAt' then (patch->>'startedAt')::timestamptz else started_at end,
    finished_at = case when patch ? 'finishedAt' then (patch->>'finishedAt')::timestamptz else finished_at end
  where org_id = p_org and id = p_job;
end $$;

revoke execute on function public.create_organization(text) from public, anon;
revoke execute on function public.tech_update_job(uuid, text, jsonb) from public, anon;
grant execute on function public.create_organization(text) to authenticated;
grant execute on function public.tech_update_job(uuid, text, jsonb) to authenticated;

-- Funktioner som bara körs av databasen själv (triggers, cron) ska ingen kunna anropa utifrån.
revoke execute on function public.prune_telemetry() from anon, authenticated;
revoke execute on function public.prune_support() from anon, authenticated;
revoke execute on function public.call_morning_report() from anon, authenticated;

-- 5. Tak för Google-restider per firma och dag. Google tar betalt per sträcka, så en bugg eller ett
--    missbruk får aldrig kunna kosta obegränsat. Funktionen route-matrix räknar upp här med
--    servicenyckeln och nekar när taket är nått. Appen räknar då restiden från fågelvägen.
create table if not exists public.route_usage (
  org_id   uuid not null references public.organizations(id) on delete cascade,
  day      date not null,
  elements integer not null default 0,
  primary key (org_id, day)
);
alter table public.route_usage enable row level security;
drop policy if exists route_usage_read on public.route_usage;
create policy route_usage_read on public.route_usage for select using (public.is_member(org_id));

create or replace function public.add_route_usage(p_org uuid, p_elements integer, p_limit integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare total integer;
begin
  insert into public.route_usage (org_id, day, elements) values (p_org, current_date, p_elements)
  on conflict (org_id, day) do update set elements = public.route_usage.elements + excluded.elements
  returning elements into total;
  if total > p_limit then
    update public.route_usage set elements = elements - p_elements where org_id = p_org and day = current_date;
    return false;
  end if;
  return true;
end $$;
-- Bara servicenyckeln (Edge Function) får räkna upp.
revoke execute on function public.add_route_usage(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.add_route_usage(uuid, integer, integer) to service_role;
