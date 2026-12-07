import { describe, expect, it } from 'vitest';
import { scrub } from './telemetry';

describe('felloggen', () => {
  it('tar bort kunduppgifter ur felmeddelanden', () => {
    const db =
      'new row for relation "jobs" violates check constraint "jobs_crew_check" Failing row contains (org, j1, J-1001, {"name": "Anna Andersson", "phone": "070-123 45 67"}, Storgatan 1).';
    expect(scrub(db)).toBe(
      'new row for relation "jobs" violates check constraint "jobs_crew_check" Failing row contains (…).',
    );
    expect(
      scrub('duplicate key value violates unique constraint Key (org_id, ref)=(abc, J-1001) already exists'),
    ).not.toContain('J-1001');
    expect(scrub('Ring anna@example.se på 070-123 45 67')).toBe('Ring [e-post] på [nummer]');
    expect(scrub('fetch failed https://nominatim.openstreetmap.org/search?q=Storgatan%201')).toBe(
      'fetch failed https://nominatim.openstreetmap.org/search?…',
    );
    expect(scrub('Okänt fel {"customer":{"name":"Bo"}}')).not.toContain('Bo');
  });

  it('lämnar vanliga fel orörda', () => {
    expect(scrub('Cannot read properties of undefined (reading "date")')).toBe(
      'Cannot read properties of undefined (reading "date")',
    );
    expect(scrub('Google 503')).toBe('Google 503');
  });
});
