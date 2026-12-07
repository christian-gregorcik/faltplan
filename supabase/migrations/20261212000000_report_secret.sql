-- Morgonrapportens nyckel utan att någon behöver se den.
--
-- pg_cron anropar morning-report med nyckeln cron_secret ur Vault. Förut behövde samma värde
-- också läggas in som CRON_SECRET hos funktionen, och då måste en människa hantera nyckeln.
-- Nu skapar databasen en slumpad nyckel själv, och funktionen frågar databasen om nyckeln stämmer.
-- Bara servicenyckeln får fråga.

create extension if not exists pgcrypto;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret');
  end if;
exception when undefined_function or invalid_schema_name then
  -- pgcrypto i schemat public (lokal Postgres): samma sak utan schemanamnet.
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(encode(gen_random_bytes(32), 'hex'), 'cron_secret');
  end if;
end $$;

create or replace function public.check_cron_secret(p_secret text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(length(p_secret) >= 32, false) and exists (
    select 1 from vault.decrypted_secrets where name = 'cron_secret' and decrypted_secret = p_secret
  )
$$;
revoke execute on function public.check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text) to service_role;
