// Inloggning i två steg med en kodapp i telefonen (TOTP): Google Authenticator, Microsoft
// Authenticator, 1Password eller liknande. Koden byts var 30:e sekund.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { signOut } from '../../data/auth';
import { Field } from '../components/controls';
import { ErrorText, messageOf, translate } from './messages';

const CODE = /^\d{6}$/;

/** Första gången: kontot kopplas till kodappen med en QR-kod. */
export function TwoStepEnroll({ client }: { client: SupabaseClient }) {
  const [factor, setFactor] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // React kör effekter två gånger i utvecklingsläge. Två kopplingar på en gång krockar.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      // Ett påbörjat försök som aldrig blev klart står i vägen för ett nytt. Ta bort det först.
      const { data: list } = await client.auth.mfa.listFactors();
      for (const f of list?.all ?? []) {
        if (f.status === 'unverified') await client.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data, error: err } = await client.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `Fältplan ${new Date().toLocaleDateString('sv-SE')}`,
      });
      if (err) throw err;
      setFactor({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    })().catch((e) => setError(messageOf(e)));
  }, [client]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!factor || !CODE.test(code)) return setError('Skriv de sex siffrorna från appen.');
    setBusy(true);
    const { error: err } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    setBusy(false);
    if (err) return setError(translate(err.message));
    location.reload();
  };

  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      <h1 className="m-0">Slå på inloggning i två steg</h1>
      <p className="small m-0">
        Ditt konto kan se alla firmor, så ett lösenord räcker inte. Skanna koden med en kodapp i telefonen,
        till exempel Google Authenticator eller Microsoft Authenticator. Skriv sedan koden som appen visar.
      </p>
      {factor && (
        <>
          <img
            className="mfa-qr"
            src={factor.qr}
            alt="QR-kod att skanna med kodappen"
            width={180}
            height={180}
          />
          <details className="small">
            <summary>Går det inte att skanna?</summary>
            <p className="m-0">
              Skriv in den här nyckeln i appen i stället: <code className="mfa-secret">{factor.secret}</code>
            </p>
          </details>
          <CodeField value={code} onChange={setCode} />
          <button className="btn primary big" disabled={busy}>
            {busy ? 'Kontrollerar …' : 'Slå på'}
          </button>
        </>
      )}
      {!factor && !error && <p className="muted m-0">Förbereder …</p>}
      <ErrorText text={error} />
      <button type="button" className="link small" onClick={() => void signOut()}>
        Logga ut
      </button>
    </form>
  );
}

/** Varje inloggning därefter: koden från appen. */
export function TwoStepChallenge({ client, factorId }: { client: SupabaseClient; factorId: string }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!CODE.test(code)) return setError('Skriv de sex siffrorna från appen.');
    setBusy(true);
    const { error: err } = await client.auth.mfa.challengeAndVerify({ factorId, code });
    setBusy(false);
    if (err) {
      setCode('');
      return setError(translate(err.message));
    }
    location.reload();
  };

  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      <h1 className="m-0">Koden från din kodapp</h1>
      <p className="small m-0">Öppna kodappen i telefonen och skriv koden för Fältplan.</p>
      <CodeField value={code} onChange={setCode} />
      <button className="btn primary big" disabled={busy}>
        {busy ? 'Kontrollerar …' : 'Logga in'}
      </button>
      <ErrorText text={error} />
      <p className="tiny muted m-0">
        Tappat telefonen? Be leverantören ta bort tvåstegsinloggningen på ditt konto, så kan du slå på den
        igen.
      </p>
      <button type="button" className="link small" onClick={() => void signOut()}>
        Logga ut
      </button>
    </form>
  );
}

/** Sex siffror. Telefonen föreslår koden från ett sms eller kodappen när den kan. */
function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Koden, sex siffror">
      <input
        className="input"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      />
    </Field>
  );
}
