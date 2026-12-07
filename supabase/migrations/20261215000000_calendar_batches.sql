-- Google Kalender i omgångar.
--
-- Provet i drift 7 dec: exempeldata lade in 176 jobb på en gång. Triggern skickade ett anrop per
-- jobb, 176 samtidigt, och Google svarade "Quota exceeded ... Queries per minute per user". Ett
-- besök av 233 kom aldrig fram, och den fulla synken som skulle rätta det slog i samma tak.
--
-- Nu:
--  * Triggern körs en gång per SQL-sats, inte per rad. Ändras högst tio jobb skickas de i ett
--    enda anrop. Ändras fler märks firman "behöver synkas" och tas om hand inom en minut.
--  * Ett cron-jobb varje minut synkar firmor som är märkta. Bara en synk per firma åt gången.
--  * Går en synk fel, eller hinner den inte allt, märks firman igen och försöker nästa minut.

alter table public.google_links add column if not exists dirty boolean not null default false;
alter table public.google_links add column if not exists sync_started timestamptz;

-- Klar med en synk. p_retry: firman ska synkas igen nästa minut (fel, eller mer kvar att göra).
drop function if exists public.google_link_status(uuid, text);
-- p_release: släpp synk-låset. Bara den fulla synken har låset, ändrade enstaka jobb rör det inte.
drop function if exists public.google_link_status(uuid, text, boolean);
create or replace function public.google_link_status(
  p_org uuid, p_error text, p_retry boolean default false, p_release boolean default true)
returns void
language sql security definer set search_path = public as $$
  update public.google_links
     set last_sync_at = case when p_error is null then now() else last_sync_at end,
         last_error = p_error,
         dirty = dirty or p_retry,
         sync_started = case when p_release then null else sync_started end
   where org_id = p_org
$$;
revoke execute on function public.google_link_status(uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.google_link_status(uuid, text, boolean, boolean) to service_role;

-- Tar firmans synk-lås. Falskt om en annan synk har kört de senaste tre minuterna. Låset släpps
-- av google_link_status, och efter tre minuter ändå, så att en avbruten synk aldrig låser för gott.
create or replace function public.google_link_begin(p_org uuid) returns boolean
language sql security definer set search_path = public as $$
  with took as (
    update public.google_links
       set sync_started = now(), dirty = false
     where org_id = p_org and (sync_started is null or sync_started < now() - interval '3 minutes')
    returning 1
  )
  select exists (select 1 from took)
$$;
revoke execute on function public.google_link_begin(uuid) from public, anon, authenticated;
grant execute on function public.google_link_begin(uuid) to service_role;

-- Firman ska synkas från början inom en minut.
create or replace function public.google_link_dirty(p_org uuid) returns void
language sql security definer set search_path = public as $$
  update public.google_links set dirty = true where org_id = p_org
$$;
revoke execute on function public.google_link_dirty(uuid) from public, anon, authenticated;
grant execute on function public.google_link_dirty(uuid) to service_role;

-- Den gamla triggern, en per rad.
drop trigger if exists jobs_calendar on public.jobs;
drop trigger if exists jobs_calendar_update on public.jobs;
drop function if exists public.jobs_to_calendar();

-- En gång per sats. Jobb som bara fått ny egenkontroll, foton eller logg räknas inte.
create or replace function public.jobs_calendar_batch() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  changed jsonb;
  r record;
begin
  if coalesce(current_setting('faltplan.bulk', true), '') = 'on' then return null; end if;
  if not exists (select 1 from public.google_links) then return null; end if;
  -- old_rows finns inte vid INSERT och new_rows inte vid DELETE. PL/pgSQL läser en sats först när
  -- den körs, så varje gren rör bara tabellerna som finns.
  if tg_op = 'INSERT' then
    select jsonb_agg(jsonb_build_object('org', n.org_id, 'jobId', n.id, 'oldVisits', null))
      into changed from new_rows n;
  elsif tg_op = 'DELETE' then
    select jsonb_agg(jsonb_build_object('org', o.org_id, 'jobId', o.id, 'oldVisits', o.assignment -> 'visits'))
      into changed from old_rows o;
  else
    select jsonb_agg(jsonb_build_object('org', n.org_id, 'jobId', n.id, 'oldVisits', o.assignment -> 'visits'))
      into changed
      from new_rows n join old_rows o on o.org_id = n.org_id and o.id = n.id
     where o.assignment is distinct from n.assignment or o.status is distinct from n.status or
           o.customer is distinct from n.customer or o.address is distinct from n.address or
           o.tasks is distinct from n.tasks or o.notes is distinct from n.notes or
           o.ref is distinct from n.ref;
  end if;
  if changed is null then return null; end if;

  for r in
    select (e ->> 'org')::uuid as org_id, count(*) as n,
           jsonb_agg(e - 'org') as jobs
      from jsonb_array_elements(changed) e
      join public.google_links g on g.org_id = (e ->> 'org')::uuid
     group by 1
  loop
    -- Ett fel här får aldrig stoppa själva sparandet.
    begin
      if r.n > 10 then
        update public.google_links set dirty = true where org_id = r.org_id;
      else
        perform public.call_google_calendar(
          jsonb_build_object('action', 'jobs', 'orgId', r.org_id, 'jobs', r.jobs));
      end if;
    exception when others then
      null;
    end;
  end loop;
  return null;
end $$;
revoke execute on function public.jobs_calendar_batch() from public, anon, authenticated;

drop trigger if exists jobs_calendar_insert on public.jobs;
create trigger jobs_calendar_insert after insert on public.jobs
  referencing new table as new_rows
  for each statement execute function public.jobs_calendar_batch();
drop trigger if exists jobs_calendar_update on public.jobs;
create trigger jobs_calendar_update after update on public.jobs
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.jobs_calendar_batch();
drop trigger if exists jobs_calendar_delete on public.jobs;
create trigger jobs_calendar_delete after delete on public.jobs
  referencing old table as old_rows
  for each statement execute function public.jobs_calendar_batch();

-- Varje minut: firmor som är märkta och inte redan synkas.
create or replace function public.calendar_pending() returns int
language plpgsql security definer set search_path = public as $$
declare
  o uuid;
  n int := 0;
begin
  for o in
    select org_id from public.google_links
     where dirty and (sync_started is null or sync_started < now() - interval '3 minutes')
  loop
    begin
      perform public.call_google_calendar(jsonb_build_object('action', 'org', 'orgId', o));
      n := n + 1;
    exception when others then
      null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.calendar_pending() from public, anon, authenticated;

select cron.schedule('kalender-ko', '* * * * *', 'select public.calendar_pending()');
