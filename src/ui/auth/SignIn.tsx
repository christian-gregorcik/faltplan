// Inloggning med lösenord, inloggningslänk och nytt lösenord. Det finns ingen registrering:
// konton skapas bara genom inbjudan.

import { useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Field } from '../components/controls';
import { ErrorText, translate } from './messages';

/** Lösenord kortare än så tillåts inte. Samma gräns står i Supabase Auth. */
export const MIN_PASSWORD = 12;

export function SignIn({ client }: { client: SupabaseClient }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const redirectTo = location.origin + location.pathname;
  const address = email.trim();

  const run = async (what: () => Promise<{ error: { message: string } | null }>, ok?: string) => {
    setBusy(true);
    setMessage(null);
    const { error } = await what();
    setBusy(false);
    if (error) setMessage({ text: translate(error.message), error: true });
    else if (ok) setMessage({ text: ok });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => client.auth.signInWithPassword({ email: address, password }));
  };

  // Svaren säger aldrig om adressen har ett konto, så att ingen kan ta reda på vilka som finns.
  const sendLink = () =>
    run(
      () =>
        client.auth.signInWithOtp({
          email: address,
          options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
        }),
      'Om adressen har ett konto kommer en inloggningslänk strax.',
    );
  const resetPassword = () =>
    run(
      () => client.auth.resetPasswordForEmail(address, { redirectTo }),
      'Om adressen har ett konto kommer ett mejl för att välja nytt lösenord strax.',
    );

  return (
    <form className="stack" onSubmit={submit}>
      <h1 className="m-0">Logga in</h1>
      <Field label="E-post">
        <input
          className="input"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="Lösenord">
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <button className="btn primary big" disabled={busy}>
        {busy ? 'Loggar in …' : 'Logga in'}
      </button>
      <div className="row wrap small">
        <button type="button" className="link" disabled={busy || !address} onClick={() => void sendLink()}>
          Skicka en inloggningslänk i stället
        </button>
        <button
          type="button"
          className="link"
          disabled={busy || !address}
          onClick={() => void resetPassword()}
        >
          Glömt lösenordet?
        </button>
      </div>
      {message?.error ? (
        <ErrorText text={message.text} />
      ) : (
        message && (
          <p className="small m-0" role="status">
            {message.text}
          </p>
        )
      )}
      <p className="tiny muted m-0">
        Inget konto? Firmans administratör bjuder in tekniker och planerare under Inställningar.
      </p>
    </form>
  );
}

/** Efter en inbjudan eller ett mejl om glömt lösenord: välj ett lösenord. */
export function NewPassword({
  client,
  reason,
  onDone,
}: {
  client: SupabaseClient;
  reason: 'invite' | 'recovery';
  onDone: () => void;
}) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(`Minst ${MIN_PASSWORD} tecken.`);
    if (password !== again) return setError('Lösenorden är inte lika.');
    setBusy(true);
    const { error: err } = await client.auth.updateUser({ password });
    setBusy(false);
    if (err) setError(translate(err.message));
    else onDone();
  };

  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      <h1 className="m-0">
        {reason === 'invite' ? 'Välkommen. Välj ett lösenord' : 'Välj ett nytt lösenord'}
      </h1>
      <Field label={`Lösenord, minst ${MIN_PASSWORD} tecken`}>
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <Field label="Samma lösenord igen">
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
      </Field>
      <button className="btn primary big" disabled={busy}>
        {busy ? 'Sparar …' : 'Spara lösenordet'}
      </button>
      <ErrorText text={error} />
    </form>
  );
}
