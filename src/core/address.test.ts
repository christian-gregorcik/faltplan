// Adresser utan ort ska aldrig slås upp på nätet: sökningen tar då första bästa gata i landet.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { geocodeOnline, hasTown } from './geo';

describe('adresser', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('känner igen när orten eller postnumret står med', () => {
    expect(hasTown('Svanvägen 12')).toBe(false);
    expect(hasTown('Regementsgatan 55B')).toBe(false);
    expect(hasTown('Svanvägen 12A, Strängnäs')).toBe(true);
    expect(hasTown('Storgatan 1 Täby')).toBe(true);
    expect(hasTown('Drottninggatan 20 641 30')).toBe(true);
    expect(hasTown('Storgatan 1, ')).toBe(false);
  });

  it('söker inte på nätet utan ort', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await geocodeOnline('Svanvägen 12')).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ger orten när bara orten hittas, och gatan när gatan hittas', async () => {
    const answer = (address: Record<string, string>, cls = 'place') =>
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [{ lat: '59.37', lon: '17.03', class: cls, address }],
      });
    vi.stubGlobal('fetch', answer({ town: 'Strängnäs' }));
    expect(await geocodeOnline('Okändgatan 1, Strängnäs')).toMatchObject({
      precision: 'ort',
      place: 'Strängnäs',
    });
    vi.stubGlobal('fetch', answer({ road: 'Nygatan', suburb: 'Ulvhäll', town: 'Strängnäs' }, 'highway'));
    expect(await geocodeOnline('Nygatan 5, Strängnäs')).toMatchObject({
      precision: 'gata',
      place: 'Strängnäs',
    });
  });
});
