-- Firmans utgångspunkt (lager eller kontor). Tekniker med from_base börjar och slutar dagen där
-- i stället för hemma. Själva adressen ligger i organizations.settings under nyckeln base, så den
-- behöver ingen egen kolumn.
--
-- Standardvärdet false gör att alla befintliga tekniker fortsätter att utgå hemifrån, och
-- kolumnen omfattas av samma radregler som resten av tabellen.

alter table public.technicians
  add column if not exists from_base boolean not null default false;

comment on column public.technicians.from_base is
  'Börjar och slutar dagen vid firmans utgångspunkt (organizations.settings->base) i stället för hemma.';
