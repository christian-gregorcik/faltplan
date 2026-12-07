// Restider från vägnätet.
//
// Planeraren behöver tusentals restider per körning och måste vara snabb och synkron.
// Därför hämtas restiderna i förväg som en matris (alla punkter till alla punkter) från en
// ruttmotor och läggs i en cache. Planeraren läser bara ur cachen.
//
// Källor:
//  - OSRM (OpenStreetMap). Fungerar direkt från webbläsaren och kräver ingen nyckel.
//  - Google Routes API via Edge Function `road-legs`, men bara för sträckorna i dagens färdiga
//    rutter (se core/roadLegs.ts). De läggs ovanpå som exakta restider med trafik och går före
//    OpenStreetMap för just de sträckorna. Nyckeln finns bara på servern.
// Saknas en sträcka i cachen används en uppskattning, och den markeras som uppskattad i appen.

import type { LatLng } from './types';

export interface RoadLeg {
  /** Körtid i minuter. Utan trafikpåslag, utom när `traffic` är satt. */
  min: number;
  km: number;
  /** Googles restid med trafik vid den tid sträckan körs. Planeraren lägger inget eget trafikpåslag på den. */
  traffic?: boolean;
}

export interface MatrixResult {
  /** min[i][j] = minuter från punkt i till punkt j, null om ingen väg hittades. */
  min: (number | null)[][];
  km: (number | null)[][];
}

export interface RoutingProvider {
  name: string;
  /** Hämtar restider från alla sources till alla destinations. */
  matrix(sources: LatLng[], destinations: LatLng[], signal?: AbortSignal): Promise<MatrixResult>;
}

/** Nyckel med 4 decimaler, cirka 10 meter. */
const pointKeys = new WeakMap<LatLng, string>();
/** Nyckel för en punkt, avrundad till ungefär tio meter. Sparas per punkt, eftersom den behövs ofta. */
export function pointKey(p: LatLng): string {
  let k = pointKeys.get(p);
  if (k === undefined) {
    k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
    pointKeys.set(p, k);
  }
  return k;
}

export class TravelCache {
  private legs = new Map<string, RoadLeg>();
  /** Googles restider med trafik för dagens rutter. Går före vägnätet för samma sträcka. */
  private exact = new Map<string, RoadLeg>();
  private listeners = new Set<() => void>();
  /** Räknas upp vid varje ändring, så att den som sparar uträknade restider vet när de är gamla. */
  version = 0;

  get size() {
    return this.legs.size;
  }

  get(a: LatLng, b: LatLng): RoadLeg | undefined {
    const k = `${pointKey(a)}|${pointKey(b)}`;
    return this.exact.get(k) ?? this.legs.get(k);
  }

  has(a: LatLng, b: LatLng) {
    return this.legs.has(`${pointKey(a)}|${pointKey(b)}`);
  }

  /** Sant när sträckan har Googles restid med trafik. */
  isExact(a: LatLng, b: LatLng) {
    return this.exact.has(`${pointKey(a)}|${pointKey(b)}`);
  }

  get exactSize() {
    return this.exact.size;
  }

  /** Lägger in Googles restid med trafik för en sträcka i dagens rutter. */
  setExact(a: LatLng, b: LatLng, leg: { min: number; km: number }) {
    this.version++;
    this.exact.set(`${pointKey(a)}|${pointKey(b)}`, { min: leg.min, km: leg.km, traffic: true });
    this.listeners.forEach((f) => f());
  }

  exactJSON(): [string, number, number][] {
    return [...this.exact.entries()].map(([k, v]) => [k, v.min, v.km]);
  }

  /** Ersätter alla exakta restider, t.ex. i planeringens tråd eller efter midnatt. */
  loadExact(rows: [string, number, number][]) {
    this.exact = new Map(rows.map(([k, min, km]) => [k, { min, km, traffic: true }]));
    this.version++;
  }

  set(a: LatLng, b: LatLng, leg: RoadLeg) {
    this.version++;
    this.legs.set(`${pointKey(a)}|${pointKey(b)}`, leg);
  }

  /** Lägger in en hel matris. */
  addMatrix(sources: LatLng[], destinations: LatLng[], m: MatrixResult) {
    let added = 0;
    sources.forEach((a, i) =>
      destinations.forEach((b, j) => {
        const min = m.min[i]?.[j];
        const km = m.km[i]?.[j];
        if (min == null || km == null) return;
        this.set(a, b, { min, km });
        added++;
      }),
    );
    if (added) this.listeners.forEach((f) => f());
    return added;
  }

  onChange(f: () => void): () => void {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  }

  /** Sträckor som saknas mellan punkterna. */
  missing(points: LatLng[]): LatLng[] {
    const uniq = dedupe(points);
    const need = new Map<string, LatLng>();
    for (const a of uniq)
      for (const b of uniq) {
        if (a === b) continue;
        if (!this.has(a, b)) {
          need.set(pointKey(a), a);
          need.set(pointKey(b), b);
        }
      }
    return [...need.values()];
  }

