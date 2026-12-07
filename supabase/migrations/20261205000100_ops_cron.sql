-- Fältplan: schemalagda jobb för plattformen. Kräver pg_cron och pg_net (Database → Extensions).
--
-- Före första körningen, i SQL-editorn (värdena hör inte hemma i en migration):
--   select vault.create_secret('https://<projekt>.supabase.co', 'project_url');
--   select vault.create_secret('<samma värde som CRON_SECRET>', 'cron_secret');

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Anropar morning-report. Hemligheterna läses ur Vault vid varje körning.
create function public.call_morning_report() returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/morning-report',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
$$;

revoke execute on function public.call_morning_report() from public;

-- pg_cron räknar i UTC. 03:30 UTC är 05:30 sommartid och 04:30 UTC är 05:30 vintertid.
-- Båda körs, och funktionen hoppar över den som inte landar på kl 05 i Stockholm.
select cron.schedule('morgonrapport', '30 3,4 * * *', 'select public.call_morning_report()');

-- Rensning av gamla loggar, varje natt kl 02 UTC.
select cron.schedule('rensa-loggar', '0 2 * * *', 'select public.prune_telemetry()');
