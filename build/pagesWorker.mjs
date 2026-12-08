// Cloudflare Pages (_worker.js): sätter filtyp och säkerhetshuvuden på varje svar.
//
// Varför: filer som laddas upp via webbläsarens mappfält får ibland ingen filtyp hos Cloudflare,
// och då visar webbläsaren koden som text. Huvudena står här också, så att de gäller även när
// Pages inte läser _headers.

const TYPES = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml',
  png: 'image/png',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

const SECURITY = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob: https://*.supabase.co; font-src 'self'; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org https://router.project-osrm.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

const DEMO_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://nominatim.openstreetmap.org https://router.project-osrm.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const last = path.split('/').pop();
    const ext = !last.includes('.') ? 'html' : last.split('.').pop().toLowerCase();
    const html = ext === 'html';

    // Utan villkoren svarar servern alltid med hela filen, så att ingen fastnar med en gammal kopia.
    let req = request;
    if (html) {
      const h = new Headers(request.headers);
      h.delete('if-none-match');
      h.delete('if-modified-since');
      req = new Request(request, { headers: h });
    }

    let res = await env.ASSETS.fetch(req);
    // Okända sökvägar (t.ex. länken i ett inbjudningsmejl) visar appen.
    if (res.status === 404 && html) res = await env.ASSETS.fetch(new Request(new URL('/', url), req));

    const out = new Response(res.body, res);
    // Kända filtyper sätts alltid, så att svaret aldrig beror på hur filen laddades upp.
    if (res.ok && TYPES[ext]) out.headers.set('content-type', TYPES[ext]);
    else if (!out.headers.get('content-type')) out.headers.set('content-type', 'application/octet-stream');
    for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
    // Demon under /demo är en enda HTML-fil med skript, stil och typsnitt inbakade. Den har ingen
    // inloggning och pratar inte med Supabase, så den får en egen, snävare policy.
    if (path === '/demo' || path.startsWith('/demo/')) out.headers.set('Content-Security-Policy', DEMO_CSP);
    if (html || path === '/sw.js') out.headers.set('Cache-Control', 'no-cache');
    else if (path.startsWith('/assets/'))
      out.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    return out;
  },
};
