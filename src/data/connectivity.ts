// Är enheten online? Webbläsaren vet om den har nät. I demon går det också att låtsas vara
// offline i en flik, för att visa hur kön och synken fungerar utan att stänga av wifi.

const SIMULATE_KEY = 'faltplan:simulate-offline';

type Listener = () => void;

function readSimulated(): boolean {
  try {
    return sessionStorage.getItem(SIMULATE_KEY) === '1';
  } catch {
    return false;
  }
}

class Connectivity {
  private simulated = readSimulated();
  private listeners = new Set<Listener>();

  constructor() {
    try {
      window.addEventListener('online', () => this.emit());
      window.addEventListener('offline', () => this.emit());
    } catch {
      /* ingen webbläsare, t.ex. i tester */
    }
  }

  /** Webbläsaren har nät och fliken låtsas inte vara offline. */
  get online(): boolean {
    const browser = typeof navigator === 'undefined' || navigator.onLine !== false;
    return browser && !this.simulated;
  }

  get isSimulated(): boolean {
    return this.simulated;
  }

  /** Bara för demon: gäller den här fliken, så att två flikar kan vara två enheter. */
  simulateOffline(on: boolean) {
    this.simulated = on;
    try {
      if (on) sessionStorage.setItem(SIMULATE_KEY, '1');
      else sessionStorage.removeItem(SIMULATE_KEY);
    } catch {
      /* gäller ändå tills sidan laddas om */
    }
    this.emit();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }
}

export const connectivity = new Connectivity();
