// Google skickar tillbaka användaren till /google?code=…&state=… efter att hen gett appen rätt
// till kalendern. Adressen läses en gång när appen startar och tas sedan bort ur adressfältet,
// så att koden inte ligger kvar i historiken eller följer med om sidan laddas om.

export interface GoogleCallback {
  code: string | null;
  state: string | null;
  /** Satt när användaren avbröt hos Google, t.ex. "access_denied". */
  error: string | null;
}

function read(): GoogleCallback | null {
  if (typeof location === 'undefined' || location.pathname !== '/google') return null;
  const q = new URLSearchParams(location.search);
  history.replaceState(null, '', '/');
  return { code: q.get('code'), state: q.get('state'), error: q.get('error') };
}

let pending = read();

/** Svaret från Google, en gång. Nästa anrop ger null. */
export function takeGoogleCallback(): GoogleCallback | null {
  const p = pending;
  pending = null;
  return p;
}

/** Sant om appen öppnades av ett svar från Google som inte har hanterats än. */
export function hasGoogleCallback() {
  return !!pending;
}
