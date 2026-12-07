import { describe, expect, it } from 'vitest';
import { stockholmISO } from './stockholm';

describe('stockholmISO', () => {
  it('vintertid är UTC+1', () => {
    expect(stockholmISO('2026-12-08', 7 * 60 + 30)).toBe('2026-12-08T06:30:00.000Z');
  });
  it('sommartid är UTC+2', () => {
    expect(stockholmISO('2026-07-01', 8 * 60)).toBe('2026-07-01T06:00:00.000Z');
  });
  it('dagen efter bytet till sommartid', () => {
    expect(stockholmISO('2026-03-30', 7 * 60)).toBe('2026-03-30T05:00:00.000Z');
  });
});
