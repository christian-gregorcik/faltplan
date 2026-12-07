-- Tvåstegsinloggning för leverantörens personal.
--
-- Plattformsadmin ser alla firmors loggar och kan gå in i en firma som har gett tillgång. Ett
-- stulet lösenord ska inte räcka för det. Därför räknas man som plattformsadmin bara när sessionen
-- är verifierad med två steg (aal2 i Supabase Auth). Med bara lösenord är man en vanlig användare.
--
-- Appen läser tabellen platform_admins direkt för att veta att den ska be om koden.

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid())
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;
