import { useEffect, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAccess, signOut, supabaseClient, type Access } from '../../data/auth';
import { messageOf } from './messages';
import { NewPassword, SignIn } from './SignIn';
import { TwoStepChallenge, TwoStepEnroll } from './TwoStep';

type Screen =
  | { kind: 'laddar' }
  | { kind: 'ute' }
  | { kind: 'nytt-losenord'; reason: 'invite' | 'recovery' }
  | { kind: 'ny-kod' }
  | { kind: 'kod'; factorId: string }
  | { kind: 'ingen-firma'; email: string }
  | { kind: 'fel'; message: string }
  | { kind: 'inne'; access: Access };

/**
 * Släpper in den som är inloggad och visar inloggningen annars. Barnet får användarens roll,
 * så att appen bara visar det rollen får göra. Databasen bestämmer ändå vad som får ändras.
 */
export function AuthGate({ children }: { children: (access: Access) => ReactNode }) {
  const [screen, setScreen] = useState<Screen>({ kind: 'laddar' });
  const [client, setClient] = useState<SupabaseClient | null>(null);

  useEffect(() => {
    // Länken i ett inbjudningsmejl landar här. Den inbjudna väljer ett lösenord först.
    const invited = location.hash.includes('type=invite');
    let unsubscribe: (() => void) | undefined;

    const enter = async (c: SupabaseClient, userId: string, email: string) => {
      try {
        const access = await loadAccess(c, userId, email);
        const factor = await secondStep(c, access);
        if (factor) setScreen(factor);
        else if (access.orgId || access.platformAdmin) setScreen({ kind: 'inne', access });
        else setScreen({ kind: 'ingen-firma', email });
      } catch (e) {
        setScreen({ kind: 'fel', message: messageOf(e) });
      }
    };

    (async () => {
      const c = await supabaseClient();
      setClient(c);
      const { data } = c.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') setScreen({ kind: 'nytt-losenord', reason: 'recovery' });
        else if (event === 'SIGNED_OUT') setScreen({ kind: 'ute' });
        else if (event === 'SIGNED_IN' && session && !invited)
          void enter(c, session.user.id, session.user.email ?? '');
      });
      unsubscribe = () => data.subscription.unsubscribe();

      const { data: s } = await c.auth.getSession();
      if (!s.session) setScreen({ kind: 'ute' });
      else if (invited) setScreen({ kind: 'nytt-losenord', reason: 'invite' });
      else await enter(c, s.session.user.id, s.session.user.email ?? '');
    })().catch((e) => setScreen({ kind: 'fel', message: messageOf(e) }));

    return () => unsubscribe?.();
  }, []);

  if (screen.kind === 'inne') return <>{children(screen.access)}</>;
  return (
    <div className="auth">
      <div className="auth-card stack">
        <div className="brand">
          <b>
            Fält<i>plan</i>
          </b>
        </div>
        {screen.kind === 'laddar' && <p className="muted">Laddar …</p>}
        {client && screen.kind === 'ute' && <SignIn client={client} />}
        {client && screen.kind === 'nytt-losenord' && (
          <NewPassword
            client={client}
            reason={screen.reason}
            onDone={() => location.assign(location.pathname)}
          />
        )}
        {client && screen.kind === 'ny-kod' && <TwoStepEnroll client={client} />}
        {client && screen.kind === 'kod' && <TwoStepChallenge client={client} factorId={screen.factorId} />}
        {screen.kind === 'ingen-firma' && (
          <>
            <h1 className="m-0">Inte kopplad till någon firma</h1>
            <p>
              Du är inloggad som {screen.email}, men kontot hör inte till någon firma än. Be den som
              administrerar er firma att bjuda in dig.
            </p>
            <button className="btn" onClick={() => void signOut()}>
              Logga ut
            </button>
          </>
        )}
        {screen.kind === 'fel' && (
          <>
            <h1 className="m-0">Det gick inte att logga in</h1>
            <p className="small">{screen.message}</p>
            <div className="row wrap">
              <button className="btn primary" onClick={() => location.reload()}>
                Försök igen
              </button>
              <button className="btn" onClick={() => void signOut()}>
                Logga ut
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Behövs koden från kodappen? Ja för den som har slagit på två steg, och alltid för leverantörens
 * personal: deras konton når alla firmor, och databasen ger inte de rättigheterna utan koden.
 */
async function secondStep(
  c: SupabaseClient,
  access: Access,
): Promise<{ kind: 'kod'; factorId: string } | { kind: 'ny-kod' } | null> {
  const { data: aal } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === 'aal2') return null;
  if (aal?.nextLevel !== 'aal2' && !access.platformAdmin) return null;
  const { data: factors, error } = await c.auth.mfa.listFactors();
  if (error) throw error;
  const totp = factors.totp.find((f) => f.status === 'verified');
  return totp ? { kind: 'kod', factorId: totp.id } : { kind: 'ny-kod' };
}
