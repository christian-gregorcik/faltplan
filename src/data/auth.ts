// Inloggning med Supabase Auth. Används bara när appen är kopplad till Supabase.
//
// Konton skapas inte här. Firmans administratör bjuder in sina tekniker och planerare
// (funktionen invite-member), och leverantören skapar firmans första administratör. Därför
// finns ingen knapp för att registrera sig.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Role } from '../core/sync';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Sant när appen är kopplad till Supabase. Annars är det demon, utan inloggning. */
export const hosted = !!(URL && KEY);

let client: Promise<SupabaseClient> | null = null;

/** En enda klient för hela appen, så att inloggningen delas av synken, supporten och restiderna. */
export function supabaseClient(): Promise<SupabaseClient> {
  if (!URL || !KEY) return Promise.reject(new Error('Supabase är inte inställt'));
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL, KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    }),
  );
  return client;
}

/** Vad den inloggade får göra. */
export interface Access {
  userId: string;
  email: string;
  orgId: string | null;
  role: Role | null;
  /** Teknikerns id i firman, när rollen är tekniker. */
  techId: string | null;
  /**
   * Arbetar hos leverantören och ser alla firmor. Kräver inloggning i två steg: databasen ger
   * plattformens rättigheter först efter koden (se AuthGate).
   */
  platformAdmin: boolean;
}

const ACCESS_KEY = 'faltplan:access:v1';

/**
 * Läser användarens roll. Utan nät används det som sparades senast, så att en tekniker kan
 * öppna sin dag i en källare. Rollen styr bara vad appen visar: databasen bestämmer vad som får göras.
 */
export async function loadAccess(c: SupabaseClient, userId: string, email: string): Promise<Access> {
  try {
    const [m, admin] = await Promise.all([
      c.from('memberships').select('org_id, role, tech_id').eq('user_id', userId).limit(1).maybeSingle(),
      // Själva tabellen, inte is_platform_admin(): den svarar nej tills tvåstegsinloggningen är gjord.
      c.from('platform_admins').select('user_id').eq('user_id', userId).maybeSingle(),
    ]);
    if (m.error) throw m.error;
    const access: Access = {
      userId,
      email,
      orgId: (m.data?.org_id as string) ?? null,
      role: (m.data?.role as Role) ?? null,
      techId: (m.data?.tech_id as string) ?? null,
      platformAdmin: !!admin.data,
    };
    try {
      localStorage.setItem(ACCESS_KEY, JSON.stringify(access));
    } catch {
      /* fullt eller blockerat */
    }
    return access;
  } catch (e) {
    try {
      const saved = JSON.parse(localStorage.getItem(ACCESS_KEY) ?? 'null') as Access | null;
      if (saved?.userId === userId) return saved;
    } catch {
      /* trasigt: läs från servern nästa gång */
    }
    throw e;
  }
}

/**
 * Tömmer allt appen har sparat på enheten: jobben med kunduppgifter, kön, restiderna och
 * inloggningen. Körs vid utloggning, så att nästa person på samma telefon inte ser något.
 */
export function wipeDevice() {
  for (const store of [localStorage, sessionStorage]) {
    try {
      for (const key of Object.keys(store)) {
        if (key.startsWith('faltplan:') || key.startsWith('sb-')) store.removeItem(key);
      }
    } catch {
      /* blockerat: inget att tömma */
    }
  }
}

export async function signOut() {
  try {
    const c = await supabaseClient();
    // Bara den här enheten. Andra enheter där användaren är inloggad påverkas inte.
    await c.auth.signOut({ scope: 'local' });
  } finally {
    wipeDevice();
    location.reload();
  }
}
