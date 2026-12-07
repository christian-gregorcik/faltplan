// Supabase Edge Function (Deno): restider med trafik från Google, bara för dagens färdiga rutter.
//
// Planeringen räknar med OpenStreetMap, som är gratis och utan gräns. När dagens plan är klar
// skickar appen de sträckor som teknikerna faktiskt ska köra idag, i den ordning de körs, och får
// Googles restid med trafik vid den tid de ska köra. Det blir några få sträckor per tekniker och
// dag, i stället för tusentals i en hel matris.
//
// Anrop: POST { orgId, legs: [{ from: {lat,lng}, to: {lat,lng}, depart?: ISO-tid }] } med användarens token
// Svar:  { legs: ({ min, km } | null)[] }  i samma ordning
// Hemligheter: GOOGLE_MAPS_API_KEY (bara Routes API), ALLOWED_ORIGINS.
//              ROUTE_MONTH_LIMIT, alla firmor tillsammans per månad (standard 4 000).
//              ROUTE_DAILY_LIMIT, per firma och dag (standard 300).
//
// Gratis: Google ger 5 000 rutter med trafik (Compute Routes Pro) gratis i månaden. Taket här ligger
// under det, räknas i databasen före varje anrop och gäller alla firmor tillsammans. När taket är
// nått svarar funktionen 429 och appen behåller OpenStreetMaps restider. Nyckeln finns bara här.

import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { canActFor, caller, corsFor, json } from '../_shared/security.ts';

const KEY = Deno.env.get('GOOGLE_MAPS_API_KEY') ?? '';
/** Ett tak ur en hemlighet. Ett felskrivet värde får aldrig stänga av taket, då gäller standard. */
const limit = (name: string, fallback: number) => {
  const n = Number(Deno.env.get(name) ?? fallback);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, fallback) : fallback;
};
// Taken kan sänkas med hemligheterna, aldrig höjas över standard. Googles gratismånad räknas i
// amerikansk tid. 4 000 av 5 000 ger marginal för de timmar då månaderna inte går jämnt.
const MONTH_LIMIT = limit('ROUTE_MONTH_LIMIT', 4000);
const DAILY_LIMIT = limit('ROUTE_DAILY_LIMIT', 300);
const MAX_LEGS = 60;

type P = { lat: number; lng: number };
type Leg = { from: P; to: P; depart?: string };

/** En punkt i Sverige, med lite marginal. Allt annat är fel eller missbruk. */
function inSweden(p: unknown): p is P {
  const q = p as P;
  return (
    !!q &&
    typeof q.lat === 'number' &&
    typeof q.lng === 'number' &&
    q.lat >= 55 &&
    q.lat <= 69.2 &&
    q.lng >= 10.5 &&
    q.lng <= 24.5
  );
}

/** Google kräver en avgångstid i framtiden för trafik. En passerad tid blir "om en minut". */
function departure(iso?: string): string {
  const soon = Date.now() + 60_000;
  const t = iso ? Date.parse(iso) : NaN;
  return new Date(Number.isFinite(t) && t > soon ? t : soon).toISOString();
}

const wp = (p: P) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });

async function route(leg: Leg): Promise<{ min: number; km: number } | null> {
  const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': KEY,
      'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters',
    },
    body: JSON.stringify({
      origin: wp(leg.from),
      destination: wp(leg.to),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
      departureTime: departure(leg.depart),
    }),
  });
  if (!r.ok) throw new Error(`Google ${r.status}: ${await r.text()}`);
  const body = (await r.json()) as { routes?: { duration?: string; distanceMeters?: number }[] };
  const first = body.routes?.[0];
  const sec = Number(String(first?.duration ?? '').replace('s', ''));
  if (!first || !Number.isFinite(sec)) return null;
  return { min: Math.round(sec / 6) / 10, km: Math.round((first.distanceMeters ?? 0) / 100) / 10 };
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Bara POST' }, 405, cors);
  if (!KEY) return json({ error: 'Google-restider är inte uppsatta' }, 503, cors);
  const who = await caller(req);
  if (!who) return json({ error: 'Logga in först' }, 401, cors);
  try {
    const { orgId, legs } = (await req.json()) as { orgId: unknown; legs: unknown };
    if (typeof orgId !== 'string' || !(await canActFor(who, orgId)))
      return json({ error: 'Du är inte med i den firman' }, 403, cors);
    if (
      !Array.isArray(legs) ||
      !legs.length ||
      legs.length > MAX_LEGS ||
      !legs.every((l) => inSweden((l as Leg)?.from) && inSweden((l as Leg)?.to))
    )
      return json({ error: `Högst ${MAX_LEGS} sträckor, i Sverige` }, 400, cors);

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false },
    });
    // Firmans tak per dag först, sedan det gemensamma taket per månad. Räknas före anropen.
    const { data: day } = await db.rpc('add_route_usage', {
      p_org: orgId,
      p_elements: legs.length,
      p_limit: DAILY_LIMIT,
    });
    if (day !== true) return json({ error: 'Dagens tak för Googles restider är nått' }, 429, cors);
    const { data: month } = await db.rpc('add_route_usage_month', {
      p_elements: legs.length,
      p_limit: MONTH_LIMIT,
    });
    if (month !== true) {
      // Dagens räkning ska inte bära sträckor som aldrig hämtades.
      await db.rpc('add_route_usage', { p_org: orgId, p_elements: -legs.length, p_limit: DAILY_LIMIT });
      return json({ error: 'Månadens gratis Google-restider är slut' }, 429, cors);
    }

    const out = await Promise.all(
      (legs as Leg[]).map((l) =>
        route(l).catch((e) => {
          console.error('road-legs', e instanceof Error ? e.message : String(e));
          return null;
        }),
      ),
    );
    return json({ legs: out }, 200, cors);
  } catch (e) {
    console.error('road-legs', e instanceof Error ? e.message : String(e));
    return json({ error: 'Restiderna kunde inte hämtas' }, 502, cors);
  }
});
