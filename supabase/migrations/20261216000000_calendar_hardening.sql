-- Kalendern och restiderna, efter en oberoende granskning 7 dec.
--
-- Granskningen hittade bland annat:
--  * Låset hade ingen ägare. En sen synk kunde släppa en annans lås, och två fulla synkar kunde
--    köra samtidigt.
--  * Märkningen "ska synkas" togs bort när synken började. Dog synken på vägen (tidsgräns,
--    driftsättning) blev ändringarna aldrig synkade förrän natten.
--  * Ett fel som inte går över (till exempel 400 från Google) försökte igen varje minut för alltid.
--  * En återställd säkerhetskopia tömde teknikernas kalender-id, och nästa synk skapade en andra
--    uppsättning kalendrar.
--  * Natten synkade alla firmor efter varandra i en enda körning, som kunde dö på vägen.
--  * Dagens tak för restider räknades i UTC, inte i svensk tid.

alter table public.google_links add column if not exists dirty_at timestamptz;
alter table public.google_links add column if not exists sync_token uuid;
alter table public.google_links add column if not exists attempts integer not null default 0;
alter table public.google_links add column if not exists retry_after timestamptz;

-- Märk firman. Tiden behövs för att en synk inte ska ta bort en märkning som kom under tiden.
create or replace function public.google_link_dirty(p_org uuid) returns void
language sql security definer set search_path = public as $$
  update public.google_links set dirty = true, dirty_at = now() where org_id = p_org
$$;

-- Märk firman bara om en full synk pågår. Används när några enstaka jobb skrivs medan en full synk
-- läser: den fulla synken kan ha läst jobbet innan det ändrades och skriva tillbaka det gamla.
-- Med märkningen körs en ny, färsk synk direkt efteråt.
create or replace function public.google_link_touch(p_org uuid) returns void
language sql security definer set search_path = public as $$
  update public.google_links set dirty = true, dirty_at = now()
   where org_id = p_org and sync_started > now() - interval '6 minutes'
$$;
revoke execute on function public.google_link_touch(uuid) from public, anon, authenticated;
grant execute on function public.google_link_touch(uuid) to service_role;

-- Låset har nu en ägare: den som tog det får ett id och bara det id:t släpper det. Märkningen
-- ligger kvar tills synken är klar. Sex minuter är längre än en Edge Function får leva.
drop function if exists public.google_link_begin(uuid);
create or replace function public.google_link_begin(p_org uuid) returns uuid
language sql security definer set search_path = public as $$
  update public.google_links
     set sync_started = now(), sync_token = gen_random_uuid()
   where org_id = p_org and (sync_started is null or sync_started < now() - interval '6 minutes')
  returning sync_token
$$;
revoke execute on function public.google_link_begin(uuid) from public, anon, authenticated;
grant execute on function public.google_link_begin(uuid) to service_role;

-- Klar med en full synk.
--  p_error null: allt gick bra. Märkningen tas bort, om ingen ny märkning kom under tiden.
--  p_retry:      försök igen. Efter ett fel väntar firman allt längre: 1, 2, 4 … 60 minuter, eller
--                p_delay_min om funktionen vet bättre (Googles dagstak: timmar).
-- Bara den som har låset kan skriva här.
create or replace function public.google_link_done(
  p_org uuid, p_token uuid, p_error text, p_retry boolean, p_delay_min integer default null)
returns void
language sql security definer set search_path = public as $$
  update public.google_links
     set last_sync_at = case when p_error is null then now() else last_sync_at end,
         last_error   = p_error,
         dirty        = case
                          when p_retry then true
                          when p_error is null then coalesce(dirty_at > sync_started, false) and dirty
                          else dirty
                        end,
         attempts     = case when p_error is null then 0 else attempts + 1 end,
         retry_after  = case
                          when p_error is null or not p_retry then null
                          else now() + make_interval(mins => coalesce(p_delay_min, least(60, (2 ^ least(attempts, 6))::int)))
                        end,
         sync_started = null,
         sync_token   = null
   where org_id = p_org and sync_token = p_token
