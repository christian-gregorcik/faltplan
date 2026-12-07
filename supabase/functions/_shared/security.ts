// Delat av Edge Functions: kontroll av hemliga nycklar, inloggning och CORS.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';

/** Jämför i konstant tid, så att nyckeln inte kan gissas fram tecken för tecken via svarstiden. */
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Sant om anropet bär rätt hemlighet i `Authorization: Bearer <hemlighet>`. Saknas hemligheten nekas allt. */
export function hasSecret(req: Request, name: string): boolean {
  const secret = Deno.env.get(name);
  return !!secret && sameSecret(req.headers.get('Authorization') ?? '', `Bearer ${secret}`);
}

/** Den inloggade användaren bakom anropet, med en klient som har användarens egna rättigheter. */
export async function caller(req: Request): Promise<{ userId: string; db: SupabaseClient } | null> {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  // Den publika nyckeln räcker inte: getUser kräver en inloggad användares token.
  const { data } = await db.auth.getUser(auth.slice(7));
  return data?.user ? { userId: data.user.id, db } : null;
}

/**
 * Får användaren arbeta åt firman? Ja om hen är med i den, eller arbetar hos leverantören och
 * firman har gett tillgång just nu. Databasen avgör, med samma regler som för allt annat.
 */
export async function canActFor(
  who: { userId: string; db: SupabaseClient },
  orgId: string,
): Promise<boolean> {
  const { data: member } = await who.db
    .from('memberships')
    .select('org_id')
    .eq('user_id', who.userId)
    .eq('org_id', orgId)
    .maybeSingle();
  if (member) return true;
  const { data: access } = await who.db.rpc('has_support_access', { org: orgId });
  return access === true;
}

/**
 * CORS för anrop från appen. ALLOWED_ORIGINS är en kommaseparerad lista med appens adresser.
 * Utan den svarar funktionen bara anrop som inte kommer från en webbläsare.
 */
export function corsFor(req: Request): Record<string, string> {
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.get('Origin') ?? '';
  return {
    ...(allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
