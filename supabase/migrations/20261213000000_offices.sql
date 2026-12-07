-- Flera kontor per firma. Kontoren ligger i organizations.settings (offices), och varje tekniker
-- kan höra till ett av dem. Saknas kontoret utgår teknikern från huvudkontoret (settings.base).
alter table public.technicians add column if not exists office_id text;