$$;
revoke execute on function public.google_link_done(uuid, uuid, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.google_link_done(uuid, uuid, text, boolean, integer) to service_role;

-- Kopplas firman bort ligger kalender-id:na kvar. Kopplas samma konto in igen används samma
-- kalendrar. Är det ett annat konto finns de inte där, och funktionen skapar nya.
create or replace function public.google_link_drop(p_org uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.google_links where org_id = p_org;
$$;

-- Utlösaren: märkningen får också en tid. Annars samma som i förra migrationen.
create or replace function public.jobs_calendar_batch() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  changed jsonb;
  r record;
begin
  if coalesce(current_setting('faltplan.bulk', true), '') = 'on' then return null; end if;
  if not exists (select 1 from public.google_links) then return null; end if;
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
    begin
      if r.n > 10 then
        update public.google_links set dirty = true, dirty_at = now() where org_id = r.org_id;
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

-- Varje minut: märkta firmor som inte väntar efter ett fel och inte redan synkas.
create or replace function public.calendar_pending() returns int
language plpgsql security definer set search_path = public as $$
declare
  o uuid;
  n int := 0;
begin
  for o in
    select org_id from public.google_links
     where dirty
       and (retry_after is null or retry_after <= now())
       and (sync_started is null or sync_started < now() - interval '6 minutes')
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

-- Natten märker alla firmor. Minuten tar dem en i taget, var och en i sin egen körning, i stället
-- för alla efter varandra i en enda körning som kan dö på vägen. Ett fel som väntar räknas om.
create or replace function public.calendar_nightly() returns void
language sql security definer set search_path = public as $$
  update public.google_links set dirty = true, dirty_at = now(), retry_after = null, attempts = 0
$$;
revoke execute on function public.calendar_nightly() from public, anon, authenticated;

-- Återställning: teknikernas kalender-id ägs av servern och är inte en del av kopian. De behålls,
-- så att samma kalendrar används efteråt. Kalendern synkas en gång, genom märkningen.
create or replace function public.restore_snapshot(p_id bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  s record;
  before_id bigint;
  cals jsonb;
begin
  select * into s from public.org_snapshots where id = p_id;
  if not found then raise exception 'Kopian finns inte'; end if;
  if public.my_role(s.org_id) is distinct from 'admin' then raise exception 'Bara administratören'; end if;

  before_id := public.snapshot_org(s.org_id, 'före återställning', auth.uid());
  perform set_config('faltplan.bulk', 'on', true);

  select coalesce(jsonb_object_agg(id, google_calendar_id), '{}'::jsonb) into cals
    from public.technicians where org_id = s.org_id and google_calendar_id is not null;

  delete from public.jobs where org_id = s.org_id;
  delete from public.job_types where org_id = s.org_id;
  delete from public.technicians where org_id = s.org_id;

  insert into public.technicians
    select * from jsonb_populate_recordset(null::public.technicians, s.data -> 'technicians');
  update public.technicians t set google_calendar_id = cals ->> t.id
   where t.org_id = s.org_id and cals ? t.id;
  insert into public.job_types
    select * from jsonb_populate_recordset(null::public.job_types, s.data -> 'job_types');
  insert into public.jobs
    select * from jsonb_populate_recordset(null::public.jobs, s.data -> 'jobs');

  update public.organizations o
     set settings = s.data -> 'organization' -> 'settings',
         partners = array(select jsonb_array_elements_text(s.data -> 'organization' -> 'partners')),
         seq = greatest(o.seq, (s.data -> 'organization' ->> 'seq')::int)
   where o.id = s.org_id;

  perform set_config('faltplan.bulk', 'off', true);
  update public.google_links set dirty = true, dirty_at = now() where org_id = s.org_id;
  return before_id;
end $$;
revoke execute on function public.restore_snapshot(bigint) from public, anon;
grant execute on function public.restore_snapshot(bigint) to authenticated;

-- Dagens tak för restider räknas per svensk dag, inte per UTC-dag.
create or replace function public.add_route_usage(p_org uuid, p_elements integer, p_limit integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  total integer;
  d date := (now() at time zone 'Europe/Stockholm')::date;
begin
  insert into public.route_usage (org_id, day, elements) values (p_org, d, p_elements)
  on conflict (org_id, day) do update set elements = public.route_usage.elements + excluded.elements
  returning elements into total;
  if total > p_limit then
    update public.route_usage set elements = elements - p_elements where org_id = p_org and day = d;
    return false;
  end if;
  return true;
end $$;
revoke execute on function public.add_route_usage(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.add_route_usage(uuid, integer, integer) to service_role;
