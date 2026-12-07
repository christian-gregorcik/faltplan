-- Medlemmar: firmans administratör bjuder in tekniker och planerare och tar bort dem som slutat.
--
-- Inbjudan görs av Edge Function invite-member, eftersom bara servicenyckeln kan skapa konton.
-- Listan och borttagningen görs direkt från appen, skyddade av reglerna nedan.

-- 1. Listan över firmans medlemmar, med e-post. E-posten ligger i auth.users, som appen inte når,
--    så funktionen lämnar ut den bara till firmans administratör.
create or replace function public.org_members(p_org uuid)
returns table (user_id uuid, email text, role public.member_role, tech_id text,
               invited_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if coalesce(public.my_role(p_org) <> 'admin', true) then raise exception 'Bara firmans administratör'; end if;
  return query
    select m.user_id, u.email::text, m.role, m.tech_id, m.created_at, u.last_sign_in_at
    from public.memberships m join auth.users u on u.id = m.user_id
    where m.org_id = p_org
    order by m.role, u.email;
end $$;
revoke execute on function public.org_members(uuid) from public, anon;
grant execute on function public.org_members(uuid) to authenticated;

-- 2. Ett befintligt konto slås upp på e-post. Bara servicenyckeln (invite-member) får göra det,
--    annars kunde vem som helst ta reda på vilka adresser som har konto.
create or replace function public.user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = auth as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1
$$;
revoke execute on function public.user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.user_id_by_email(text) to service_role;

-- 3. En firma får aldrig bli utan administratör. Då kan ingen längre bjuda in eller ta bort folk.
--    När hela firman tas bort följer medlemmarna med, och då gäller inte spärren.
create or replace function public.keep_an_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin'
     and (tg_op = 'DELETE' or new.role <> 'admin' or new.org_id <> old.org_id)
     and exists (select 1 from public.organizations where id = old.org_id)
     and not exists (
       select 1 from public.memberships
       where org_id = old.org_id and role = 'admin' and user_id <> old.user_id
     )
  then
    raise exception 'Firman måste ha minst en administratör';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists memberships_keep_admin on public.memberships;
create trigger memberships_keep_admin before update or delete on public.memberships
  for each row execute function public.keep_an_admin();

-- 4. En tekniker kopplas till en tekniker som finns i firman, aldrig till någon annans.
create or replace function public.check_member_tech() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tech_id is not null and not exists (
    select 1 from public.technicians where org_id = new.org_id and id = new.tech_id
  ) then
    raise exception 'Teknikern finns inte i firman';
  end if;
  return new;
end $$;
drop trigger if exists memberships_check_tech on public.memberships;
create trigger memberships_check_tech before insert or update on public.memberships
  for each row execute function public.check_member_tech();
