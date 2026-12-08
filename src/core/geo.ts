import { travelCache } from './routing';
import type { Address, LatLng, Settings } from './types';

// Inbyggd ortlista så att planeringen fungerar utan nätverk och utan API-nyckel.
// Positionen är ortens mitt. För exakta adresser kan en riktig geokodare kopplas in (se geocodeOnline).
const PLACES: [string, number, number][] = [
  ['Stockholm', 59.3293, 18.0686],
  ['Solna', 59.36, 18.0009],
  ['Sundbyberg', 59.3612, 17.9715],
  ['Bromma', 59.338, 17.939],
  ['Vällingby', 59.3633, 17.8722],
  ['Spånga', 59.383, 17.899],
  ['Kista', 59.4032, 17.9443],
  ['Järfälla', 59.429, 17.835],
  ['Jakobsberg', 59.423, 17.833],
  ['Upplands Väsby', 59.5184, 17.9113],
  ['Sollentuna', 59.428, 17.951],
  ['Täby', 59.4439, 18.0687],
  ['Danderyd', 59.4, 18.03],
  ['Djursholm', 59.397, 18.088],
  ['Vallentuna', 59.5344, 18.0776],
  ['Åkersberga', 59.4794, 18.2997],
  ['Norrtälje', 59.758, 18.705],
  ['Lidingö', 59.3667, 18.15],
  ['Nacka', 59.3105, 18.1637],
  ['Gustavsberg', 59.326, 18.389],
  ['Värmdö', 59.326, 18.389],
  ['Tyresö', 59.244, 18.229],
  ['Haninge', 59.168, 18.137],
  ['Handen', 59.168, 18.137],
  ['Huddinge', 59.237, 17.9819],
  ['Botkyrka', 59.199, 17.833],
  ['Tumba', 59.199, 17.833],
  ['Södertälje', 59.1955, 17.6253],
  ['Nynäshamn', 58.9034, 17.9479],
  ['Salem', 59.2, 17.77],
  ['Ekerö', 59.291, 17.812],
  ['Sigtuna', 59.617, 17.723],
  ['Märsta', 59.6216, 17.8548],
  ['Knivsta', 59.725, 17.79],
  ['Uppsala', 59.8586, 17.6389],
  ['Enköping', 59.6361, 17.0777],
  ['Bålsta', 59.569, 17.532],
  ['Vaxholm', 59.4025, 18.351],
  ['Saltsjöbaden', 59.28, 18.3],
  ['Tullinge', 59.205, 17.903],
  ['Hallunda', 59.243, 17.825],
  ['Vårby', 59.263, 17.884],
  ['Hägersten', 59.298, 17.979],
  ['Skärholmen', 59.277, 17.907],
  ['Farsta', 59.243, 18.093],
  ['Enskede', 59.285, 18.08],
  ['Älvsjö', 59.279, 18.01],
  ['Hässelby', 59.366, 17.833],
  ['Södermalm', 59.315, 18.071],
  ['Kungsholmen', 59.332, 18.03],
  ['Östermalm', 59.338, 18.089],
  ['Vasastan', 59.345, 18.048],
  ['Västerås', 59.6099, 16.5448],
  ['Eskilstuna', 59.3666, 16.5077],
  ['Strängnäs', 59.3774, 17.0312],
  ['Mariefred', 59.259, 17.224],
  ['Nyköping', 58.753, 17.0079],
  ['Oxelösund', 58.67, 17.1],
  ['Trosa', 58.896, 17.55],
  ['Gnesta', 59.049, 17.311],
  ['Flen', 59.058, 16.588],
  ['Katrineholm', 58.9959, 16.2072],
  ['Torshälla', 59.417, 16.474],
  ['Norrköping', 58.5877, 16.1924],
  ['Linköping', 58.4108, 15.6214],
  ['Motala', 58.5371, 15.0365],
  ['Örebro', 59.2753, 15.2134],
  ['Köping', 59.514, 15.9926],
  ['Arboga', 59.394, 15.838],
  ['Hallstahammar', 59.613, 16.229],
  ['Sala', 59.92, 16.6],
  ['Fagersta', 60.004, 15.793],
  ['Avesta', 60.145, 16.168],
  ['Gävle', 60.6749, 17.1413],
  ['Falun', 60.6065, 15.6355],
  ['Borlänge', 60.4858, 15.4371],
  ['Mora', 61.007, 14.543],
  ['Hudiksvall', 61.729, 17.1036],
  ['Sundsvall', 62.3908, 17.3069],
  ['Härnösand', 62.6323, 17.9379],
  ['Örnsköldsvik', 63.2909, 18.7153],
  ['Östersund', 63.1792, 14.6357],
  ['Umeå', 63.8258, 20.263],
  ['Skellefteå', 64.7507, 20.9528],
  ['Piteå', 65.3172, 21.4794],
  ['Luleå', 65.5848, 22.1547],
  ['Kiruna', 67.8558, 20.2253],
  ['Karlstad', 59.3793, 13.5036],
  ['Göteborg', 57.7089, 11.9746],
  ['Mölndal', 57.6554, 12.0138],
  ['Partille', 57.7395, 12.1064],
  ['Lerum', 57.7705, 12.269],
  ['Kungälv', 57.8706, 11.9805],
  ['Kungsbacka', 57.4872, 12.0761],
  ['Alingsås', 57.93, 12.5334],
  ['Borås', 57.721, 12.9401],
  ['Uddevalla', 58.3498, 11.9382],
  ['Trollhättan', 58.2837, 12.2886],
  ['Skövde', 58.3912, 13.8451],
  ['Jönköping', 57.7826, 14.1618],
  ['Nässjö', 57.653, 14.697],
  ['Värnamo', 57.186, 14.04],
  ['Västervik', 57.758, 16.637],
  ['Kalmar', 56.6634, 16.3568],
  ['Växjö', 56.8777, 14.8091],
  ['Ljungby', 56.833, 13.941],
  ['Karlskrona', 56.1612, 15.5869],
  ['Visby', 57.6348, 18.2948],
  ['Halmstad', 56.6745, 12.8578],
  ['Varberg', 57.1056, 12.2508],
  ['Helsingborg', 56.0465, 12.6945],
  ['Ängelholm', 56.2428, 12.8622],
  ['Landskrona', 55.8708, 12.8302],
  ['Hässleholm', 56.159, 13.766],
  ['Kristianstad', 56.0294, 14.1567],
  ['Eslöv', 55.839, 13.303],
  ['Höör', 55.937, 13.541],
  ['Lund', 55.7047, 13.191],
  ['Kävlinge', 55.793, 13.113],
  ['Lomma', 55.672, 13.07],
  ['Staffanstorp', 55.642, 13.206],
  ['Malmö', 55.605, 13.0038],
  ['Vellinge', 55.472, 13.018],
  ['Trelleborg', 55.3751, 13.1569],
  ['Ystad', 55.4295, 13.8204],
];

