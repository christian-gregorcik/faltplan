import { useEffect, useMemo, useState } from 'react';
import { geocodeLocal, geocodeOnline, hasTown, haversineKm } from '../../core/geo';
import type { Address, Job, LatLng } from '../../core/types';

/** Firmans kontor och teknikernas hem: där jobben brukar ligga. */
export function nearPoints(state: {
  settings: { base?: Address; offices?: { address: Address }[] };
  techs: { home: Address; active: boolean }[];
}): LatLng[] {
  return [
    state.settings.base?.pos,
    ...(state.settings.offices ?? []).map((o) => o.address.pos),
    ...state.techs.filter((t) => t.active).map((t) => t.home.pos),
  ].filter((p): p is LatLng => !!p);
}

/** Längre bort än så från firman är troligen fel ort. */
const FAR_KM = 150;

type Precision = NonNullable<Address['precision']>;
const rank = (p: Address['precision']) => RANK[p ?? 'saknas'];
const RANK: Record<Precision, number> = { saknas: 0, postnummer: 1, ort: 2, gata: 3, exakt: 4 };

/**
 * Adressen medan den skrivs: den inbyggda ortlistan direkt, och en sökning på nätet när
 * användaren har slutat skriva en stund. Det bästa av de två visas.
 */
export function useAddressLookup(text: string, near?: LatLng[]) {
  const trimmed = text.trim();
  const town = hasTown(trimmed);
  const local = useMemo(() => (trimmed.length > 3 ? geocodeLocal(trimmed) : null), [trimmed]);
  const [online, setOnline] = useState<{ text: string; address?: Address } | null>(null);
  const [pending, setPending] = useState('');

  useEffect(() => {
    // Utan ort gissar sökningen på första bästa gata med det namnet i hela landet.
    if (trimmed.length < 6 || !town) return;
    const ctrl = new AbortController();
    // Vänta tills användaren slutat skriva. Nominatim tillåter ett anrop i sekunden.
    const timer = window.setTimeout(() => {
      setPending(trimmed);
      geocodeOnline(trimmed, ctrl.signal)
        .then((address) => setOnline({ text: trimmed, address }))
        .catch(() => setOnline({ text: trimmed }))
        .finally(() => setPending((p) => (p === trimmed ? '' : p)));
    }, 700);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [trimmed, town]);

  const found = town && online?.text === trimmed ? online.address : undefined;
  const best = found && (!local || rank(found.precision) >= rank(local.precision)) ? found : local;
  // Avstånd till närmaste kontor eller tekniker, för att varna för en adress i fel del av landet.
  const pos = best?.pos;
  const km = pos && near?.length ? Math.min(...near.map((p) => haversineKm(p, pos))) : undefined;
  return {
    /** Det bästa som hittats hittills, eller null för en för kort text. */
    geo: best,
    /** En adress med position från nätet, att spara med jobbet. */
    online: found && best === found ? found : undefined,
    /** Sant medan nätet söker och inget bättre har hittats än. */
    searching: town && (pending === trimmed || (trimmed.length >= 6 && online?.text !== trimmed)) && !found,
    /** Orten eller postnumret saknas. */
    noTown: trimmed.length > 3 && !town,
    /** Fågelvägen till närmaste kontor eller tekniker, när den är misstänkt lång. */
    farKm: km != null && km > FAR_KM ? Math.round(km) : undefined,
  };
}

/** Texten under adressfältet, som ett element med rätt färg. */
export function AddressHint({
  lookup,
  fallback,
}: {
  lookup: ReturnType<typeof useAddressLookup>;
  fallback?: string;
}) {
  const h = addressHint(lookup);
  if (!h) return fallback ? <>{fallback}</> : null;
  return <span className={h.warn ? 'text-warn' : undefined}>{h.text}</span>;
}

/** Texten under adressfältet. */
export function addressHint(
  lookup: ReturnType<typeof useAddressLookup>,
): { text: string; warn?: boolean } | null {
  const { geo, searching, noTown, farKm } = lookup;
  if (!geo) return null;
  if (geo.precision === 'saknas') {
    if (noTown) return { text: 'Skriv orten eller postnumret sist, t.ex. ”Storgatan 1, Täby”.', warn: true };
    return searching
      ? { text: 'Söker adressen …' }
      : {
          text: 'Hittar inte adressen. Kontrollera stavningen och skriv ort eller postnummer sist, t.ex. ”Storgatan 1, Täby”.',
          warn: true,
        };
  }
  const where = geo.place ? ` i ${geo.place}` : '';
  if (farKm)
    return {
      text: `Hamnade${where}, ca ${Math.round(farKm / 10)} mil från firman. Stämmer orten? Restiden blir lång.`,
      warn: true,
    };
  const what = geo.precision === 'exakt' ? `Hittade adressen${where}` : `Hittade ${geo.place}`;
  const tail = searching ? ' Söker exakt adress …' : '';
  return { text: `${what} (${precisionLabelShort(geo.precision)}).${tail}` };
}

function precisionLabelShort(p: Address['precision']) {
  if (!p) return '';
  return {
    exakt: 'exakt läge',
    gata: 'gatans mitt',
    ort: 'ortens mitt',
    postnummer: 'postnummerområdet',
    saknas: '',
  }[p];
}

/** Söker adressen på nätet efter att jobbet sparats, och byter till ett noggrannare läge om det finns. */
export function refineAddress(
  store: { patchJob: (id: string, p: (j: Job) => Partial<Job>, o?: { replan?: boolean }) => void },
  jobId: string,
  text: string,
) {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 6000);
  geocodeOnline(text, ctrl.signal)
    .then((a) => {
      if (a)
        store.patchJob(
          jobId,
          // Bara om texten är densamma och det nya läget är minst lika noga som det gamla.
          (j) =>
            j.address.text === text && rank(a.precision) >= rank(j.address.precision) ? { address: a } : {},
          { replan: true },
        );
    })
    .catch(() => undefined)
    .finally(() => window.clearTimeout(timer));
}