  toJSON(): [string, number, number][] {
    return [...this.legs.entries()].map(([k, v]) => [k, v.min, v.km]);
  }

  load(rows: [string, number, number][]) {
    for (const [k, min, km] of rows) this.legs.set(k, { min, km });
    this.version++;
  }

  clear() {
    this.legs.clear();
    this.exact.clear();
    this.version++;
  }
}

export function dedupe(points: LatLng[]): LatLng[] {
  const m = new Map<string, LatLng>();
  for (const p of points) m.set(pointKey(p), p);
  return [...m.values()];
}

/** Cachen som planeraren läser. En per flik. */
export const travelCache = new TravelCache();

/** OSRM table-API. Den publika servern tar högst 100 punkter per anrop. */
export class OsrmProvider implements RoutingProvider {
  name = 'OpenStreetMap (OSRM)';
  constructor(
    private base = 'https://router.project-osrm.org',
    private maxPoints = 90,
  ) {}

  async matrix(sources: LatLng[], destinations: LatLng[], signal?: AbortSignal): Promise<MatrixResult> {
    const half = Math.floor(this.maxPoints / 2);
    const min: (number | null)[][] = sources.map(() => destinations.map(() => null));
    const km: (number | null)[][] = sources.map(() => destinations.map(() => null));
    for (let si = 0; si < sources.length; si += half)
      for (let di = 0; di < destinations.length; di += half) {
        const S = sources.slice(si, si + half);
        const D = destinations.slice(di, di + half);
        const coords = [...S, ...D].map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
        const src = S.map((_, i) => i).join(';');
        const dst = D.map((_, i) => S.length + i).join(';');
        const url = `${this.base}/table/v1/driving/${coords}?sources=${src}&destinations=${dst}&annotations=duration,distance`;
        const r = await fetch(url, { signal });
        if (!r.ok) throw new Error(`OSRM ${r.status}`);
        const data = (await r.json()) as {
          code: string;
          durations: (number | null)[][];
          distances: (number | null)[][];
        };
        if (data.code !== 'Ok') throw new Error(`OSRM ${data.code}`);
        S.forEach((_, i) =>
          D.forEach((_, j) => {
            const sec = data.durations[i][j];
            const m = data.distances[i][j];
            min[si + i][di + j] = sec == null ? null : Math.round(sec / 6) / 10;
            km[si + i][di + j] = m == null ? null : Math.round(m / 100) / 10;
          }),
        );
      }
    return { min, km };
  }
}

let provider: RoutingProvider | null = new OsrmProvider();
let onError: ((message: string) => void) | undefined;

/** Anropas när ruttjänsten inte svarar, för felloggen. */
export function onRoutingError(handler: (message: string) => void) {
  onError = handler;
}
let blockedUntil = 0;

export function setRoutingProvider(p: RoutingProvider | null) {
  provider = p;
  blockedUntil = 0;
}

export function routingProviderName() {
  return provider?.name ?? 'ingen';
}

/**
 * Ser till att alla sträckor mellan punkterna finns i cachen.
 * Returnerar antal nya sträckor. Om källan inte går att nå (ingen nätverksåtkomst,
 * t.ex. i en sandlåda) väntar den fem minuter innan den försöker igen.
 */
export async function ensureTravel(points: LatLng[]): Promise<number> {
  if (!provider || Date.now() < blockedUntil) return 0;
  const need = travelCache.missing(points);
  if (!need.length) return 0;
  const all = dedupe(points);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    // Nya punkter mot alla, och alla mot nya punkter.
    const a = await provider.matrix(need, all, ctrl.signal);
    let n = travelCache.addMatrix(need, all, a);
    const b = await provider.matrix(all, need, ctrl.signal);
    n += travelCache.addMatrix(all, need, b);
    return n;
  } catch (e) {
    blockedUntil = Date.now() + 5 * 60 * 1000;
    onError?.(e instanceof Error ? e.message : String(e));
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

/** Avkodar en Google/OSRM-polyline (precision 5) till punkter. */
export function decodePolyline(s: string): LatLng[] {
  const out: LatLng[] = [];
  let lat = 0;
  let lng = 0;
  let i = 0;
  while (i < s.length) {
    for (const axis of [0, 1]) {
      let shift = 0;
      let result = 0;
      let b: number;
      do {
        b = s.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && i < s.length);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += d;
      else lng += d;
    }
    out.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return out;
}

const geometries = new Map<string, string>();

export function addGeometries(rows: Record<string, string>) {
  for (const [k, v] of Object.entries(rows)) geometries.set(k, v);
}

/** Vägens form mellan två punkter, om den finns. Annars undefined (kartan ritar då en rak streckad linje). */
export function roadGeometry(a: LatLng, b: LatLng): LatLng[] | undefined {
  const f = geometries.get(`${pointKey(a)}|${pointKey(b)}`);
  if (f) return decodePolyline(f);
  const r = geometries.get(`${pointKey(b)}|${pointKey(a)}`);
  if (r) return decodePolyline(r).reverse();
  return undefined;
}