// Postnummerområden (två första siffrorna) till ungefärlig mittpunkt.
const POSTAL: Record<string, [number, number, string]> = {
  '10': [59.33, 18.06, 'Stockholm'],
  '11': [59.33, 18.06, 'Stockholm'],
  '12': [59.27, 18.05, 'Söderort'],
  '13': [59.28, 18.25, 'Nacka/Värmdö'],
  '14': [59.2, 17.95, 'Huddinge/Botkyrka'],
  '15': [59.19, 17.65, 'Södertälje'],
  '16': [59.37, 17.92, 'Västerort'],
  '17': [59.39, 17.92, 'Solna/Järfälla'],
  '18': [59.45, 18.12, 'Täby/Lidingö'],
  '19': [59.53, 17.85, 'Sollentuna/Sigtuna'],
  '20': [55.6, 13.0, 'Malmö'],
  '21': [55.6, 13.0, 'Malmö'],
  '22': [55.7, 13.19, 'Lund'],
  '23': [55.45, 13.15, 'Vellinge/Trelleborg'],
  '24': [55.85, 13.4, 'Eslöv'],
  '25': [56.05, 12.7, 'Helsingborg'],
  '26': [56.15, 12.85, 'Ängelholm'],
  '27': [55.45, 14.0, 'Ystad'],
  '28': [56.15, 13.85, 'Hässleholm'],
  '29': [56.03, 14.15, 'Kristianstad'],
  '30': [56.67, 12.86, 'Halmstad'],
  '31': [57.05, 12.35, 'Varberg'],
  '33': [57.2, 13.8, 'Värnamo'],
  '34': [56.7, 14.0, 'Ljungby'],
  '35': [56.88, 14.81, 'Växjö'],
  '36': [56.85, 15.1, 'Kronoberg'],
  '37': [56.2, 15.3, 'Blekinge'],
  '38': [56.66, 16.36, 'Kalmar'],
  '39': [56.66, 16.36, 'Kalmar'],
  '40': [57.71, 11.97, 'Göteborg'],
  '41': [57.71, 11.97, 'Göteborg'],
  '42': [57.75, 11.95, 'Hisingen'],
  '43': [57.6, 12.05, 'Mölndal'],
  '44': [57.9, 12.2, 'Kungälv/Alingsås'],
  '45': [58.35, 11.94, 'Uddevalla'],
  '46': [58.3, 12.3, 'Trollhättan'],
  '50': [57.72, 12.94, 'Borås'],
  '51': [57.72, 12.94, 'Borås'],
  '52': [58.0, 13.4, 'Falköping'],
  '53': [58.5, 13.2, 'Lidköping'],
  '54': [58.39, 13.85, 'Skövde'],
  '55': [57.78, 14.16, 'Jönköping'],
  '56': [57.7, 14.4, 'Jönköping'],
  '57': [57.7, 15.2, 'Nässjö'],
  '58': [58.41, 15.62, 'Linköping'],
  '59': [58.4, 15.4, 'Östergötland'],
  '60': [58.59, 16.19, 'Norrköping'],
  '61': [58.7, 16.7, 'Nyköping'],
  '62': [57.63, 18.29, 'Gotland'],
  '63': [59.37, 16.51, 'Eskilstuna'],
  '64': [59.2, 16.7, 'Sörmland'],
  '65': [59.38, 13.5, 'Karlstad'],
  '66': [59.38, 13.5, 'Värmland'],
  '67': [59.65, 12.6, 'Arvika'],
  '68': [59.9, 13.6, 'Värmland'],
  '69': [59.33, 14.52, 'Karlskoga'],
  '70': [59.27, 15.21, 'Örebro'],
  '71': [59.45, 15.0, 'Örebro län'],
  '72': [59.61, 16.55, 'Västerås'],
  '73': [59.7, 16.2, 'Västmanland'],
  '74': [59.8, 17.4, 'Uppland'],
  '75': [59.86, 17.64, 'Uppsala'],
  '76': [59.76, 18.7, 'Norrtälje'],
  '77': [60.15, 15.9, 'Södra Dalarna'],
  '78': [60.49, 15.44, 'Borlänge'],
  '79': [60.61, 15.63, 'Falun'],
  '80': [60.67, 17.14, 'Gävle'],
  '81': [60.62, 16.78, 'Gästrikland'],
  '82': [61.5, 16.8, 'Hälsingland'],
  '83': [63.18, 14.64, 'Östersund'],
  '84': [62.8, 14.3, 'Jämtland'],
  '85': [62.39, 17.31, 'Sundsvall'],
  '86': [62.6, 17.6, 'Medelpad'],
  '87': [62.9, 17.9, 'Ådalen'],
  '88': [63.17, 17.27, 'Sollefteå'],
  '89': [63.29, 18.72, 'Örnsköldsvik'],
  '90': [63.83, 20.26, 'Umeå'],
  '91': [64.0, 19.8, 'Västerbotten'],
  '92': [64.6, 18.7, 'Lycksele'],
  '93': [64.75, 20.95, 'Skellefteå'],
  '94': [65.32, 21.48, 'Piteå'],
  '95': [65.6, 22.0, 'Luleå'],
  '96': [66.6, 20.5, 'Norrbotten'],
  '97': [65.58, 22.15, 'Luleå'],
  '98': [67.86, 20.23, 'Kiruna'],
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^a-zåäöéü0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const PLACE_INDEX = PLACES.map(([name, lat, lng]) => ({ name, key: norm(name), pos: { lat, lng } }))
  // Längsta namnet först så att "Upplands Väsby" vinner över "Väsby".
  .sort((a, b) => b.key.length - a.key.length);

/** Gator med känd position (gatans mitt). Fylls på från roaddata.ts och från tidigare geokodningar. */
const KNOWN_STREETS = new Map<string, { pos: LatLng; place: string }>();

/** "Björkvägen 12 B, 187 31 Täby" ger nyckeln "björkvägen|täby". */
export function streetKey(text: string): string | undefined {
  const parts = text
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length < 2) return undefined;
  const street = norm(parts[0])
    .replace(/\s+\d+\s*[a-z]?$/, '')
    .replace(/\s+\d+.*$/, '')
    .trim();
  const town = norm(parts[parts.length - 1])
    .replace(/^\d{3}\s?\d{2}\s*/, '')
    .trim();
  if (!street || !town) return undefined;
  return `${street}|${town}`;
}

