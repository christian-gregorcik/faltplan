// Supabase Edge Function (Deno): firmans administratör bjuder in en tekniker eller planerare.
//
// Anrop: POST { orgId, email, role: 'admin'|'planerare'|'tekniker', techId? }  med användarens token
// Svar:  { ok: true, invited: boolean }   invited är falskt när personen redan hade ett konto
// Hemligheter: ALLOWED_ORIGINS, APP_URL (dit länken i mejlet leder, t.ex. https://faltplan.pages.dev).
//
// Säkerhet:
//   - Bara firmans administratör får bjuda in. Databasen avgör, med användarens egen token.
//   - Konton skapas bara här, med servicenyckeln. Appen har ingen registrering.
//   - Finns kontot redan läggs personen bara till i firman. Svaret avslöjar inget mer än så,
//     och det får bara en administratör se.

import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { caller, corsFor, json } from '../_shared/security.ts';

const ROLES = ['admin', 'planerare', 'tekniker'] as const;
type MemberRole = (typeof ROLES)[number];
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

interface Body {
  orgId: string;
  email: string;
  role: MemberRole;
  techId: string | null;
}

function parse(raw: unknown): Body | null {
  const b = raw as Record<string, unknown> | null;
  if (!b || typeof b.orgId !== 'string' || typeof b.email !== 'string') return null;
  const email = b.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return null;
  if (!ROLES.includes(b.role as MemberRole)) return null;
  const techId = typeof b.techId === 'string' && b.techId ? b.techId : null;
  // En tekniker måste kopplas till en tekniker i firman, annars vet appen inte vems dag som ska visas.
  if (b.role === 'tekniker' && !techId) return null;
  return { orgId: b.orgId, email, role: b.role as MemberRole, techId };
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Fel metod' }, 405, cors);

  const who = await caller(req);
  if (!who) return json({ error: 'Logga in först' }, 401, cors);

  const body = parse(await req.json().catch(() => null));
  if (!body) return json({ error: 'Kontrollera e-post, roll och tekniker' }, 400, cors);

  const { data: role } = await who.db.rpc('my_role', { org: body.orgId });
  if (role !== 'admin') return json({ error: 'Bara firmans administratör kan bjuda in' }, 403, cors);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  try {
    let userId: string | null = null;
    let invited = false;
    const { data: existing } = await admin.rpc('user_id_by_email', { p_email: body.email });
    if (typeof existing === 'string') {
      userId = existing;
    } else {
      const redirectTo = Deno.env.get('APP_URL') ?? undefined;
      const { data, error } = await admin.auth.admin.inviteUserByEmail(body.email, { redirectTo });
      if (error) throw error;
      userId = data.user.id;
      invited = true;
    }

    const { error } = await admin
      .from('memberships')
      .upsert(
        { org_id: body.orgId, user_id: userId, role: body.role, tech_id: body.techId },
        { onConflict: 'org_id,user_id' },
      );
    if (error) {
      // Triggerna i databasen ger begripliga fel (okänd tekniker, sista administratören).
      const known = /Teknikern finns inte|minst en administratör/.exec(error.message);
      return json({ error: known ? error.message : 'Det gick inte att lägga till personen' }, 400, cors);
    }
    return json({ ok: true, invited }, 200, cors);
  } catch (e) {
    console.error('invite-member', e instanceof Error ? e.message : e);
    return json({ error: 'Det gick inte att skicka inbjudan' }, 500, cors);
  }
});
