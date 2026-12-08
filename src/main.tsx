// Först: demon får egna nycklar i webbläsarens lagring.
import './data/demoStorage';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { AuthGate } from './ui/auth/AuthGate';
import { hosted } from './data/auth';
// Typsnitten ligger i appen i stället för att hämtas från Google Fonts. Då skickas ingen
// användares IP-adress till Google, appen ser likadan ut utan nät, och säkerhetspolicyn kan
// stänga ute alla andra sajter. Bara latinska tecken, där å, ä och ö ingår.
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/source-serif-4/latin-600.css';
import './ui/styles.css';
import { registerServiceWorker } from './data/appUpdate';
import { telemetry } from './data/telemetry';

telemetry.installGlobalHandlers();
telemetry.touch();
registerServiceWorker();

// Med Supabase: inloggning först. Demon har ingen inloggning.
createRoot(document.getElementById('root')!).render(
  hosted ? <AuthGate>{(access) => <App access={access} />}</AuthGate> : <App access={null} />,
);