export function addKnownStreets(rows: Record<string, [number, number, string]>) {
  for (const [k, [lat, lng, place]] of Object.entries(rows))
    KNOWN_STREETS.set(k, { pos: { lat, lng }, place });
}

/** Gissar position från adresstext: känd gata först, sedan ort, sist postnummer. */
export function geocodeLocal(text: string): Pick<Address, 'pos' | 'precision' | 'place'> {
  const sk = streetKey(text);
  const known = sk ? KNOWN_STREETS.get(sk) : undefined;
  if (known) return { pos: known.pos, precision: 'gata', place: known.place };
  const t = ` ${norm(text)} `;
  let best: { idx: number; name: string; pos: LatLng } | undefined;
  for (const p of PLACE_INDEX) {
    const idx = t.lastIndexOf(` ${p.key} `);
    // Orten står oftast sist i adressen. Ta den som står längst bak.
    if (idx >= 0 && (!best || idx > best.idx)) best = { idx, name: p.name, pos: p.pos };
  }
  if (best) return { pos: best.pos, precision: 'ort', place: best.name };
  const pc = /\b(\d{2})\d\s?\d{2}\b/.exec(text);
  if (pc && POSTAL[pc[1]]) {
    const [lat, lng, name] = POSTAL[pc[1]];
    return { pos: { lat, lng }, precision: 'postnummer', place: name };
  }
  return { precision: 'saknas' };
}

