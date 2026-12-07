import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Role } from '../../../core/sync';
import type { AppState } from '../../../core/types';
import { supabaseClient, type Access } from '../../../data/auth';
import { Field } from '../../components/controls';

interface Member {
  user_id: string;
  email: string;
  role: Role;
  tech_id: string | null;
  last_sign_in_at: string | null;
}

const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administratör',
  planerare: 'Planerare',
  tekniker: 'Tekniker',
};

/**
 * Vilka som får logga in i firmans konto. Bara firmans administratör ser den här sidan, och
 * databasen kontrollerar samma sak: listan, inbjudan och borttagningen nekas alla andra.
 */
export function MemberSettings({ access, state }: { access: Access; state: AppState }) {
  const orgId = access.orgId!;
  const [members, setMembers] = useState<Member[] | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('tekniker');
  const [techId, setTechId] = useState('');
  /** Den som ska tas bort efter ett andra tryck. */
  const [removing, setRemoving] = useState<string | null>(null);

  const techs = state.techs.filter((t) => t.active);
  const linked = new Set(members?.map((m) => m.tech_id).filter(Boolean));
  const techName = (id: string | null) => state.techs.find((t) => t.id === id)?.name ?? id ?? '';

  const load = useCallback(async () => {
    const c = await supabaseClient();
    const { data, error } = await c.rpc('org_members', { p_org: orgId });
    if (error) setMessage({ text: error.message, error: true });
    else setMembers(data as Member[]);
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const c = await supabaseClient();
    const { data, error } = await c.functions.invoke<{ ok: boolean; invited: boolean; error?: string }>(
      'invite-member',
      { body: { orgId, email: email.trim(), role, techId: role === 'tekniker' ? techId : null } },
    );
    setBusy(false);
    if (error || !data?.ok) {
      setMessage({
        text: (await functionError(error)) ?? data?.error ?? 'Det gick inte att bjuda in.',
        error: true,
      });
      return;
    }
    setMessage({
      text: data.invited
        ? `Inbjudan skickad till ${email.trim()}. Länken i mejlet låter hen välja ett lösenord.`
        : `${email.trim()} hade redan ett konto och är nu med i firman.`,
    });
    setEmail('');
    setTechId('');
    void load();
  };

  const remove = async (m: Member) => {
    setRemoving(null);
    const c = await supabaseClient();
    const { error } = await c.from('memberships').delete().eq('org_id', orgId).eq('user_id', m.user_id);
    setMessage(error ? { text: error.message, error: true } : { text: `${m.email} är borttagen.` });
    void load();
  };

  const changeRole = async (m: Member, next: Role) => {
    if (next === 'tekniker' && !m.tech_id) {
      setMessage({ text: 'Bjud in personen igen som tekniker och välj vem hen är.', error: true });
      return;
    }
    const c = await supabaseClient();
    const { error } = await c
      .from('memberships')
      .update({ role: next })
      .eq('org_id', orgId)
      .eq('user_id', m.user_id);
    setMessage(error ? { text: error.message, error: true } : null);
    void load();
  };

  return (
    <div className="stack">
      <form className="card stack" onSubmit={(e) => void invite(e)}>
        <h3>Bjud in</h3>
        <span className="small muted">
          Personen får ett mejl med en länk och väljer själv sitt lösenord. En tekniker ser bara sin egen dag.
          En planerare kan ändra hela planen. En administratör kan dessutom bjuda in och ta bort.
        </span>
        <div className="grid3">
          <Field label="E-post">
            <input
              className="input"
              type="email"
              required
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Roll">
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="tekniker">Tekniker</option>
              <option value="planerare">Planerare</option>
              <option value="admin">Administratör</option>
            </select>
          </Field>
          {role === 'tekniker' && (
            <Field label="Vem i personalen">
              <select className="input" required value={techId} onChange={(e) => setTechId(e.target.value)}>
                <option value="">Välj …</option>
                {techs.map((t) => (
                  <option key={t.id} value={t.id} disabled={linked.has(t.id)}>
                    {t.name}
                    {linked.has(t.id) ? ' (har redan konto)' : ''}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <div className="row">
          <button className="btn primary" disabled={busy}>
            {busy ? 'Skickar …' : 'Skicka inbjudan'}
          </button>
        </div>
        {message && (
          <p
            className={`small m-0 ${message.error ? 'text-error' : ''}`}
            role={message.error ? 'alert' : 'status'}
          >
            {message.text}
          </p>
        )}
      </form>

      <section className="card stack tight">
        <h3>Har tillgång</h3>
        {!members && <span className="small muted">Laddar …</span>}
        {members && (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>E-post</th>
                  <th>Roll</th>
                  <th>Senast inloggad</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  // Den inloggade kan inte ta bort sig själv eller ändra sin egen roll, och låser då inte ute sig.
                  const me = m.user_id === access.userId;
                  return (
                    <tr key={m.user_id}>
                      <td>
                        {m.email}
                        {me && <span className="small muted"> (du)</span>}
                        {m.tech_id && <div className="small muted">{techName(m.tech_id)}</div>}
                      </td>
                      <td>
                        <select
                          className="input"
                          value={m.role}
                          disabled={me}
                          aria-label={`Roll för ${m.email}`}
                          onChange={(e) => void changeRole(m, e.target.value as Role)}
                        >
                          {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABEL[r]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="small nowrap">
                        {m.last_sign_in_at
                          ? new Date(m.last_sign_in_at).toLocaleDateString('sv-SE')
                          : 'Inte än'}
                      </td>
                      <td>
                        {!me && (
                          <button
                            type="button"
                            className="btn small danger"
                            onClick={() => (removing === m.user_id ? void remove(m) : setRemoving(m.user_id))}
                          >
                            {removing === m.user_id ? 'Tryck igen för att ta bort' : 'Ta bort'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/** Serverfunktionen svarar med ett begripligt fel i kroppen även när statusen inte är 200. */
async function functionError(error: unknown): Promise<string | undefined> {
  const response = (error as { context?: Response } | null)?.context;
  if (!response || typeof response.json !== 'function') return undefined;
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error;
}
