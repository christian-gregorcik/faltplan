-- Rättigheter på tabellnivå.
--
-- Nya Supabase-projekt ger inte längre rollerna anon och authenticated rätt till tabeller som
-- skapas med SQL. Utan den här filen nekas inloggade allt, även sin egen firma.
--
-- Principen: anonyma får ingenting. Inloggade får läsa och skriva tabellerna, och radreglerna (RLS)
-- avgör vilka rader. Tabeller som bara servern skriver i får inloggade bara läsa.

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Bara servern (servicenyckeln och databasens egna funktioner) skriver här.
revoke insert, update, delete on public.route_usage, public.daily_reports, public.platform_admins
  from authenticated;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Tabeller som läggs till senare får samma rättigheter.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