export function withPosition(text: string): Address {
  return { text, ...geocodeLocal(text) };
}

export function precisionLabel(p: Address['precision']): string {
  switch (p) {
    case 'exakt':
      return 'exakt adress';
    case 'gata':
      return 'gatan';
    case 'ort':
      return 'ortens mitt';
    case 'postnummer':
      return 'postnummerområde';
    default:
      return 'okänd';
  }
}

/** Svar från Nominatim för den här sessionen, så att samma adress inte slås upp två gånger. */
const ONLINE = new Map<string, Address | null>();

/**
 * Geokodning via OpenStreetMap Nominatim. Fungerar när appen ligger på en vanlig webbserver.
 * Där nätet är spärrat (t.ex. i en sandlåda) kastar den, och då används den lokala gissningen.
 * Ger exakt adress när husnumret finns, annars gatan, annars orten. Orten behövs för adresser
 * utanför den inbyggda ortlistan.
 * I drift med många användare: gå via en Edge Function med cache (Nominatim tillåter högst 1 anrop/s).
 */
/**
 * Står orten eller postnumret med? Utan dem kan "Storgatan 1" ligga var som helst i Sverige, och
 * sökningen tar första bästa. Ort efter kommatecken, ett postnummer, eller en känd ort i texten räcker.
 */
export function hasTown(text: string): boolean {
  return /,\s*\S/.test(text) || /\b\d{3}\s?\d{2}\b/.test(text) || geocodeLocal(text).precision !== 'saknas';
}

