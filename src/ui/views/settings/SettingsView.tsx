import { useState } from 'react';
import { hasGoogleCallback } from '../../lib/googleCallback';
import { Seg } from '../../components/controls';
import type { Access } from '../../../data/auth';
import type { Store } from '../../store';
import { BackupSettings } from './BackupSettings';
import { DataSettings } from './DataSettings';
import { GoogleSettings } from './GoogleSettings';
import { JobTypeSettings } from './JobTypeSettings';
import { MemberSettings } from './MemberSettings';
import { PlanningSettings } from './PlanningSettings';
import { SupportSettings } from './SupportSettings';
import { TechnicianSettings } from './TechnicianSettings';

export function SettingsView({ store, access = null }: { store: Store; access?: Access | null }) {
  const { state } = store;
  // Inloggningar, Google och kopior finns bara när appen är kopplad till Supabase.
  const admin = access?.role === 'admin' && !!access.orgId;
  const planner = (access?.role === 'admin' || access?.role === 'planerare') && !!access.orgId;
  const [tab, setTab] = useState<
    'tekniker' | 'personer' | 'google' | 'kopior' | 'typer' | 'planering' | 'support' | 'data'
  >(() => (planner && hasGoogleCallback() ? 'google' : 'tekniker'));
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <div className="section-title">
        <h1>Inställningar</h1>
        <span className="small muted">
          {store.backend.kind === 'supabase' ? 'Sparas i Supabase' : 'Sparas på enheten och i demoservern'}
          {store.saving ? ' · sparar …' : ''}
        </span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            { v: 'tekniker', label: 'Tekniker' },
            ...(admin ? [{ v: 'personer' as const, label: 'Inloggningar' }] : []),
            ...(planner ? [{ v: 'google' as const, label: 'Google Kalender' }] : []),
            ...(admin ? [{ v: 'kopior' as const, label: 'Säkerhetskopior' }] : []),
            { v: 'typer', label: 'Jobbtyper' },
            { v: 'planering', label: 'Planering' },
            { v: 'support', label: 'Support' },
            { v: 'data', label: 'Data' },
          ]}
        />
      </div>
      {tab === 'tekniker' && <TechnicianSettings store={store} />}
      {tab === 'personer' && admin && access && <MemberSettings access={access} state={state} />}
      {tab === 'google' && planner && access && <GoogleSettings access={access} />}
      {tab === 'kopior' && admin && access && <BackupSettings store={store} access={access} />}
      {tab === 'typer' && <JobTypeSettings store={store} />}
      {tab === 'planering' && <PlanningSettings store={store} />}
      {tab === 'support' && <SupportSettings store={store} />}
      {tab === 'data' && (
        <DataSettings store={store} state={state} canReplace={!access || access.role === 'admin'} />
      )}
    </div>
  );
}