export async function geocodeOnline(text: string, signal?: AbortSignal): Promise<Address | undefined> {
  if (!hasTown(text)) return undefined;
  const key = norm(text);
  if (ONLINE.has(key)) return ONLINE.get(key) ?? undefined;
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=se&addressdetails=1&q=${encodeURIComponent(text)}`;
  const r = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!r.ok) return undefined;
  const data = (await r.json()) as {
    lat: string;
    lon: string;
    class: string;
    address?: Record<string, string>;
  }[];
  const d = data[0];
  if (!d) {
    ONLINE.set(key, null);
    return undefined;
  }
  const a = d.address ?? {};
  const exact = !!a.house_number;
  const street = d.class === 'highway' || !!a.road;
  const place = a.town || a.city || a.village || a.suburb || a.municipality || a.county || '';
  const pos = { lat: Number(d.lat), lng: Number(d.lon) };
  if (!Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return undefined;
  const sk = streetKey(text);
  if (sk && street && !exact) KNOWN_STREETS.set(sk, { pos, place });
  const found: Address = { text, pos, precision: exact ? 'exakt' : street ? 'gata' : 'ort', place };
  ONLINE.set(key, found);
  return found;
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface Leg {
  min: number;
  km: number;
  /** Sant när sträckan saknas i vägnätsdatan och restiden är uppskattad. */
  est?: boolean;
  /** Sant när restiden kommer från Google, med trafik vid den tid sträckan körs. */
  traffic?: boolean;
}

/**
 * Restid mellan två punkter.
 * Vägnätet först (OSRM eller Google, se routing.ts): körtid gånger trafikpåslag.
 * Saknas sträckan: fågelvägen gånger vägfaktor med tätorts- och landsvägsfart, markerad som uppskattad.
 * Plus tid för parkering och lastning vid varje stopp.
 */
export function travel(a: LatLng | undefined, b: LatLng | undefined, s: Settings): Leg {
  if (!a || !b) return { min: s.unknownTravelMin, km: 0, est: true };
  if (haversineKm(a, b) < 0.03) return { min: 0, km: 0 };
  const road = travelCache.get(a, b);
  if (road) {
    // Googles restid har redan trafiken i sig. Vägnätets får planerarens trafikpåslag.
    const factor = road.traffic ? 1 : s.trafficFactor;
    return {
      min: Math.round(Math.max(road.min * factor, 1) + s.stopBufferMin),
      km: road.km,
      ...(road.traffic ? { traffic: true } : {}),
    };
  }
  const km = haversineKm(a, b) * s.roadFactor;
  const city = Math.min(km, 10);
  const rest = Math.max(km - 10, 0);
  const drive = (city / s.speedCity + rest / s.speedRoad) * 60 * s.trafficFactor;
  return {
    min: Math.round(Math.max(drive, s.localMin) + s.stopBufferMin),
    km: Math.round(km * 10) / 10,
    est: true,
  };
}

/** Körtid mellan två hus på samma gata. */
const SAME_STREET_MIN = 3;

/**
 * Planeraren frågar efter restiden mellan samma adresser tusentals gånger. Normaliseringen görs
 * därför en gång per adress och sparas så länge adressen finns kvar.
 */
const addressKeys = new WeakMap<Address, { text: string; street: string | undefined }>();
function keysOf(a: Address) {
  let k = addressKeys.get(a);
  if (!k) {
    k = { text: a.text.trim().toLowerCase(), street: streetKey(a.text) };
    addressKeys.set(a, k);
  }
  return k;
}

/** Restid där samma adresstext betyder samma plats, även om positionen bara är ortens mitt. */
/**
 * Uträknade restider per adresspar. Planeraren tidsätter samma rutter tusentals gånger, och det här
 * är det den gör mest. Ett svar gäller så länge inställningarna och restidscachen är oförändrade.
 */
const legMemo = new WeakMap<Address, WeakMap<Address, { s: Settings; version: number; leg: Leg }>>();

export function travelBetween(a: Address, b: Address, s: Settings): Leg {
  let row = legMemo.get(a);
  const hit = row?.get(b);
  if (hit && hit.s === s && hit.version === travelCache.version) return hit.leg;
  const leg = computeLeg(a, b, s);
  if (!row) legMemo.set(a, (row = new WeakMap()));
  row.set(b, { s, version: travelCache.version, leg });
  return leg;
}

function computeLeg(a: Address, b: Address, s: Settings): Leg {
  const ka = keysOf(a);
  const kb = keysOf(b);
  if (ka.text === kb.text) return { min: 0, km: 0 };
  if (a.pos && b.pos && haversineKm(a.pos, b.pos) < 0.03) {
    // Samma gata, annat nummer: några minuter. Felet är litet, så det räknas inte som en uppskattning.
    if (ka.street && ka.street === kb.street) return { min: SAME_STREET_MIN + s.stopBufferMin, km: 1 };
    // Olika adresser med samma ungefärliga punkt (ortens mitt): räkna med en kort lokal körning.
    return { min: s.localMin + s.stopBufferMin, km: 3, est: true };
  }
  return travel(a.pos, b.pos, s);
}

export function mapsDirUrl(stops: string[]): string {
  if (stops.length < 2)
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stops[0] ?? '')}`;
  const origin = encodeURIComponent(stops[0]);
  const dest = encodeURIComponent(stops[stops.length - 1]);
  const way = stops.slice(1, -1).map(encodeURIComponent).join('%7C');
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${origin}&destination=${dest}${way ? `&waypoints=${way}` : ''}`;
}

/** Vägbeskrivning dit från där teknikern står. I mobilen startar Google Maps navigeringen direkt. */
export function mapsNavUrl(text: string): string {
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=${encodeURIComponent(text)}`;
}

export function mapsSearchUrl(text: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`;
}
